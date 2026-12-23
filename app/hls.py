"""HLS streaming: live conversion delivered in short pieces, the format iPhones and iPads need.

A session is started by a signed-in user; its random id is the only key to the playlist and
pieces (Safari's video player doesn't always send cookies). ffmpeg works at most a little faster
than real time, and sessions nobody is watching are stopped and their files deleted.
"""

import os
import re
import secrets
import shutil
import subprocess
import threading
import time

from . import media

IDLE_STOP = 600          # stop a session nobody has fetched from for 10 minutes
SEGMENT = 4              # seconds per piece
SEG_RE = re.compile(r"^seg\d{5}\.ts$")
INF_RE = re.compile(r"#EXTINF:([\d.]+)")


class HlsBusy(Exception):
    pass


class HlsManager:
    def __init__(self, cache_dir):
        self.root = os.path.join(cache_dir, "hls")
        shutil.rmtree(self.root, ignore_errors=True)  # leftovers from before a restart
        os.makedirs(self.root, exist_ok=True)
        self.lock = threading.Lock()
        self.sessions = {}
        threading.Thread(target=self._janitor, daemon=True).start()

    def _command(self, path, start, info, out, hw):
        cmd, _, used_hw = media.transcode_command(path, "video", start, info, hw=hw)
        cmd = cmd[:cmd.index("-movflags")]  # keep inputs, mapping and codecs; replace the output part
        if "-i" in cmd:
            # read at most twice real time, so we don't convert (and store) a whole film nobody watches
            # (but the first part at full speed: then the film starts at once)
            cmd[cmd.index("-i"):cmd.index("-i")] = ["-readrate", "2"] + (["-readrate_initial_burst", "40"] if media.can_burst() else [])
        if "copy" not in cmd:
            cmd += ["-force_key_frames", f"expr:gte(t,n_forced*{SEGMENT})"]
        cmd += ["-f", "hls", "-hls_time", str(SEGMENT), "-hls_list_size", "0", "-hls_playlist_type", "event",
                "-hls_flags", "independent_segments+temp_file", "-start_number", "0",
                "-hls_segment_filename", os.path.join(out, "seg%05d.ts"), os.path.join(out, "index.m3u8")]
        return cmd, used_hw

    def start(self, user, path, start, info, viewer=None):
        if not media.FFMPEG:
            raise RuntimeError("Install ffmpeg on the server to play this format")
        if not media.transcode_slots.acquire(timeout=media.SLOT_WAIT):
            raise HlsBusy("The server is busy converting other videos. Try again soon.")
        sid = secrets.token_urlsafe(18)
        out = os.path.join(self.root, sid)
        os.makedirs(out)
        try:
            cmd, used_hw = self._command(path, start, info, out, hw=True)
            log = open(os.path.join(out, "ffmpeg.log"), "wb")
            proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=log)
        except Exception:
            media.transcode_slots.release()
            shutil.rmtree(out, ignore_errors=True)
            raise
        with self.lock:
            self.sessions[sid] = {"proc": proc, "dir": out, "last": time.time(), "user": user, "viewer": viewer or user, "path": path,
                                  "start": start, "info": info, "hw": used_hw, "log": log}
        return sid

    def _session(self, sid):
        with self.lock:
            s = self.sessions.get(sid)
            if s:
                s["last"] = time.time()
            return s

    def playlist(self, sid):
        """Wait (up to ~25 s) until the first pieces exist, then return the playlist text. Players start more
        reliably with a few pieces to begin with, so the first time wait a moment longer for two or three."""
        s = self._session(sid)
        if not s:
            return None
        index = os.path.join(s["dir"], "index.m3u8")
        deadline, first = time.time() + 25, None
        while time.time() < deadline:
            try:
                text = open(index).read()
                n = text.count("#EXTINF")
                if n:
                    first = first or time.time()
                    if s.get("ready") or n >= 3 or (n == 2 and sum(map(float, INF_RE.findall(text))) > 12) or "#EXT-X-ENDLIST" in text or time.time() - first > 3:
                        s["ready"] = True
                        return text
            except OSError:
                pass
            if s["proc"].poll() is not None and not first:
                if s["hw"]:  # the graphics chip couldn't do it: start again on the CPU
                    s["log"].close()
                    cmd, s["hw"] = self._command(s["path"], s["start"], s["info"], s["dir"], hw=False)
                    s["log"] = open(os.path.join(s["dir"], "ffmpeg.log"), "ab")
                    s["proc"] = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                                 stderr=s["log"])
                    continue
                err = self.error(sid)
                raise RuntimeError(media.why_failed(err))
            time.sleep(0.1)
        raise RuntimeError("The conversion is taking too long to start")

    def segment(self, sid, name):
        s = self._session(sid)
        if not s or not SEG_RE.match(name):
            return None
        p = os.path.join(s["dir"], name)
        return p if os.path.exists(p) else None

    def error(self, sid):
        s = self.sessions.get(sid)
        try:
            with open(os.path.join(s["dir"], "ffmpeg.log"), "rb") as f:
                lines = f.read().decode(errors="replace").strip().splitlines()
            return lines[-1][-200:] if lines else ""
        except (OSError, TypeError):
            return ""

    def stop(self, sid):
        with self.lock:
            s = self.sessions.pop(sid, None)
        if not s:
            return
        if s["proc"].poll() is None:
            s["proc"].kill()
            s["proc"].wait()
        s["log"].close()
        shutil.rmtree(s["dir"], ignore_errors=True)
        media.transcode_slots.release()

    def replace(self, viewer, path):
        """A new session for the same video on the same device (seeking) replaces the old one."""
        with self.lock:
            old = [k for k, s in self.sessions.items() if s["viewer"] == viewer and s["path"] == path]
        for k in old:
            self.stop(k)

    def _janitor(self):
        while True:
            time.sleep(20)
            now = time.time()
            with self.lock:
                idle = [k for k, s in self.sessions.items() if now - s["last"] > IDLE_STOP]
            for k in idle:
                self.stop(k)
