"""App store: a fixed list of apps, each in its own Docker container.

The web app may only ask for "install jellyfin", "stop jellyfin" and so on. The root helper
(`stratum.py actions`) builds every Docker command from CATALOG below, so nothing typed or sent
from the web page ends up in a command, and the web app itself has no access to Docker.
"""

import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import time
import urllib.error
import urllib.request

APPS_ROOT = os.environ.get("STRATUM_APPS_ROOT", "/var/lib/stratum-apps")
SHARES_ROOT = os.environ.get("STRATUM_SAFE_ROOT", "/srv/stratum")  # only folders in here are given to apps
STATUS = "apps.json"
OPS = ("install", "start", "stop", "restart", "update", "remove", "status")

# ports: (host, container, proto) · data: folders kept in APPS_ROOT/<id> · media: read-only shares at that path
CATALOG = {
    "jellyfin": {
        "name": "Jellyfin", "group": "Media", "color": "#9b6bdf", "size": "1.5 GB",
        "about": "Films and series with its own apps for LG and Samsung TVs, phones and consoles.",
        "note": "Add a library in the first-time setup and pick the folder /media.",
        "image": "jellyfin/jellyfin:latest", "ports": [(8096, 8096, "tcp")],
        "data": {"config": "/config", "cache": "/cache"}, "media": "/media", "gpu": True},
    "navidrome": {
        "name": "Navidrome", "group": "Media", "color": "#3b8ee0", "size": "300 MB",
        "about": "Your own Spotify: streams your music to the web and to Subsonic apps on the phone.",
        "image": "deluan/navidrome:latest", "ports": [(4533, 4533, "tcp")],
        "data": {"data": "/data"}, "media": "/music"},
    "audiobookshelf": {
        "name": "Audiobookshelf", "group": "Media", "color": "#c58a3d", "size": "400 MB",
        "about": "Audiobooks and podcasts. Remembers where you stopped, with a phone app.",
        "note": "When you add a library, pick a folder inside /media.",
        "image": "ghcr.io/advplyr/audiobookshelf:latest", "ports": [(13378, 80, "tcp")],
        "data": {"config": "/config", "metadata": "/metadata"}, "media": "/media"},
    "photoprism": {
        "name": "PhotoPrism", "group": "Media", "color": "#4fb0a5", "size": "3 GB",
        "about": "Photo library that sorts pictures by place, date and what is in them. Uses a lot of memory.",
        "note": "Your pictures are only read, never changed. Start with Library → Index.",
        "image": "photoprism/photoprism:latest", "ports": [(2342, 2342, "tcp")],
        "data": {"storage": "/photoprism/storage"}, "media": "/photoprism/originals",
        "env": {"PHOTOPRISM_ADMIN_USER": "admin", "PHOTOPRISM_ADMIN_PASSWORD": "{password}",
                "PHOTOPRISM_READONLY": "true", "PHOTOPRISM_DATABASE_DRIVER": "sqlite",
                "PHOTOPRISM_SITE_URL": "http://localhost:2342/"},
        "login": "admin"},
    "nextcloud": {
        "name": "Nextcloud", "group": "Files", "color": "#2f86d6", "size": "1.4 GB",
        "about": "Your own cloud: calendar, contacts, notes, and automatic photo upload from the phone.",
        "note": "Choose a username and password on the first page. The rest can stay as it is.",
        "image": "nextcloud:stable", "ports": [(8081, 80, "tcp")], "data": {"html": "/var/www/html"}},
    "syncthing": {
        "name": "Syncthing", "group": "Files", "color": "#2fa6c9", "size": "50 MB",
        "about": "Keeps folders the same on your PC, phone and server, without any cloud.",
        "note": "It has no password at first. Set one right away under Actions → Settings → GUI.",
        "image": "syncthing/syncthing:latest", "ports": [(8384, 8384, "tcp"), (22000, 22000, "tcp"), (22000, 22000, "udp")],
        "data": {"data": "/var/syncthing"}},
    "stirling": {
        "name": "Stirling PDF", "group": "Tools", "color": "#d64b4b", "size": "1.5 GB",
        "about": "Merge, split, sign, shrink and convert PDF files without uploading them anywhere.",
        "note": "If it asks you to sign in the first time: user admin, password stirling. It then has you change it.",
        "image": "stirlingtools/stirling-pdf:latest", "ports": [(8082, 8080, "tcp")], "data": {"configs": "/configs"}},
    "ittools": {
        "name": "IT Tools", "group": "Tools", "color": "#35b06f", "size": "60 MB",
        "about": "A box of small tools: converters, QR codes, password generator, network calculators.",
        "image": "corentinth/it-tools:latest", "ports": [(8083, 80, "tcp")], "data": {}},
    "mealie": {
        "name": "Mealie", "group": "Home", "color": "#e08a3c", "size": "600 MB",
        "about": "Recipe book and meal planner. Paste a link and it saves the recipe without the ads.",
        "note": "First sign-in: changeme@example.com with the password MyPassword. Change both right away.",
        "image": "ghcr.io/mealie-recipes/mealie:latest", "ports": [(9925, 9000, "tcp")],
        "data": {"data": "/app/data"}, "env": {"ALLOW_SIGNUP": "false"}},
    "freshrss": {
        "name": "FreshRSS", "group": "Home", "color": "#3d7fd9", "size": "200 MB",
        "about": "News from all the sites you follow in one quiet list.",
        "note": "Pick SQLite as the database in the setup.",
        "image": "freshrss/freshrss:latest", "ports": [(8084, 80, "tcp")],
        "data": {"data": "/var/www/FreshRSS/data"}, "env": {"CRON_MIN": "13,43"}},
    "homeassistant": {
        "name": "Home Assistant", "group": "Home", "color": "#28a8e0", "size": "2 GB",
        "about": "Smart home: lights, plugs, sensors and automations from almost every brand.",
        "image": "ghcr.io/home-assistant/home-assistant:stable", "ports": [(8123, 8123, "tcp")],
        "host_network": True, "data": {"config": "/config"}},
    "adguard": {
        "name": "AdGuard Home", "group": "Network", "color": "#5fae5c", "size": "80 MB",
        "about": "Blocks ads and trackers for every device in the house, TVs included.",
        "note": "In the setup, change the web interface port to 3000. Then set this server as the DNS server in your router.",
        "image": "adguard/adguardhome:latest", "ports": [(3000, 3000, "tcp"), (53, 53, "tcp"), (53, 53, "udp")],
        "data": {"work": "/opt/adguardhome/work", "conf": "/opt/adguardhome/conf"}},
    "uptimekuma": {
        "name": "Uptime Kuma", "group": "Network", "color": "#5cc98a", "size": "500 MB",
        "about": "Checks that websites and devices are up, and tells you when one goes down.",
        "image": "louislam/uptime-kuma:2", "ports": [(3001, 3001, "tcp")], "data": {"data": "/app/data"}},
    "minecraft": {
        "name": "Minecraft server", "group": "Games", "color": "#6a9e4a", "size": "800 MB + world",
        "about": "Java Edition server for you and your friends. Uses about 2 GB of memory while it runs.",
        "note": "In Minecraft: Multiplayer → Add server, and type the address shown here.",
        "image": "itzg/minecraft-server:latest", "ports": [(25565, 25565, "tcp")], "web": False,
        "data": {"data": "/data"}, "env": {"EULA": "TRUE", "MEMORY": "2G"},
        "agree": "I accept the Minecraft EULA (minecraft.net/eula)"},
}


def public_catalog():
    return [{"id": i, "port": a["ports"][0][0], "web": a.get("web", True),
             **{k: a.get(k) for k in ("name", "group", "color", "size", "about", "note", "agree", "login")},
             "media": bool(a.get("media"))} for i, a in CATALOG.items()]


# ------------------------------------------------------------ web app side

def load(data_dir):
    try:
        with open(os.path.join(data_dir, STATUS)) as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def answers(port, timeout=0.8):
    """Does the app itself reply? Docker accepts connections before the app is ready, so ask something."""
    try:
        with socket.create_connection(("127.0.0.1", port), timeout) as s:
            s.sendall(b"GET / HTTP/1.0\r\nHost: localhost\r\n\r\n")
            return bool(s.recv(1))
    except OSError:
        return False


def ready(app, state):
    if state.get("state") != "running":
        return False
    if CATALOG[app].get("web", True):
        return answers(CATALOG[app]["ports"][0][0])
    return "starting" not in state.get("status", "")


# ------------------------------------------------- root side (stratum.py actions)

def _docker(*args, timeout=120, env=None):
    return subprocess.run(["docker", *args], capture_output=True, text=True, timeout=timeout,
                          env=dict(os.environ, **(env or {})))


def _err(r):
    lines = [x for x in (r.stderr or r.stdout).strip().splitlines() if x.strip() and "docker run --help" not in x]
    return lines[-1][:400] if lines else f"exit {r.returncode}"


def _cname(app):
    return "stratum-" + app


def snapshot():
    """What runs right now: {"docker": version or None, "apps": {...}}."""
    out = {"docker": None, "apps": {}}
    if not shutil.which("docker"):
        return out
    try:
        r = _docker("version", "--format", "{{.Server.Version}}", timeout=20)
        if r.returncode:
            return out
        out["docker"] = r.stdout.strip()
        r = _docker("ps", "-a", "--filter", "label=stratum.app", "--format", "{{json .}}", timeout=20)
        for line in r.stdout.splitlines():
            c = json.loads(line)
            app = c["Names"].removeprefix("stratum-")
            if app in CATALOG:
                out["apps"][app] = {"state": c["State"], "status": c["Status"]}
        if any(a["state"] == "running" for a in out["apps"].values()):
            r = _docker("stats", "--no-stream", "--format", "{{.Name}}\t{{.MemUsage}}\t{{.CPUPerc}}", timeout=30)
            for line in r.stdout.splitlines():
                name, mem, cpu = (line.split("\t") + ["", ""])[:3]
                a = out["apps"].get(name.removeprefix("stratum-"))
                if a and name.startswith("stratum-"):
                    a["memory"], a["cpu"] = mem.split("/")[0].strip(), cpu
    except (OSError, subprocess.TimeoutExpired, ValueError):
        pass
    return out


def _passwords(change=None):
    path = os.path.join(APPS_ROOT, "passwords.json")
    try:
        with open(path) as f:
            data = json.load(f)
    except (OSError, ValueError):
        data = {}
    if change:
        change(data)
        fd = os.open(path + ".tmp", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump(data, f)
        os.replace(path + ".tmp", path)
    return data


def _media_mounts(data_dir, target):
    """Read-only mounts for the shares marked as media, and only for folders inside SHARES_ROOT."""
    try:
        with open(os.path.join(data_dir, "config.json")) as f:
            shares = json.load(f).get("shares", [])
    except (OSError, ValueError):
        shares = []
    root, args, used = os.path.realpath(SHARES_ROOT), [], set()
    for s in shares:
        path = os.path.realpath(str(s.get("path", "")))
        if not s.get("media") or not path.startswith(root + os.sep) or not os.path.isdir(path):
            continue
        name = base = re.sub(r"[^A-Za-z0-9_-]+", "-", str(s.get("name", ""))).strip("-") or "media"
        n = 2
        while name.lower() in used:
            name, n = f"{base}-{n}", n + 1
        used.add(name.lower())
        if "," in path or '"' in path:
            continue
        # rslave: a disk that is attached later shows up in the app too (not every system allows it)
        r = subprocess.run(["findmnt", "-n", "-o", "PROPAGATION", "-T", path], capture_output=True, text=True, timeout=10)
        follow = ",bind-propagation=rslave" if "shared" in r.stdout else ""
        args += ["--mount", f"type=bind,src={path},dst={target}/{name},readonly{follow}"]
    return args


def run_command(app, data_dir, password=None):
    """The complete `docker run` for an app: (arguments, environment)."""
    a = CATALOG[app]
    args = ["run", "-d", "--name", _cname(app), "--label", "stratum.app=" + app, "--restart", "unless-stopped",
            "--security-opt", "no-new-privileges", "--log-opt", "max-size=10m", "--log-opt", "max-file=2"]
    if a.get("host_network"):
        args += ["--network", "host"]
    else:
        for host, inside, proto in a["ports"]:
            args += ["-p", f"{host}:{inside}/{proto}"]
    for name, inside in a["data"].items():
        args += ["-v", f"{os.path.join(APPS_ROOT, app, name)}:{inside}"]
    if a.get("media"):
        args += _media_mounts(data_dir, a["media"])
    if a.get("gpu") and os.path.isdir("/dev/dri"):
        args += ["--device", "/dev/dri"]
    env = {"TZ": _timezone(), **a.get("env", {})}
    env = {k: v.replace("{password}", password or "") for k, v in env.items()}
    for k in env:
        args += ["-e", k]  # the value comes from our environment, so passwords don't show in `ps`
    return args + [a["image"]], env


def _timezone():
    try:
        return os.path.realpath("/etc/localtime").split("zoneinfo/", 1)[1]
    except IndexError:
        return "Etc/UTC"


def _install_docker(say):
    if not shutil.which("docker"):
        if not shutil.which("apt-get"):
            raise RuntimeError("Install Docker with your system's package manager first, then try again.")
        say("Installing Docker (only needed the first time)")
        env = dict(os.environ, DEBIAN_FRONTEND="noninteractive")
        subprocess.run(["apt-get", "update", "-q"], capture_output=True, timeout=600, env=env)
        r = subprocess.run(["apt-get", "install", "-y", "-q", "docker.io"], capture_output=True, text=True, timeout=1800, env=env)
        if r.returncode or not shutil.which("docker"):
            raise RuntimeError("Docker couldn't be installed: " + _err(r))
    if _docker("info", timeout=30).returncode:
        subprocess.run(["systemctl", "enable", "--now", "docker"], capture_output=True, timeout=120)
        for _ in range(15):
            if not _docker("info", timeout=30).returncode:
                return
            time.sleep(2)
        raise RuntimeError("Docker is installed but doesn't start. Restarting the server usually helps.")


def _pull(app):
    r = _docker("pull", "-q", CATALOG[app]["image"], timeout=5400)
    if r.returncode:
        raise RuntimeError("The download failed: " + _err(r))


def _create(app, data_dir, say):
    os.makedirs(APPS_ROOT, mode=0o711, exist_ok=True)
    a, password = CATALOG[app], None
    if "{password}" in str(a.get("env")):
        password = _passwords().get(app) or secrets.token_urlsafe(9)
        _passwords(lambda d: d.update({app: password}))
    args, env = run_command(app, data_dir, password)
    r = _docker(*args, env=env, timeout=300)
    if r.returncode:
        _docker("rm", "-f", _cname(app))
        raise RuntimeError(f"{a['name']} couldn't start: {_err(r)}")
    say("Waiting for it to start")
    _wait_ready(app)


def _wait_ready(app, seconds=180):
    a, port = CATALOG[app], CATALOG[app]["ports"][0][0]
    end = time.time() + seconds
    while time.time() < end:
        r = _docker("inspect", "-f", "{{.State.Status}} {{.RestartCount}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}", _cname(app), timeout=20)
        state, restarts, healthy = r.stdout.split() if r.returncode == 0 else ("gone", "0", "none")
        if state in ("exited", "dead", "gone") or int(restarts) >= 3:
            logs = _docker("logs", "--tail", "4", _cname(app), timeout=20)
            raise RuntimeError(f"{a['name']} stops again right after starting. Its last words: "
                               + " | ".join(re.sub(r"\x1b\[[0-9;]*m", "", logs.stdout + logs.stderr).strip().splitlines()[-4:])[:600])
        if a.get("web", True):
            try:
                urllib.request.build_opener(urllib.request.ProxyHandler({})).open(f"http://127.0.0.1:{port}/", timeout=5).close()
                return True
            except urllib.error.HTTPError as e:
                if e.code < 500:
                    return True
            except (OSError, ValueError):
                pass
        elif healthy in ("healthy", "none"):
            return True
        time.sleep(2)
    return False


def _busy_port(app):
    for port, _, proto in CATALOG[app]["ports"]:
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM if proto == "tcp" else socket.SOCK_DGRAM)
        try:
            if proto == "tcp":
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            s.bind(("0.0.0.0", port))
        except OSError:
            return port
        finally:
            s.close()
    return None


def run(req, data_dir, write):
    """Do one request. `write(text)` stores the status file for the web app."""
    op, app = req.get("op"), req.get("app")
    log, prev = [], load(data_dir)
    job = {"id": req.get("id"), "op": op, "app": app, "state": "running", "log": log, "time": int(time.time())}
    snap = {"docker": prev.get("docker"), "apps": prev.get("apps") or {}}

    def save():
        job["time"] = int(time.time())
        out = dict(snap, time=int(time.time()), passwords=_passwords())
        out["job"] = prev.get("job") if op == "status" else job
        write(json.dumps(out))

    def say(text):
        log.append(text)
        save()

    if op == "status":
        snap = snapshot()
        return save()
    try:
        if op not in OPS or app not in CATALOG:
            raise RuntimeError("Unknown app or action")
        if time.time() - req.get("requested", 0) > 6 * 3600:
            raise RuntimeError("This request is too old. Please try again.")
        a, name = CATALOG[app], _cname(app)
        save()
        exists = shutil.which("docker") and _docker("inspect", name).returncode == 0
        if op != "install" and not exists:
            raise RuntimeError(f"{a['name']} isn't installed")
        if op == "install":
            if exists:
                raise RuntimeError(f"{a['name']} is already installed")
            if shutil.disk_usage("/var/lib").free < 5 * 2 ** 30:
                raise RuntimeError("The system disk has less than 5 GB free. Make room first (Disk cleaner → Clean up the system).")
            busy = _busy_port(app)
            if busy:
                raise RuntimeError(f"Port {busy} is already used by another program on this server, so {a['name']} can't use it.")
            _install_docker(say)
            say(f"Downloading {a['name']} ({a['size']})")
            _pull(app)
            say("Starting it")
            _create(app, data_dir, say)
        elif op == "update":
            say("Downloading the newest version")
            before = _docker("inspect", "-f", "{{.Image}}", name).stdout.strip()
            _pull(app)
            if _docker("image", "inspect", "-f", "{{.Id}}", a["image"]).stdout.strip() == before:
                say("It already is the newest version")
            else:
                say("Starting the new version")
                _docker("rm", "-f", name, timeout=180)
                _create(app, data_dir, say)
                _docker("image", "rm", before)
        elif op == "remove":
            say("Removing it")
            r = _docker("rm", "-f", name, timeout=180)
            if r.returncode:
                raise RuntimeError(_err(r))
            _docker("image", "rm", a["image"], timeout=180)
            if req.get("data") is True:
                shutil.rmtree(os.path.join(APPS_ROOT, app), ignore_errors=True)
                _passwords(lambda d: d.pop(app, None))
                say("Its settings and data were deleted")
            else:
                say("Its settings and data were kept, in case you install it again")
        else:
            r = _docker(op, name, timeout=180)
            if r.returncode:
                raise RuntimeError(_err(r))
            if op != "stop":
                _wait_ready(app)
        job["state"] = "done"
    except (RuntimeError, OSError, subprocess.TimeoutExpired) as e:
        job["state"] = "failed"
        log.append("It took too long and was stopped." if isinstance(e, subprocess.TimeoutExpired) else str(e))
    snap = snapshot()
    save()
    return job
