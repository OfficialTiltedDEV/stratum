"""Notice movies and music being played through the network drive (Samba, e.g. VLC on a TV box)
or the TV media server (DLNA), which Stratum's own players can't see.

Runs as root (it must look at other programs' open files) but only reads /proc and writes one
small file, external-playing.json, in Stratum's data folder. Every few seconds it lists the media
files that smbd / minidlnad processes have open, how far into the file they are, and which device
(IP address) is on the other end of the connection.
"""

import json
import os
import pwd
import socket
import struct
import time

WATCH = {"smbd": "network drive", "minidlnad": "TV media server", "minidlna": "TV media server"}
MEDIA = {".mp4", ".m4v", ".mkv", ".avi", ".mov", ".wmv", ".ts", ".m2ts", ".webm", ".mpg", ".mpeg",
         ".flv", ".3gp", ".ogv", ".mp3", ".flac", ".m4a", ".ogg", ".opus", ".wav", ".aac"}
KEEP = 45        # seconds to keep showing something after its file was last seen open (DLNA reconnects)
PAUSED_AFTER = 30


def _read(p):
    try:
        with open(p) as f:
            return f.read()
    except OSError:
        return ""


def _hex_ip(h):
    if len(h) == 8:
        return socket.inet_ntoa(struct.pack("<I", int(h, 16)))
    b = bytes.fromhex(h)
    b = b"".join(b[i:i + 4][::-1] for i in range(0, 16, 4))
    ip = socket.inet_ntop(socket.AF_INET6, b)
    return ip[7:] if ip.startswith("::ffff:") else ip


def _socket_peers():
    """inode -> remote IP for established TCP connections."""
    peers = {}
    for f in ("/proc/net/tcp", "/proc/net/tcp6"):
        for line in _read(f).splitlines()[1:]:
            p = line.split()
            if len(p) > 9 and p[3] == "01":  # ESTABLISHED
                try:
                    peers[p[9]] = _hex_ip(p[2].split(":")[0])
                except (ValueError, OSError):
                    pass
    return peers


def scan(shares):
    """Media files open right now: [{path, share, rel, via, client, pos, size}]"""
    roots = [(s["name"], os.path.realpath(s["path"])) for s in shares]
    peers = _socket_peers()
    found = {}
    for pid in os.listdir("/proc"):
        if not pid.isdigit():
            continue
        via = WATCH.get(_read(f"/proc/{pid}/comm").strip())
        if not via:
            continue
        try:
            fds = os.listdir(f"/proc/{pid}/fd")
        except OSError:
            continue
        files, client = [], None
        for fd in fds:
            try:
                target = os.readlink(f"/proc/{pid}/fd/{fd}")
            except OSError:
                continue
            if target.startswith("socket:["):
                client = client or peers.get(target[8:-1])
            elif os.path.splitext(target)[1].lower() in MEDIA:
                pos = 0
                for line in _read(f"/proc/{pid}/fdinfo/{fd}").splitlines():
                    if line.startswith("pos:"):
                        pos = int(line.split()[1])
                files.append((target, pos))
        for target, pos in files:
            for name, root in roots:
                if target.startswith(root + os.sep):
                    try:
                        size = os.path.getsize(target)
                    except OSError:
                        size = 0
                    key = f"{target}|{client}"
                    prev = found.get(key)
                    if not prev or pos > prev["pos"]:
                        found[key] = {"path": target, "share": name, "rel": os.path.relpath(target, root).replace(os.sep, "/"),
                                      "via": via, "client": client, "pos": pos, "size": size}
                    break
    return list(found.values())


def run(data_dir):
    out = os.path.join(data_dir, "external-playing.json")
    state = {}
    try:
        owner = pwd.getpwnam("stratum")
    except KeyError:
        owner = None
    while True:
        now = time.time()
        try:
            with open(os.path.join(data_dir, "config.json")) as f:
                shares = json.load(f).get("shares", [])
        except (OSError, ValueError):
            shares = []
        try:
            seen = scan(shares)
        except Exception as e:  # never stop watching because of one odd process
            print("watch error:", e, flush=True)
            seen = []
        for it in seen:
            key = f"{it['path']}|{it['client']}"
            old = state.get(key)
            moved = not old or it["pos"] != old["pos"]
            it["first_seen"] = old["first_seen"] if old else now
            it["last_seen"] = now
            it["last_moved"] = now if moved else old["last_moved"]
            it["max_pos"] = max(it["pos"], old["max_pos"] if old else 0)
            state[key] = it
        for k in [k for k, v in state.items() if now - v["last_seen"] > KEEP]:
            del state[k]
        items = [dict(v, paused=now - v["last_moved"] > PAUSED_AFTER) for v in state.values()]
        tmp = out + ".tmp"
        with open(tmp, "w") as f:
            json.dump({"t": now, "items": items}, f)
        if owner:
            os.chown(tmp, owner.pw_uid, owner.pw_gid)
        os.chmod(tmp, 0o640)
        os.replace(tmp, out)
        time.sleep(5)
