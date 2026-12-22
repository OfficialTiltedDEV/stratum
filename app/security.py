"""Security page: sign-in history, blocked addresses, open ports and SSH sign-ins.

The web app keeps security.json and refuses blocked addresses itself. The root helper reads the list
and puts the same addresses in the firewall (nftables), so they can't reach anything else either.
"""

import ipaddress
import json
import os
import re
import shutil
import socket
import struct
import subprocess
import threading
import time

from .store import JsonFile

KEEP_EVENTS = 400
MAX_FAILURES, WINDOW = 10, 3600   # wrong passwords from one address before it is blocked by itself
PORT_NAMES = {22: "SSH (terminal)", 53: "DNS", 68: "DHCP (gets the server's address)", 80: "Website", 111: "NFS helper",
              123: "Clock sync", 137: "Windows network drive", 138: "Windows network drive", 139: "Windows network drive",
              445: "Windows network drive", 443: "Website (HTTPS)", 546: "DHCP (gets the server's address)", 631: "Printing",
              1900: "TV media server (DLNA)", 2049: "NFS", 3702: "Windows network discovery", 5353: "Finds devices on the network",
              5355: "Finds devices on the network", 5357: "Windows network discovery", 8200: "TV media server (DLNA)",
              41641: "Tailscale"}


def valid_ip(text):
    try:
        ip = ipaddress.ip_address(str(text).strip())
    except ValueError:
        return None
    return str(getattr(ip, "ipv4_mapped", None) or ip)


def is_home(ip):
    a = ipaddress.ip_address(ip)
    return a.is_private or (a.version == 4 and a in ipaddress.ip_network("100.64.0.0/10"))


def protected(ip, own=()):
    """Why this address must never be blocked, or None."""
    a = ipaddress.ip_address(ip)
    if a.is_loopback or a.is_unspecified or a.is_multicast or ip in own:
        return "That is this server itself"
    try:
        with open("/proc/net/route") as f:
            for line in f.readlines()[1:]:
                p = line.split()
                if p[1] == "00000000" and socket.inet_ntoa(struct.pack("<L", int(p[2], 16))) == ip:
                    return "That is your router. Blocking it would cut the server off."
        with open("/etc/resolv.conf") as f:
            if any(line.split()[:2] == ["nameserver", ip] for line in f):
                return "The server needs that address to look up names on the internet"
    except (OSError, ValueError, IndexError):
        pass
    return None


class Security:
    def __init__(self, store):
        self.store = store
        self.lock = threading.RLock()
        self.file = JsonFile(os.path.join(store.dir, "security.json"), lambda: {"events": [], "blocks": {}})
        self.on_change = lambda: None  # asks the root helper to update the firewall

    def _save(self):
        try:
            self.file.save()
        except OSError as e:
            print(f"security: couldn't save: {e}", flush=True)

    def blocked(self, ip):
        with self.lock:
            b = self.file.data["blocks"].get(ip)
            return bool(b and (not b["until"] or b["until"] > time.time()))

    def blocks(self):
        with self.lock:
            now = time.time()
            return [dict(b, ip=ip) for ip, b in self.file.data["blocks"].items() if not b["until"] or b["until"] > now]

    def refresh(self):
        """`sudo stratum unblock` changes the file from outside."""
        with self.lock:
            try:
                self.file.reload()
            except (OSError, ValueError):
                pass

    def event(self, kind, ip, user="", device=""):
        with self.lock:
            ev = self.file.data["events"]
            ev.append({"time": int(time.time()), "kind": kind, "ip": ip, "user": user, "device": device})
            del ev[:-KEEP_EVENTS]
            self._save()

    def failed(self, ip, user, device, trusted):
        """A wrong password. Returns True when the address was blocked because of it."""
        self.event("failed", ip, user, device)
        since = time.time() - WINDOW
        with self.lock:
            n = sum(1 for e in self.file.data["events"] if e["kind"] == "failed" and e["ip"] == ip and e["time"] > since)
        if n < MAX_FAILURES or trusted or not valid_ip(ip) or protected(ip):
            return False
        hours = 1 if is_home(ip) else 24
        self.block(ip, hours, f"{n} wrong passwords within an hour", "Stratum")
        return True

    def block(self, ip, hours, reason, by):
        with self.lock:
            now = int(time.time())
            blocks = self.file.data["blocks"]
            for old in [k for k, b in blocks.items() if b["until"] and b["until"] < now]:
                del blocks[old]
            blocks[ip] = {"time": now, "until": now + int(hours * 3600) if hours else 0, "reason": reason, "by": by}
            self.event("blocked", ip, by)
        self.on_change()

    def unblock(self, ip, by):
        with self.lock:
            found = self.file.data["blocks"].pop(ip, None)
            if found:
                # earlier mistakes no longer count, or the next one would block it again
                for e in self.file.data["events"]:
                    if e["ip"] == ip and e["kind"] == "failed":
                        e["kind"] = "failed-old"
                self.event("unblocked", ip, by)
        if found:
            self.on_change()
        return bool(found)


# ------------------------------------------------- root side (stratum.py collect/actions)

def firewall(data_dir):
    """Make the firewall match the block list. Only Stratum's own table is touched."""
    nft = shutil.which("nft") or "/usr/sbin/nft"
    if not os.path.exists(nft):
        return "nftables isn't installed"
    try:
        with open(os.path.join(data_dir, "security.json")) as f:
            blocks = json.load(f)["blocks"]
        items = [(valid_ip(k), int(b.get("until") or 0)) for k, b in blocks.items()]
    except FileNotFoundError:
        items = []
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return "the block list can't be read"
    own, now, sets = own_addresses(), time.time(), {4: [], 6: []}
    for ip, until in items:
        if not ip or protected(ip, own) or (until and until <= now + 1):
            continue
        left = f" timeout {int(until - now)}s" if until else ""
        sets[ipaddress.ip_address(ip).version].append(ip + left)
    script = "add table inet stratum\ndelete table inet stratum\n"
    if sets[4] or sets[6]:
        script += "table inet stratum {\n"
        for v, kind in ((4, "ipv4_addr"), (6, "ipv6_addr")):
            el = f" elements = {{ {', '.join(sets[v])} }}" if sets[v] else ""
            script += f" set blocked{v} {{ type {kind}; flags timeout;{el} }}\n"
        script += (" chain incoming {\n  type filter hook prerouting priority -300; policy accept;\n"
                   "  ip saddr @blocked4 drop\n  ip6 saddr @blocked6 drop\n }\n}\n")
    r = subprocess.run([nft, "-f", "-"], input=script, capture_output=True, text=True, timeout=20)
    return None if r.returncode == 0 else (r.stderr.strip().splitlines() or ["the firewall refused the list"])[0][:200]


def own_addresses():
    try:
        r = subprocess.run(["ip", "-j", "addr"], capture_output=True, text=True, timeout=10)
        return {a["local"] for i in json.loads(r.stdout) for a in i.get("addr_info", []) if "local" in a}
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return set()


def _ports():
    ss = shutil.which("ss")
    if not ss:
        return None
    found = {}
    for flag, proto in (("-t", "tcp"), ("-u", "udp")):
        r = subprocess.run([ss, "-H", "-l", "-n", "-p", flag], capture_output=True, text=True, timeout=20)
        for line in r.stdout.splitlines():
            p = line.split()
            if len(p) < 5:
                continue
            addr, _, port = p[3].rpartition(":")
            addr = addr.strip("[]").split("%")[0]
            if not port.isdigit():
                continue
            local = addr.startswith("127.") or addr == "::1"
            m = re.search(r'users:\(\("([^"]+)"', line)
            e = found.setdefault((int(port), proto), {"port": int(port), "proto": proto, "local": True, "program": ""})
            e["local"] = e["local"] and local
            e["program"] = e["program"] or (m.group(1) if m else "")
    # hundreds of short-lived UDP sockets mean nothing to a person
    return sorted((e for e in found.values() if e["proto"] == "tcp" or e["port"] < 32768 or e["port"] == 41641),
                  key=lambda e: (e["local"], e["port"]))


# the name is chosen by the attacker and may itself contain "from 1.2.3.4 port 5": only the end of the line counts
_FAILED = re.compile(r"(?:Failed \S+ for (?:invalid user )?(?P<u1>.*)|Invalid user (?P<u2>.*)) "
                     r"from (?P<ip>[0-9a-fA-F.:]+) port (?P<p>\d+)(?: ssh2)?\s*$")
_OK = re.compile(r"\]: Accepted (?P<how>\S+) for (?P<u>\S+) from (?P<ip>[0-9a-fA-F.:]+) port")


def parse_ssh(text):
    failed, ok, seen = {}, [], set()
    for line in text.splitlines():
        stamp = line.split(" ", 1)[0]
        try:
            t = int(float(stamp))
        except ValueError:
            continue
        m = _OK.search(line)
        if m:
            ok.append({"time": t, "user": m["u"], "ip": m["ip"], "how": "key" if m["how"] == "publickey" else m["how"]})
            continue
        m = _FAILED.search(line)
        if m:
            f = failed.setdefault(m["ip"], {"ip": m["ip"], "count": 0, "last": 0, "users": []})
            f["last"] = t
            # "Invalid user" is followed by "Failed password" for the same connection: count it once
            if m["u2"] is not None:
                seen.add((m["ip"], m["p"]))
                f["count"] += 1
            elif (m["ip"], m["p"]) in seen:
                seen.discard((m["ip"], m["p"]))
            else:
                f["count"] += 1
            u = (m["u1"] or m["u2"] or "")[:32]
            if u and u not in f["users"] and len(f["users"]) < 5:
                f["users"].append(u)
    return {"failed": sorted(failed.values(), key=lambda f: -f["count"])[:50], "accepted": ok[-20:][::-1]}


def collect(data_dir):
    out = {"firewall_error": firewall(data_dir), "ports": None, "ssh": None}
    try:
        out["ports"] = _ports()
        if shutil.which("journalctl"):
            r = subprocess.run(["journalctl", "-q", "--no-pager", "-o", "short-unix", "--since", "-7d", "-t", "sshd",
                                "-t", "sshd-session"], capture_output=True, text=True, errors="replace", timeout=60)
            out["ssh"] = parse_ssh(r.stdout)
        sshd = shutil.which("sshd") or "/usr/sbin/sshd"
        if os.path.exists(sshd):
            r = subprocess.run([sshd, "-T"], capture_output=True, text=True, timeout=20)
            conf = dict(line.split(" ", 1) for line in r.stdout.splitlines() if " " in line)
            if conf:
                out["sshd"] = {"root": conf.get("permitrootlogin"), "passwords": conf.get("passwordauthentication")}
    except (OSError, subprocess.TimeoutExpired) as e:
        out["error"] = str(e)
    return out
