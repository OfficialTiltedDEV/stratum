"""Media library: scanning shares, thumbnails, format detection, ffmpeg conversion, subtitles."""

import glob
import hashlib
import json
import os
import re
import shutil
import subprocess
import threading
import time

VIDEO = {".mp4", ".m4v", ".webm", ".mkv", ".avi", ".mov", ".wmv", ".ts", ".m2ts", ".flv",
         ".mpg", ".mpeg", ".3gp", ".ogv"}
AUDIO = {".mp3", ".flac", ".ogg", ".oga", ".opus", ".m4a", ".aac", ".wav", ".wma", ".alac",
         ".aiff", ".ape"}
IMAGE = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".avif", ".heic", ".tif", ".tiff"}
SUBS = {".srt", ".vtt"}

NATIVE_VIDEO_EXT = {".mp4", ".m4v", ".webm"}
NATIVE_VCODEC = {"h264", "vp8", "vp9", "av1"}
NATIVE_ACODEC = {"aac", "mp3", "opus", "vorbis", "flac", None}
NATIVE_AUDIO_EXT = {".mp3", ".m4a", ".aac", ".ogg", ".oga", ".opus", ".wav", ".flac"}
NATIVE_IMAGE_EXT = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".avif"}
COVER_NAMES = ("cover", "folder", "front", "album")

FFMPEG = shutil.which("ffmpeg")
FFPROBE = shutil.which("ffprobe")


def kind(name):
    ext = os.path.splitext(name)[1].lower()
    if ext in VIDEO:
        return "video"
    if ext in AUDIO:
        return "audio"
    if ext in IMAGE:
        return "image"
    if ext in SUBS:
        return "subtitle"
    return "file"


class Library:
    """Index of media files in shares marked as media. Rebuilt in the background."""

    def __init__(self, store, interval=900):
        self.store = store
        self.interval = interval
        self.items = []
        self.scanned_at = 0
        self.scanning = False
        self.lock = threading.Lock()
        self.wake = threading.Event()
        self.paused = lambda: False  # set to "is it movie night?"
        self.deferred = False

    def run(self):
        while True:
            if self.paused():
                self.deferred = True  # movie night: scan afterwards
            else:
                self.deferred = False
                self.scan()
            self.wake.wait(60 if self.deferred else self.interval)
            self.wake.clear()

    def rescan(self):
        self.wake.set()

    def scan(self):
        self.scanning = True
        items = []
        try:
            for share in self.store.all_shares():
                if share.get("media"):
                    items.extend(self._scan_share(share))
        finally:
            with self.lock:
                self.items = items
                self.scanned_at = int(time.time())
                self.scanning = False

    @staticmethod
    def _scan_share(share):
        base = os.path.realpath(share["path"])
        found = []
        for root, dirs, fnames in os.walk(base):
            dirs[:] = sorted(d for d in dirs if not d.startswith("."))
            folder = os.path.relpath(root, base)
            folder = "" if folder == "." else folder.replace(os.sep, "/")
            cover = None
            for f in fnames:
                stem, ext = os.path.splitext(f)
                if ext.lower() in IMAGE and stem.lower() in COVER_NAMES:
                    cover = f"{folder}/{f}".lstrip("/")
                    break
            for f in sorted(fnames):
                k = kind(f)
                if k not in ("video", "audio", "image") or f.startswith("."):
                    continue
                if k == "image" and cover and f"{folder}/{f}".lstrip("/") == cover:
                    continue  # album art, not a photo
                try:
                    st = os.stat(os.path.join(root, f))
                except OSError:
                    continue
                item = {"kind": k, "share": share["name"], "path": f"{folder}/{f}".lstrip("/"),
                        "name": f, "folder": folder, "size": st.st_size, "mtime": int(st.st_mtime)}
                if k == "audio" and cover:
                    item["cover"] = cover
                found.append(item)
        return found

    def counts(self):
        with self.lock:
            out = {"video": 0, "audio": 0, "image": 0}
            for i in self.items:
                out[i["kind"]] += 1
            return out

    def get(self, kind_, shares):
        allowed = {s["name"] for s in shares}
        with self.lock:
            return [i for i in self.items if i["kind"] == kind_ and i["share"] in allowed]


# ------------------------------------------------------------------- probing

_probe_cache = {}
_probe_lock = threading.Lock()


def probe(path):
    if not FFPROBE:
        return None
    try:
        st = os.stat(path)
    except OSError:
        return None
    key = (path, st.st_mtime_ns, st.st_size)
    with _probe_lock:
        if key in _probe_cache:
            return _probe_cache[key]
    try:
        r = subprocess.run([FFPROBE, "-v", "error", "-print_format", "json", "-show_format",
                            "-show_streams", path], capture_output=True, timeout=20)
        data = json.loads(r.stdout or b"{}")
    except (OSError, subprocess.TimeoutExpired, ValueError):
        return None
    streams = data.get("streams", [])
    v = next((s for s in streams if s.get("codec_type") == "video"
              and not s.get("disposition", {}).get("attached_pic")), None)
    a = next((s for s in streams if s.get("codec_type") == "audio"), None)
    try:
        duration = float(data.get("format", {}).get("duration") or 0)
    except ValueError:
        duration = 0.0
    info = {"duration": duration,
            "vcodec": v.get("codec_name") if v else None,
            "pix_fmt": v.get("pix_fmt") if v else None,
            "width": v.get("width") if v else None,
            "height": v.get("height") if v else None,
            "hdr": bool(v) and v.get("color_transfer") in ("smpte2084", "arib-std-b67"),
            "acodec": a.get("codec_name") if a else None}
    with _probe_lock:
        if len(_probe_cache) > 5000:
            _probe_cache.clear()
        _probe_cache[key] = info
    return info


def is_native(path, k, info):
    ext = os.path.splitext(path)[1].lower()
    if k == "audio":
        return ext in NATIVE_AUDIO_EXT
    if k == "video":
        if ext not in NATIVE_VIDEO_EXT:
            return False
        if info is None:
            return True  # no ffprobe: trust the extension
        return (info["vcodec"] in NATIVE_VCODEC and info["acodec"] in NATIVE_ACODEC
                and info.get("pix_fmt") in (None, "yuv420p", "yuvj420p"))
    return True


# ------------------------------------------------------------- thumbnails

_thumb_slots = threading.Semaphore(2)


def thumbnail(path, k, cache_dir, cached_only=False):
    """Return a cached JPEG thumbnail path, or None if one can't be made."""
    if not FFMPEG:
        return None
    try:
        st = os.stat(path)
    except OSError:
        return None
    key = hashlib.sha1(f"{path}\n{st.st_mtime_ns}\n{st.st_size}".encode()).hexdigest()
    out = os.path.join(cache_dir, "thumbs", key[:2], key + ".jpg")
    if os.path.exists(out):
        return out if os.path.getsize(out) > 0 else None
    if cached_only:
        return None
    os.makedirs(os.path.dirname(out), exist_ok=True)
    tmp = out + ".tmp.jpg"
    with _thumb_slots:
        if os.path.exists(out):
            return out if os.path.getsize(out) > 0 else None
        cmd = [FFMPEG, "-hide_banner", "-loglevel", "error", "-y"]
        if k == "video":
            info = probe(path) or {}
            seek = min(max((info.get("duration") or 0) * 0.1, 0), 120)
            cmd += ["-ss", f"{seek:.1f}"]
        cmd += ["-i", path, "-frames:v", "1", "-vf",
                "scale=480:480:force_original_aspect_ratio=decrease", "-q:v", "4", tmp]
        try:
            subprocess.run(cmd, capture_output=True, timeout=60)
        except (OSError, subprocess.TimeoutExpired):
            pass
        if os.path.exists(tmp) and os.path.getsize(tmp) > 0:
            os.replace(tmp, out)
            return out
        try:
            os.unlink(tmp)
        except OSError:
            pass
        open(out, "wb").close()  # remember the failure so we don't retry every request
        return None


_still_slot = threading.Semaphore(1)
# HDR pictures look grey and flat unless their light is brought down to what a normal screen shows
_SDR = ("zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,"
        "zscale=t=bt709:m=bt709:r=tv,format=yuv420p")


def _frame(src, out, vf, seek=None):
    """One picture out of a film (or out of a picture), as a JPEG. False when it didn't work."""
    cmd = [FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-threads", "2"]
    if seek is not None:
        cmd += ["-ss", f"{seek:.1f}"]
    cmd += ["-i", src, "-map", "0:v:0", "-frames:v", "1", "-vf", vf, "-q:v", "3", out]
    try:
        subprocess.run(cmd, capture_output=True, timeout=45)
    except (OSError, subprocess.TimeoutExpired):
        return False
    return os.path.exists(out) and os.path.getsize(out) > 0


def _without_bars(src, out):
    """Films are often stored with black bars above and below: cut them off."""
    try:
        t = subprocess.run([FFMPEG, "-hide_banner", "-loop", "1", "-i", src, "-frames:v", "6",
                            "-vf", "cropdetect=limit=26:round=2:reset=0", "-f", "null", "-"],
                           capture_output=True, timeout=20).stderr.decode("utf-8", "replace")
    except (OSError, subprocess.TimeoutExpired):
        return False
    found = re.findall(r"crop=(\d+):(\d+):(\d+):(\d+)", t)
    size = re.search(r"Video: .*?(\d{3,5})x(\d{3,5})", t)
    if not found or not size:
        return False
    (cw, ch, cx, cy), (fw, fh) = map(int, found[-1]), map(int, size.groups())
    if cw < fw * .5 or ch < fh * .5 or (cw > fw - 8 and ch > fh - 8):  # a dark picture, or no bars at all
        return False
    return _frame(src, out, f"crop={cw}:{ch}:{cx}:{cy}")


def still(path, cache_dir, cached_only=False):
    """A large picture from the film itself, to put behind its title. Three places in the first third are tried, and the
    one with the most in it wins: dark and empty pictures make small files. None when it can't be made."""
    if not FFMPEG:
        return None
    try:
        st = os.stat(path)
    except OSError:
        return None
    key = hashlib.sha1(f"still\n{path}\n{st.st_mtime_ns}\n{st.st_size}".encode()).hexdigest()
    out = os.path.join(cache_dir, "stills", key[:2], key + ".jpg")
    have = lambda: out if os.path.getsize(out) > 0 else None
    if os.path.exists(out):
        return have()
    if cached_only:
        return None
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with _still_slot:
        if os.path.exists(out):
            return have()
        info = probe(path) or {}
        size = "scale='min(1280,iw)':-2"
        tries = [os.path.join(os.path.dirname(out), f"{key}.{i}.tmp.jpg") for i in range(4)]
        for tmp, part in zip(tries, (.12, .21, .32)):
            at = (info.get("duration") or 0) * part
            if not (info.get("hdr") and _frame(path, tmp, f"{size},{_SDR}", at)):
                _frame(path, tmp, size, at)
        best = max((t for t in tries if os.path.exists(t)), key=os.path.getsize, default=None)
        if best and os.path.getsize(best) > 0:
            os.replace(tries[3] if _without_bars(best, tries[3]) else best, out)
        else:
            open(out, "wb").close()  # remember that it can't be done
        for t in tries:
            if os.path.exists(t):
                os.unlink(t)
    return have()


FILL_AFTER = float(os.environ.get("STRATUM_FILL_AFTER", "90"))  # seconds after starting


def fill_stills(library, store, busy):
    """Makes the large pictures for new films one at a time, while nobody is watching anything."""
    done = set()
    time.sleep(FILL_AFTER)
    while True:
        try:
            shares = store.all_shares()
            roots = {x["name"]: x["path"] for x in shares}
            for it in library.get("video", shares):
                key = (it["share"], it["path"], it["mtime"])
                if key in done or it["share"] not in roots:
                    continue
                while busy():
                    time.sleep(60)
                still(os.path.join(roots[it["share"]], it["path"]), store.cache_dir)
                done.add(key)
                time.sleep(1.5)
        except Exception as e:
            print("large pictures:", e, flush=True)
        time.sleep(600)


# -------------------------------------------------------------- conversion

transcode_slots = threading.Semaphore(int(os.environ.get("STRATUM_MAX_TRANSCODES", "3")))
SLOT_WAIT = 6  # seconds: jumping in a film stops one conversion and starts the next, so give the old one time to end


def why_failed(err):
    """ffmpeg's last words, in plain English."""
    e = (err or "").strip()
    damaged = "The file looks damaged, or it isn’t completely copied yet."
    for find, say in (("Invalid data found", damaged), ("moov atom not found", damaged), ("End of file", damaged),
                      ("No such file", "That file isn’t there any more."),
                      ("Permission denied", "The server has no permission for that file."),
                      ("Input/output error", "The disk it is on can’t be read right now."),
                      ("No space left", "The system disk is full."),
                      ("does not contain any stream", "There is no picture or sound in that file."),
                      ("matches no streams", "There is no picture or sound in that file.")):
        if find in e:
            return say
    return "The conversion failed: " + (e[-200:] or "no output")


_burst = {}


def can_burst():
    """Can this ffmpeg (6.1 or newer) read the first part of a film at full speed before it slows down?"""
    if "ok" not in _burst:
        try:
            r = subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-readrate", "1", "-readrate_initial_burst", "1",
                                "-f", "lavfi", "-i", "nullsrc=d=0.04", "-f", "null", "-"], capture_output=True, timeout=10)
            _burst["ok"] = r.returncode == 0
        except (OSError, subprocess.TimeoutExpired):
            _burst["ok"] = False
    return _burst["ok"]

# Hardware video encoding (Intel Quick Sync / AMD through VA-API). Detected once at start-up by
# actually encoding a few test frames, so it's only used when it really works.
HW = {"checked": False, "vaapi": None, "nvenc": False, "status": "not checked yet"}


def _nvidia_cards():
    """NVIDIA cards with their CUDA generation (compute capability), in the same order CUDA uses
    (we set CUDA_DEVICE_ORDER=PCI_BUS_ID so ffmpeg's numbers match nvidia-smi's)."""
    exe = shutil.which("nvidia-smi")
    if not exe:
        return []
    for fields in ("index,name,compute_cap", "index,name"):
        try:
            r = subprocess.run([exe, "--query-gpu=" + fields, "--format=csv,noheader"], capture_output=True, text=True, timeout=10)
        except (OSError, subprocess.TimeoutExpired):
            return []
        if r.returncode == 0:
            break
    else:
        return []
    out = []
    for line in r.stdout.strip().splitlines():
        parts = [x.strip() for x in line.split(",")]
        try:
            cc = float(parts[2]) if len(parts) > 2 else None
        except ValueError:
            cc = None
        name = parts[1].replace("NVIDIA ", "")
        if cc is None:  # older driver: guess the generation from the name
            n = name.upper()
            cc = 5.2 if any(f"GTX {m}" in n for m in ("750", "950", "960", "970", "980")) or "TITAN X" in n else 6.0
        out.append({"index": int(parts[0]), "name": name, "cc": cc})
    return out


_rr = {"n": 0}


def nvidia_device(info):
    """Which card converts this film: HEVC/10-bit/VP9/AV1 sources need a card that can decode them
    (Pascal, GTX 10xx, or newer: compute capability 6+); plain H.264 takes turns between all cards."""
    cards = HW.get("nv_cards") or []
    if len(cards) < 2:
        return None
    best = max(cards, key=lambda c: c["cc"])
    vc, pf = (info or {}).get("vcodec") or "", (info or {}).get("pix_fmt") or ""
    if vc in ("hevc", "h265", "vp9", "av1") or "10" in pf or "12" in pf:
        return best["index"]
    _rr["n"] += 1
    return cards[_rr["n"] % len(cards)]["index"]


def _has_nvidia_card():
    for v in glob.glob("/sys/bus/pci/devices/*/vendor"):
        try:
            if open(v).read().strip() == "0x10de" and open(v[:-6] + "class").read().startswith("0x03"):
                return True
        except OSError:
            pass
    return False


def detect_hw():
    if os.environ.get("STRATUM_HWACCEL", "1") == "0":
        HW.update(checked=True, vaapi=None, status="turned off (STRATUM_HWACCEL=0)")
        return HW
    if not FFMPEG:
        HW.update(checked=True, vaapi=None, status="ffmpeg is not installed")
        return HW
    # NVIDIA first: it decodes HEVC/10-bit 4K on the card as well, which Intel Quick Sync before 7th gen can't
    if os.path.exists("/dev/nvidiactl"):
        cmd = [FFMPEG, "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=25",
               "-frames:v", "10", "-c:v", "h264_nvenc", "-f", "null", "-"]
        try:
            r = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
            if r.returncode == 0:
                os.environ["CUDA_DEVICE_ORDER"] = "PCI_BUS_ID"  # card numbers as in nvidia-smi
                cards = _nvidia_cards()
                HW.update(checked=True, vaapi=None, nvenc=True, nv_cards=cards)
                if len(cards) > 1:
                    best = max(cards, key=lambda c: c["cc"])
                    HW["status"] = (f"active: {len(cards)} NVIDIA cards ({', '.join(c['name'] for c in cards)}); "
                                    f"4K/HEVC films on the {best['name']}, H.264 films shared between them")
                else:
                    HW["status"] = "active: NVIDIA graphics card (decoding and H.264 encoding on the card)"
                return HW
            nv_err = (r.stderr.strip().splitlines() or ["unknown error"])[-1]
        except (OSError, subprocess.TimeoutExpired) as e:
            nv_err = str(e)
        print("hardware video: NVIDIA card found but NVENC failed:", nv_err[:200], flush=True)
        HW["nvidia_error"] = nv_err[:200]
    elif not os.path.exists("/proc/driver/nvidia") and _has_nvidia_card():
        HW["nvidia_error"] = "NVIDIA’s driver isn’t loaded (run  sudo stratum nvidia  and restart)"
    devices = sorted(glob.glob("/dev/dri/renderD*"))
    if not devices:
        HW.update(checked=True, vaapi=None, status="no graphics device found (/dev/dri)")
        return HW
    usable = [d for d in devices if os.access(d, os.R_OK | os.W_OK)]
    if not usable:
        HW.update(checked=True, vaapi=None,
                  status="no permission for the graphics device: run  sudo usermod -aG render,video stratum  and restart Stratum")
        return HW
    last_err = ""
    # Try the default VA-API driver first, then the older Intel one: on Skylake/Kaby Lake (6th/7th gen) Debian's
    # free "iHD" driver can't encode, while "i965" can. A graphics card (e.g. NVIDIA) simply fails the test.
    preset = os.environ.get("LIBVA_DRIVER_NAME")
    for driver in ([preset] if preset else [None, "i965"]):
        env = dict(os.environ)
        if driver:
            env["LIBVA_DRIVER_NAME"] = driver
        for dev in usable:
            cmd = [FFMPEG, "-hide_banner", "-loglevel", "error", "-vaapi_device", dev,
                   "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=25", "-frames:v", "10",
                   "-vf", "format=nv12,hwupload", "-c:v", "h264_vaapi", "-f", "null", "-"]
            try:
                r = subprocess.run(cmd, capture_output=True, text=True, timeout=30, env=env)
            except (OSError, subprocess.TimeoutExpired) as e:
                last_err = str(e)
                continue
            if r.returncode == 0:
                if driver:
                    os.environ["LIBVA_DRIVER_NAME"] = driver  # every later ffmpeg uses the same driver
                HW.update(checked=True, vaapi=dev,
                          status=f"active: hardware H.264 encoding on {dev}" + (f" ({driver} driver)" if driver else ""))
                return HW
            last_err = (r.stderr.strip().splitlines() or ["unknown error"])[-1]
    if HW.get("nvidia_error"):
        HW.update(checked=True, vaapi=None, status="NVIDIA card found, but its video encoder failed: " + HW["nvidia_error"])
        return HW
    HW.update(checked=True, vaapi=None,
              status="the graphics driver can’t encode H.264 (install intel-media-va-driver or i965-va-driver): " + last_err[:160])
    return HW


def transcode_command(path, k, start, info, hw=True):
    """Build the ffmpeg command. Returns (cmd, content_type, used_hardware)."""
    cmd = [FFMPEG, "-hide_banner", "-loglevel", "error", "-nostdin"]
    if start > 0:
        cmd += ["-ss", f"{start:.2f}"]
    cmd += ["-i", path]
    if k == "audio":
        return cmd + ["-map", "0:a:0", "-vn", "-c:a", "libmp3lame", "-q:a", "2",
                      "-f", "mp3", "pipe:1"], "audio/mpeg", False
    info = info or {}
    copy = info.get("vcodec") == "h264" and info.get("pix_fmt") in ("yuv420p", "yuvj420p")
    use_hw = bool(hw and not copy and (HW.get("nvenc") or HW.get("vaapi")))
    gpu = nvidia_device(info) if use_hw and HW.get("nvenc") else None
    if use_hw and HW.get("nvenc"):
        cmd[5:5] = ["-hwaccel", "cuda"] + (["-hwaccel_device", str(gpu)] if gpu is not None else [])
        # decode on the card (falls back to the CPU by itself if it can't)
    elif use_hw:
        cmd[5:5] = ["-vaapi_device", HW["vaapi"]]  # before the input
    cmd += ["-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn"]
    if copy:
        cmd += ["-c:v", "copy"]  # only the container changes: very cheap
    elif use_hw and HW.get("nvenc"):
        cmd += ["-vf", "scale='min(1920,iw)':-2,format=yuv420p", "-c:v", "h264_nvenc"] + \
               (["-gpu", str(gpu)] if gpu is not None else []) + ["-preset", "p4",
                "-rc", "vbr", "-cq", "23", "-b:v", "0", "-profile:v", "high", "-g", "50", "-bf", "0"]
    elif use_hw:
        # decode on the CPU, scale, then encode on the GPU's video engine
        cmd += ["-vf", "scale='min(1920,iw)':-2,format=nv12,hwupload", "-c:v", "h264_vaapi",
                "-qp", "24", "-g", "50"]
    else:
        cmd += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
                "-vf", "scale='min(1920,iw)':-2"]
    cmd += ["-c:a", "aac", "-b:a", "192k", "-ac", "2",
            "-movflags", "frag_keyframe+empty_moov+default_base_moof", "-f", "mp4", "pipe:1"]
    return cmd, "video/mp4", use_hw


# --------------------------------------------------------------- subtitles

def find_subtitles(video_path):
    folder = os.path.dirname(video_path)
    stem = os.path.splitext(os.path.basename(video_path))[0]
    out = []
    try:
        names = sorted(os.listdir(folder))
    except OSError:
        return out
    for n in names:
        s, ext = os.path.splitext(n)
        if ext.lower() in SUBS and (s == stem or s.startswith(stem + ".")):
            label = s[len(stem):].strip(".") or "Subtitles"
            out.append({"label": label, "file": n})
    return out


_TS = re.compile(r"(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{3})")


def _secs(m):
    h, mi, s, ms = m.groups()
    return int(h or 0) * 3600 + int(mi) * 60 + int(s) + int(ms) / 1000


def _fmt(t):
    t = max(t, 0)
    h, rem = divmod(t, 3600)
    m, s = divmod(rem, 60)
    return f"{int(h):02}:{int(m):02}:{s:06.3f}"


def to_vtt(text, shift=0.0):
    """Convert SRT or VTT text to WebVTT, moving every cue `shift` seconds earlier."""
    text = text.replace("\r\n", "\n").replace("\r", "\n").lstrip("\ufeff")
    blocks = re.split(r"\n{2,}", text.strip())
    out = ["WEBVTT", ""]
    for block in blocks:
        lines = block.split("\n")
        idx = next((i for i, l in enumerate(lines) if "-->" in l), None)
        if idx is None:
            continue
        left, _, right = lines[idx].partition("-->")
        a, b = _TS.search(left), _TS.search(right)
        if not a or not b:
            continue
        start, end = _secs(a) - shift, _secs(b) - shift
        if end <= 0:
            continue
        cue = lines[idx + 1:]
        out += [f"{_fmt(start)} --> {_fmt(end)}"] + cue + [""]
    return "\n".join(out)
