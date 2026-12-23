#!/usr/bin/env python3
"""Stratum TV agent: runs on a Raspberry Pi connected to a TV (installed by pi/setup-tv.sh).

It keeps one request waiting on the Stratum server; when someone presses "Play on TV" it plays the film
full-screen with mpv (hardware decoding where the Pi has it), and reports position and state back every
few seconds. When the film ends, mpv closes and the TV shows Stratum's overview again (the browser
underneath). Pause / skip / stop come from Stratum (your phone) or, if the TV supports HDMI-CEC, from the
TV's own remote.

    stratum-tv.py --register http://SERVER:8088 CODE    (done once by the installer)
    stratum-tv.py                                        (the service)
"""
import array
import ctypes
import http.server
import glob
import json
import math
import os
import queue
import random
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request

VERSION = "3.1.2"  # same number as the server release
CONFIG = os.environ.get("STRATUM_TV_CONFIG", "/etc/stratum-tv.json")
HERE = os.path.dirname(os.path.abspath(__file__))
PREFS = os.path.join(os.path.expanduser("~"), ".stratum-tv-player.json")  # subtitle/sound choices
INFO = os.path.join(os.environ.get("XDG_RUNTIME_DIR", "/tmp"), "stratum-tv-film.json")
SOCK = os.path.join(os.environ.get("XDG_RUNTIME_DIR", "/tmp"), "stratum-tv-mpv.sock")


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def load_config():
    with open(CONFIG) as f:
        return json.load(f)


def call(cfg, method, path, body=None, timeout=35):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(cfg["server"].rstrip("/") + path, data=data, method=method, headers={
        "Content-Type": "application/json", "X-Stratum": "1", "X-Stratum-TV": cfg.get("token", "")})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read() or b"{}")


class Mpv:
    """One film at a time, controlled through mpv's JSON IPC socket."""

    def __init__(self):
        self.proc = None
        self.cast = None
        self.title = ""
        self.lock = threading.Lock()
        self.on_next = None  # called with {"share", "path"} when the next episode should start
        self.starting = False
        self.quiet = lambda: None  # called before a film: the click sounds let go of the TV's sound

    def playing(self):
        return self.proc is not None and self.proc.poll() is None

    def play(self, url, resume, cast, title, info=None):
        self.starting = True
        try:
            self.stop()
            self.quiet()
            self._start(url, resume, cast, title, info)
        finally:
            self.starting = False

    def _start(self, url, resume, cast, title, info):
        try:
            os.unlink(SOCK)
        except OSError:
            pass
        cmd = ["mpv", "--fs", "--no-terminal", "--cursor-autohide=always", "--hwdec=auto-safe", "--keep-open=no", "--force-window=immediate",
               "--input-ipc-server=" + SOCK, "--title=" + title, "--osd-font-size=40",
               "--sub-auto=no", "--cache=yes", "--demuxer-max-bytes=200MiB", url]
        menu = os.path.join(HERE, "stratum-osd.lua")
        if os.path.exists(menu):  # Stratum's own menu instead of mpv's
            with open(INFO, "w") as f:
                json.dump(dict(info or {}, title=title), f)
            cmd[1:1] = ["--osc=no", "--osd-bar=no", "--osd-level=0", "--input-default-bindings=no", "--script=" + menu,
                        "--script-opts-append=stratum-info=" + INFO, "--script-opts-append=stratum-prefs=" + PREFS]
        if resume and resume > 5:
            cmd.insert(1, f"--start={int(resume)}")
        log("play", title, "from", int(resume or 0), "s")
        self.proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL)
        self.cast, self.title = cast, title
        threading.Thread(target=self._ended, args=(self.proc, (info or {}).get("next")), daemon=True).start()

    def _ended(self, proc, nxt):
        """0 = played to the end, 42 = "Next episode" pressed; stopping quits with 10."""
        code = proc.wait()
        if self.proc is proc and nxt and self.on_next and code in (0, 42):
            log("next episode")
            self.on_next(nxt)

    def command(self, *args):
        if not self.playing():
            return None
        try:
            with self.lock, socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
                s.settimeout(2)
                s.connect(SOCK)
                s.sendall(json.dumps({"command": list(args)}).encode() + b"\n")
                buf = b""
                while b"\n" not in buf:
                    chunk = s.recv(4096)
                    if not chunk:
                        break
                    buf += chunk
                for line in buf.split(b"\n"):
                    msg = json.loads(line or b"{}")
                    if "error" in msg:  # skip event lines; the reply has "error"
                        return msg.get("data")
        except (OSError, ValueError):
            return None
        return None

    def stop(self):
        if self.playing():
            self.command("quit", 10)
            try:
                self.proc.wait(3)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        self.proc, self.cast = None, None

    def state(self):
        if not self.playing():
            self.cast = None
            return {"playing": False}
        return {"playing": True, "cast": self.cast, "title": self.command("get_property", "media-title") or self.title,
                "pos": self.command("get_property", "time-pos") or 0, "dur": self.command("get_property", "duration") or 0,
                "paused": bool(self.command("get_property", "pause")), "volume": self.command("get_property", "volume")}

    def do(self, op, value=0):
        if op == "key":  # a button on the TV remote: the menu decides what it does
            self.command("script-message", "stratum-key", value)
        elif op == "playpause":
            self.command("script-message", "stratum-key", "playpause")
        elif op == "seek":
            self.command("script-message", "stratum-skip", str(value))
        elif op == "volume":
            self.command("script-message", "stratum-volume", str(value))
        elif op == "stop":
            self.stop()


def hdmi_ports():
    """The Pi's HDMI ports with a TV on them, counted from 0 (a Pi 5 has two)."""
    for st in sorted(glob.glob("/sys/class/drm/card*-HDMI-A-*/status")):
        try:
            with open(st) as f:
                if f.read().strip() == "connected":
                    yield int(st.split("-HDMI-A-")[1].split("/")[0]) - 1
        except (OSError, ValueError):
            continue


class Speaker:
    """The TV's sound, straight from ALSA's library: mpv brings it along, so there is nothing extra to install."""

    def __init__(self, rate):
        self.lib = lib = ctypes.CDLL("libasound.so.2")
        lib.snd_strerror.restype = ctypes.c_char_p
        lib.snd_pcm_writei.restype = ctypes.c_long
        lib.snd_pcm_writei.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_ulong]
        self.pcm, self.rate, self.sent, self.t0 = ctypes.c_void_p(), rate, 0, time.monotonic()
        names = ["default:CARD=vc4hdmi%d" % n for n in hdmi_ports() if n][:1] + ["default"]
        for name in names:
            err = lib.snd_pcm_open(ctypes.byref(self.pcm), name.encode(), 0, 1)  # 1: don't wait when something else uses it
            if err >= 0:
                break
        else:
            raise OSError(self.why(err))
        for delay in (40000, 90000, 200000):  # microseconds between a press and its sound; some TVs want more
            err = lib.snd_pcm_set_params(self.pcm, 2, 3, 2, rate, 1, delay)  # 16 bits, two speakers
            if err >= 0:
                return
        self.close()
        raise OSError(self.why(err))

    def why(self, err):
        return self.lib.snd_strerror(int(err)).decode(errors="replace")

    def write(self, data, go):
        """Hand over some sound, and wait for room as long as go() says so."""
        stuck = time.monotonic() + 3
        while data and go():
            n = self.lib.snd_pcm_writei(self.pcm, data, len(data) // 4)
            if n == -11:  # full
                if time.monotonic() > stuck:
                    raise OSError("the TV doesn't take any sound")
                self.lib.snd_pcm_wait(self.pcm, 50)
            elif n < 0:
                if self.lib.snd_pcm_recover(self.pcm, int(n), 1) < 0:
                    raise OSError(self.why(n))
            else:
                data, self.sent = data[n * 4:], self.sent + n
        if self.sent / self.rate - (time.monotonic() - self.t0) > 0.5:
            time.sleep(0.1)  # something that swallows sound faster than time goes by

    def close(self):
        self.lib.snd_pcm_drop(self.pcm)
        self.lib.snd_pcm_close(self.pcm)


class Clicks:
    """Short click sounds for the remote. This program makes them and not the TV page, because a browser would keep the TV's sound
    to itself, and films would stay silent. The sound is opened at the first press and let go of after some quiet minutes, and
    always before a film. Which sounds and how loud comes from the server (Settings, TVs and tablets)."""
    RATE, STEP, KEEP = 48000, 480, 180  # samples a second, samples at a time (10 ms), seconds of quiet before letting go

    def __init__(self, busy):
        self.busy = busy  # a film plays, or is about to
        self.cond = threading.Condition()
        self.sounds, self.recipe = {}, None
        self.now, self.until, self.again, self.open = [], 0.0, 0.0, False
        # not quite silence: some TVs and soundbars doze off when there is really nothing, and then miss the start of a click
        self.still = array.array("h", [(i // 24 * 7919 % 3) - 1 for i in range(self.STEP) for _ in (0, 1)]).tobytes()
        threading.Thread(target=self._run, daemon=True).start()

    def set(self, recipe):
        if recipe == self.recipe:
            return
        self.recipe = recipe
        r = recipe or {}
        vary = r.get("vary") or 0  # every press a little different, like the real thing
        sounds = {k: [self.make(r["v"], [[n[0] * f] + n[1:] for n in notes], r.get("loud", 1)) for f in ((1 - vary, 1, 1 + vary) if vary else (1,))]
                  for k, notes in (r.get("n") or {}).items()}
        with self.cond:
            self.sounds = sounds

    @classmethod
    def make(cls, v, notes, loud=1.0):
        """One sound from its notes. The web app does the same sums (app/static/sound.js), and explains the numbers."""
        rate, pi2 = cls.RATE, 2 * math.pi
        notes = [(list(n) + [1, None][len(n) - 3:])[:5] for n in notes]
        end = max(at + max(up + down * long * 7 for _, _, _, up, down, _ in v) for _, at, _, long, _ in notes)
        out = [0.0] * math.ceil(end / 1000 * rate)
        for pitch, at, vol, long, own in notes:
            for wave, mul, bend, up, down, level in v:
                hz, k, b = pitch * mul, down * long, own if own and not wave else bend
                start, w = math.floor(at / 1000 * rate + 0.5), pi2 * min(hz, rate * 0.45) / rate
                al, c, ph, seed, x1, x2, y1, y2 = math.sin(w) / 2, 2 * math.cos(w), 0.0, 1, 0.0, 0.0, 0.0, 0.0
                over = [h for h in (3, 5, 7) if hz * h < 9000] if wave == 1 else []
                for i in range(min(len(out) - start, math.ceil((up + k * 7) / 1000 * rate))):
                    t = i / rate * 1000
                    if wave == 2:
                        seed = seed * 16807 % 2147483647
                        x = seed / 1073741823.5 - 1
                        s = (al * (x - x2) + c * y1 - (1 - al) * y2) / (1 + al)
                        x2, x1, y2, y1 = x1, x, y1, s
                    else:
                        ph += w * (1 + (b - 1) * math.exp(-t / 8 / long))
                        s = math.sin(ph) + sum(math.sin(ph * h) / h for h in over)
                    out[start + i] += s * vol * level * (t / up if t < up else math.exp((up - t) / k))
        return array.array("h", [max(-32767, min(32767, round(x * loud * 32767))) for x in out])

    def play(self, kind, after=0.0):
        with self.cond:
            now = time.monotonic()
            if kind in self.sounds and now >= self.again and not self.busy():
                self.now.append([random.choice(self.sounds[kind]), -int(after * self.RATE), now])
                self._want()

    def example(self):
        for kind, after in (("move", 0), ("move", .15), ("move", .3), ("tap", .6), ("close", 1)):
            self.play(kind, after + (0 if self.open else .8))  # a TV needs a moment to notice that there is sound

    def wake(self):
        """Someone turned the TV on: open the sound, so that it is ready for the first press."""
        with self.cond:
            if self.sounds and not self.busy():
                self._want()

    def _want(self):
        self.until = time.monotonic() + self.KEEP
        self.cond.notify_all()

    def quiet(self):
        """Let go of the TV's sound. Comes back when that is done."""
        with self.cond:
            self.until = 0.0
            if not self.cond.wait_for(lambda: not self.open, 2):
                log("click sounds: still using the TV's sound")

    def _go(self):
        return self.until > time.monotonic() and not self.busy()

    def _run(self):
        while True:
            with self.cond:
                self.open = False
                self.now.clear()
                self.cond.notify_all()
                while not self._go() or time.monotonic() < self.again:
                    self.cond.wait(max(0.1, self.again - time.monotonic()) if self._go() else None)
                self.open = True
            speaker = None
            try:
                speaker = Speaker(self.RATE)
                with self.cond:  # it took a while: what was pressed long ago stays silent, instead of everything at once
                    self.now = [n for n in self.now if n[1] < 0 or time.monotonic() - n[2] < 0.25]
                while self._go():
                    speaker.write(self._mix(), self._go)
            except Exception as e:
                log("click sounds:", e)
                self.again = time.monotonic() + 30
            finally:
                if speaker:
                    speaker.close()

    def _mix(self):
        """The next 10 ms: the sounds that are playing, added up."""
        with self.cond:
            if not self.now:
                return self.still
            out = [0] * self.STEP
            for n in self.now:
                s, p, _ = n
                for i in range(max(0, -p), min(self.STEP, len(s) - p)):
                    out[i] += s[p + i]
                n[1] += self.STEP
            self.now = [n for n in self.now if n[1] < len(n[0])]
        return array.array("h", [max(-32767, min(32767, x)) for x in out for _ in (0, 1)]).tobytes()


class Keys:
    """Remote-control keys for the TV page (when no film plays), served on 127.0.0.1 only."""

    def __init__(self):
        self.cond = threading.Condition()
        self.items = []  # (n, key)
        self.n = 0

    def push(self, key):
        with self.cond:
            self.n += 1
            self.items.append((self.n, key))
            del self.items[:-50]
            self.cond.notify_all()

    def since(self, after, wait=25):
        deadline = time.time() + wait
        with self.cond:
            while not any(n > after for n, _ in self.items) and time.time() < deadline:
                self.cond.wait(deadline - time.time())
            return [{"n": n, "key": k} for n, k in self.items if n > after], self.n


def key_server(keys, player, port=8765):
    class H(http.server.BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _cors(self):
            # the TV page comes from the Stratum server; allow it to ask this Pi (Private Network Access)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")

        def do_OPTIONS(self):
            self.send_response(204)
            self._cors()
            self.end_headers()

        def do_GET(self):
            if not self.path.startswith("/keys"):
                self.send_response(404)
                self.end_headers()
                return
            try:
                after = int(self.path.split("after=", 1)[1].split("&")[0]) if "after=" in self.path else -1
            except ValueError:
                after = -1
            if after < 0:
                items, last = [], keys.n  # first call: just learn where we are
            else:
                items, last = keys.since(after)
            body = json.dumps({"keys": items, "last": last, "playing": player.playing()}).encode()
            self.send_response(200)
            self._cors()
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), H)
    srv.daemon_threads = True
    srv.serve_forever()


class ServerKeys:
    """Sends remote presses to the TV page through the Stratum server (new browsers don't let a page
    read from a program on the same machine). Falls back to the local mailbox for an older server."""

    def __init__(self, cfg, local):
        self.cfg, self.local, self.q = cfg, local, queue.Queue(maxsize=50)
        threading.Thread(target=self._send, daemon=True).start()

    def push(self, key):
        self.local.push(key)
        try:
            self.q.put_nowait(key)
        except queue.Full:
            pass

    def _send(self):
        while True:
            key = self.q.get()
            try:
                call(self.cfg, "POST", "/api/tv/key", {"key": key}, timeout=5)
            except Exception as e:
                log("TV remote: couldn't pass on", key, "-", e)


def cec_port():
    """The CEC device of the HDMI port the TV is plugged into (a Pi 5 has two)."""
    ports = sorted(glob.glob("/dev/cec*"))
    for n in hdmi_ports():
        if "/dev/cec%d" % n in ports:
            return "/dev/cec%d" % n
    return ports[0] if ports else None


def line_is_tv_on(line):
    """cec-client: "TV (0): power status changed from 'standby' to 'on'" (not the first reading, from 'unknown')."""
    return "TV (0): power status changed" in line and line.rstrip().endswith("to 'on'") and "from 'unknown'" not in line


def cec_remote(player, keys=None, clicks=None):
    """The TV's own remote through HDMI-CEC (if the TV and cec-client support it)."""
    if not shutil.which("cec-client"):
        log("TV remote: cec-client isn't installed (sudo apt install cec-utils)")
        return
    ui = keys
    ui_keys = {"up": "up", "down": "down", "left": "left", "right": "right", "select": "enter", "play": "enter",
               "exit": "back", "back": "back", "return": "back", "stop": "back"}
    film_keys = dict(ui_keys, play="playpause", pause="playpause", stop="stop", **{
        "fast forward": "right", "rewind": "left", "sub picture": "subs", "sound select": "sound",
        "root menu": "menu", "setup menu": "menu", "contents menu": "menu"})
    while True:
        try:
            # -d 16: key presses are logged at debug level ("key pressed: right (4) ...")
            port = cec_port()
            if not port:
                log("TV remote: this Pi has no /dev/cec device")
            p = subprocess.Popen((["stdbuf", "-oL"] if shutil.which("stdbuf") else []) + ["cec-client", "-o", "Stratum TV", "-d", "16", "-t", "p"] + ([port] if port else []), stdin=subprocess.PIPE,
                                 stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
            log("TV remote: listening through HDMI-CEC on", port)
            active, greeted = False, 0.0
            last = ("", 0.0)
            for line in p.stdout:
                if not active and "waiting for input" in line.lower():
                    # tell the TV this is the device being watched: many TVs only send it the remote then
                    p.stdin.write("as\n")
                    p.stdin.flush()
                    active = True
                    log("TV remote: told the TV that the Pi is the active device")
                if line_is_tv_on(line) and not player.playing() and time.time() - greeted > 30:
                    greeted = time.time()
                    log("TV switched on: intro")
                    if clicks:
                        clicks.wake()
                    if ui:
                        ui.push("intro")
                if "key pressed:" not in line:
                    if "could not open a connection" in line.lower() or "no adapters found" in line.lower():
                        log("TV remote: " + line.strip())
                    continue
                key = line.split("key pressed:", 1)[1].split("(")[0].strip().lower()
                if key == last[0] and time.time() - last[1] < 0.07:
                    continue  # libcec may log one press twice
                last = (key, time.time())
                log("TV remote:", key)
                if player.playing():
                    if key in film_keys:
                        player.do("key", film_keys[key])
                elif ui and key in ui_keys:
                    if clicks:
                        clicks.play({"enter": "tap", "back": "close"}.get(ui_keys[key], "move"))
                    ui.push(ui_keys[key])  # the TV page moves around with it
            log("TV remote: cec-client stopped, trying again")
        except OSError as e:
            log("TV remote:", e)
        time.sleep(30)


def reporter(cfg, player, clicks):
    first = True
    while True:
        try:
            r = call(cfg, "POST", "/api/tv/status", dict(player.state(), version=VERSION), timeout=10)
            clicks.set(r.get("clicks"))
            if first:
                first = False
                clicks.wake()
        except Exception as e:
            log("status:", e)
        time.sleep(3)


def main():
    if len(sys.argv) == 4 and sys.argv[1] == "--register":
        server, code = sys.argv[2].rstrip("/"), sys.argv[3]
        try:
            r = call({"server": server}, "POST", "/api/tv/register", {"code": code}, timeout=15)
        except urllib.error.HTTPError as e:
            sys.exit("Stratum said: " + (json.loads(e.read() or b"{}").get("error") or str(e.code)))
        except (urllib.error.URLError, OSError) as e:
            sys.exit(f"Can't reach Stratum at {server}: {e}")
        cfg = {"server": server, "token": r["token"], "name": r["name"]}
        fd = os.open(CONFIG, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump(cfg, f)
        print(f"Paired as '{r['name']}'.")
        return
    cfg = load_config()
    player = Mpv()
    clicks = Clicks(lambda: player.starting or player.playing())
    player.quiet = clicks.quiet

    def play_next(n):
        try:
            call(cfg, "POST", "/api/tv/play", {"share": n["share"], "path": n["path"], "resume": 0}, timeout=15)
        except Exception as e:
            log("next episode:", e)
    player.on_next = play_next
    threading.Thread(target=reporter, args=(cfg, player, clicks), daemon=True).start()
    keys = Keys()
    threading.Thread(target=key_server, args=(keys, player), daemon=True).start()
    threading.Thread(target=cec_remote, args=(player, ServerKeys(cfg, keys), clicks), daemon=True).start()
    log(f"Stratum TV {VERSION} for '{cfg.get('name')}' at {cfg['server']}")
    while True:
        try:
            c = call(cfg, "GET", "/api/tv/next").get("command")
        except urllib.error.HTTPError as e:
            log("server:", e.code)
            time.sleep(10 if e.code != 401 else 60)
            continue
        except Exception as e:
            log("waiting for the server:", e)
            time.sleep(5)
            continue
        if not c:
            continue
        try:
            if c["op"] == "play":
                player.play(c["url"], c.get("resume", 0), c.get("cast"), c.get("title") or "Stratum", c.get("info"))
            elif c["op"] == "clicks":  # someone chose other click sounds: let them hear those
                clicks.set(c.get("clicks"))
                clicks.example()
            else:
                player.do(c["op"], c.get("value", 0))
        except Exception as e:
            log("command failed:", c.get("op"), e)


if __name__ == "__main__":
    main()
