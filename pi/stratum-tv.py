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
import http.server
import glob
import json
import os
import queue
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request

VERSION = "2.19.0"  # same number as the server release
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

    def playing(self):
        return self.proc is not None and self.proc.poll() is None

    def play(self, url, resume, cast, title, info=None):
        self.stop()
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
    for st in sorted(glob.glob("/sys/class/drm/card*-HDMI-A-*/status")):
        try:
            with open(st) as f:
                if f.read().strip() != "connected":
                    continue
            dev = "/dev/cec%d" % (int(st.split("-HDMI-A-")[1].split("/")[0]) - 1)
        except (OSError, ValueError):
            continue
        if dev in ports:
            return dev
    return ports[0] if ports else None


def line_is_tv_on(line):
    """cec-client: "TV (0): power status changed from 'standby' to 'on'" (not the first reading, from 'unknown')."""
    return "TV (0): power status changed" in line and line.rstrip().endswith("to 'on'") and "from 'unknown'" not in line


def cec_remote(player, keys=None):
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
                    ui.push(ui_keys[key])  # the TV page moves around with it
            log("TV remote: cec-client stopped, trying again")
        except OSError as e:
            log("TV remote:", e)
        time.sleep(30)


def reporter(cfg, player):
    while True:
        try:
            call(cfg, "POST", "/api/tv/status", dict(player.state(), version=VERSION), timeout=10)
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

    def play_next(n):
        try:
            call(cfg, "POST", "/api/tv/play", {"share": n["share"], "path": n["path"], "resume": 0}, timeout=15)
        except Exception as e:
            log("next episode:", e)
    player.on_next = play_next
    threading.Thread(target=reporter, args=(cfg, player), daemon=True).start()
    keys = Keys()
    threading.Thread(target=key_server, args=(keys, player), daemon=True).start()
    threading.Thread(target=cec_remote, args=(player, ServerKeys(cfg, keys)), daemon=True).start()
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
            else:
                player.do(c["op"], c.get("value", 0))
        except Exception as e:
            log("command failed:", c.get("op"), e)


if __name__ == "__main__":
    main()
