"""Devices on the home network, and alerts for new ones.

No special rights needed: sending one tiny UDP packet to every address on the local network makes
the kernel look up each device's hardware (MAC) address, which then appears in /proc/net/arp.
The first scan is taken as the list of devices you already have.
"""

import ipaddress
import os
import re
import socket
import subprocess
import shutil
import threading
import time

from .store import JsonFile

SCAN_EVERY = 300  # seconds


VIRTUAL = ("docker", "br-", "veth", "virbr", "podman")  # apps on this server, not devices at home


def _networks():
    """Local IPv4 networks (largest /24 around our own address), from `ip -o -4 addr`."""
    ip = shutil.which("ip") or "/usr/sbin/ip"
    nets = []
    try:
        out = subprocess.run([ip, "-o", "-4", "addr", "show", "scope", "global"],
                             capture_output=True, text=True, timeout=5).stdout
    except (OSError, subprocess.TimeoutExpired):
        out = ""
    if not out:
        # No `ip` tool: use the address we reach the network from, and assume a /24 home network.
        try:
            sk = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            sk.connect(("10.255.255.255", 1))
            own = ipaddress.ip_address(sk.getsockname()[0])
            sk.close()
            net = ipaddress.ip_network(f"{own}/24", strict=False)
            return [("", net, own)] if net.is_private else []
        except (OSError, ValueError):
            return nets
    for line in out.splitlines():
        parts = line.split()
        if "inet" not in parts:
            continue
        iface, cidr = parts[1], parts[parts.index("inet") + 1]
        if iface.startswith(VIRTUAL + ("tailscale", "lo")):
            continue
        try:
            itf = ipaddress.ip_interface(cidr)
        except ValueError:
            continue
        net = itf.network if itf.network.prefixlen >= 24 else ipaddress.ip_network(f"{itf.ip}/24", strict=False)
        if net.is_private:
            nets.append((iface, net, itf.ip))
    return nets


def _poke(net, own):
    """Make the kernel resolve every address in the network (fills the ARP table)."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.setblocking(False)
    for host in net.hosts():
        if host == own:
            continue
        try:
            s.sendto(b"\0", (str(host), 9))  # port 9 = "discard"
        except OSError:
            pass
    s.close()


def _virtual_networks():
    ip = shutil.which("ip") or "/usr/sbin/ip"
    nets = []
    try:
        out = subprocess.run([ip, "-o", "-4", "addr"], capture_output=True, text=True, timeout=5).stdout
        for line in out.splitlines():
            p = line.split()
            if "inet" in p and p[1].startswith(VIRTUAL):
                nets.append(ipaddress.ip_interface(p[p.index("inet") + 1]).network)
    except (OSError, ValueError, subprocess.TimeoutExpired):
        pass
    return nets


def _arp():
    out = {}
    try:
        with open("/proc/net/arp") as f:
            next(f)
            for line in f:
                p = line.split()
                if len(p) >= 6 and not p[5].startswith(VIRTUAL) and p[2] != "0x0" and p[3] != "00:00:00:00:00:00":
                    out[p[3].lower()] = {"ip": p[0], "iface": p[5]}
    except OSError:
        pass
    return out


def is_private_mac(mac):
    """Phones and tablets often use a random 'private' address per Wi-Fi network."""
    try:
        return bool(int(mac.split(":")[0], 16) & 0x02)
    except ValueError:
        return False


# What a device calls itself on the network says a lot: "iphone.home" is an iPhone, "DESKTOP-7QK" a Windows PC.
# (pattern in the name, kind, what to call it). The first match counts.
KINDS = (
    (r"iphone", "phone", "An iPhone"),
    (r"ipad", "tablet", "An iPad"),
    (r"apple-?tv", "tv", "An Apple TV"),
    (r"watch", "watch", "A smart watch"),
    (r"mac-?book|imac|mac-?mini|mac-?studio|mac-?pro|^mac\b", "computer", "A Mac"),
    (r"galaxy-?tab|\bsm-[tx]\d|\btab(let)?\b|kindle|fire-?hd", "tablet", "A tablet"),
    (r"galaxy|\bsm-[a-z]\d|android|\bpixel|oneplus|redmi|xiaomi|huawei|\bhonor|nokia|\boppo|\bmoto\b|\bmobile?\b", "phone", "An Android phone"),
    (r"\bphone\b|telefon", "phone", "A phone"),
    (r"stratum-?tv", "tv", "A Stratum TV"),
    (r"chromecast|google-?tv|fire-?tv|\baft[a-z]{1,2}\b|\bshield\b|bravia|webos|\blg.?.?tv|samsung.?tv|smart.?tv|\broku|\btv\b|tizen|viera", "tv", "A TV or streaming box"),
    (r"playstation|\bps[345]\b|xbox|nintendo|steam-?deck", "console", "A games console"),
    (r"raspberry|raspi|\brpi", "computer", "A Raspberry Pi"),
    (r"\bdesktop-|\blaptop-|windows|\bwin1[01]|\bsurface", "computer", "A Windows PC"),
    (r"thinkpad|\bpc\b|\bdell\b|lenovo|\basus|\bacer\b|laptop|desktop", "computer", "A PC"),
    (r"printer|laserjet|officejet|deskjet|\bepson|\bcanon|\bbrother|\bbrw[0-9a-f]{6}|\bnpi[0-9a-f]{5}", "printer", "A printer"),
    (r"sonos|homepod|google-?home|\bnest\b|\becho\b|alexa|speaker|soundbar", "speaker", "A speaker"),
    (r"camera|\bcam\b|\bring-|doorbell|reolink|\barlo\b|\bwyze", "home", "A camera or doorbell"),
    (r"\besp[-_]?(32|8266|[0-9a-f]{6})|shelly|tasmota|\btuya|\bhue\b|tradfri|\blifx|\bwled|\bkasa|\btapo|roborock|roomba|tibber|sensor|\bplug\b|\bbulb|vacuum",
     "home", "A smart home device"),
    (r"router|gateway|openwrt|unifi|\bfritz\b|\bap\b|access-?point|extender|repeater|fritz.?box|tp-?link|netgear|zyxel", "router", "A router or Wi-Fi point"),
    (r"\bnas\b|synology|qnap|server|proxmox|debian|ubuntu", "server", "A server"),
)


def describe(dev):
    """("phone", "An iPhone") for a device: from its own name, else from the name you gave it, else from its address."""
    for name in ((dev.get("name") or "").split(".")[0], dev.get("label") or ""):
        for pattern, kind, what in KINDS:
            if name and re.search(pattern, name.lower()):
                return kind, what
    if dev.get("private_mac"):
        return "phone", "A phone or tablet"  # they use a made-up hardware address on each Wi-Fi network
    return "", "Unknown device"


class Devices:
    def __init__(self, store):
        self.store = store
        self.lock = threading.Lock()
        self.file = JsonFile(os.path.join(store.dir, "devices.json"), lambda: {"devices": {}, "baseline": False})
        self.on_new = None  # callback(device) set by the alert system
        self.last_scan = 0

    def enabled(self):
        return (self.store.config.data.get("devices") or {}).get("enabled", True)

    def set_enabled(self, on):
        with self.store.lock:
            self.store.config.data["devices"] = {"enabled": bool(on)}
            self.store.config.save()

    def scan(self):
        nets = _networks()
        for iface, net, own in nets:
            _poke(net, own)
        time.sleep(3)  # let replies come back
        seen = _arp()
        now = int(time.time())
        new = []
        with self.lock:
            self.file.reload()
            d = self.file.data
            devs = d.setdefault("devices", {})
            virtual = _virtual_networks()  # versions before 2.20.2 listed apps from the app store as devices
            for mac in [m for m, v in devs.items() if m not in seen and any(ipaddress.ip_address(v["ip"]) in n for n in virtual)]:
                del devs[mac]
            for mac, info in seen.items():
                dev = devs.get(mac)
                if not dev:
                    try:
                        name = socket.gethostbyaddr(info["ip"])[0]
                    except (OSError, UnicodeError):
                        name = ""
                    dev = {"mac": mac, "ip": info["ip"], "name": name, "label": "", "first_seen": now,
                           "known": not d.get("baseline"), "private_mac": is_private_mac(mac)}
                    devs[mac] = dev
                    if not dev["known"]:
                        new.append(dev)
                dev.update(ip=info["ip"], last_seen=now)
            d["baseline"] = True
            self.file.save()
        self.last_scan = now
        for dev in new:
            if self.on_new:
                self.on_new(dev)

    def list(self):
        with self.lock:
            self.file.reload()
            devs = [dict(v) for v in self.file.data.get("devices", {}).values()]
        now = time.time()
        for v in devs:
            v["name"] = (v.get("name") or "").split(".")[0]  # "iphone.home": the router adds the ending
        yours = {v["name"].lower() for v in devs if v.get("known", True) and v["name"]}
        for v in devs:
            # Phones make up a new address now and then, and look like a new device: say so.
            v["again"] = bool(not v.get("known", True) and v.get("private_mac") and v["name"].lower() in yours)
            v["online"] = now - v.get("last_seen", 0) < SCAN_EVERY * 2.5
            v["kind"], v["kind_name"] = describe(v)
        devs.sort(key=lambda v: (v.get("known", True), not v["online"], tuple(int(x) for x in v["ip"].split("."))))
        return devs

    def unknown(self):
        return [v for v in self.list() if not v.get("known", True)]

    def update(self, mac, known=None, label=None, forget=False):
        with self.lock:
            self.file.reload()
            devs = self.file.data.setdefault("devices", {})
            if mac not in devs:
                raise ValueError("No such device")
            if forget:
                del devs[mac]
            else:
                if known is not None:
                    devs[mac]["known"] = bool(known)
                if label is not None:
                    devs[mac]["label"] = str(label).strip()[:40]
            self.file.save()

    def mark_all_known(self):
        with self.lock:
            self.file.reload()
            for v in self.file.data.get("devices", {}).values():
                v["known"] = True
            self.file.save()

    def run(self):
        time.sleep(30)
        while True:
            if self.enabled():
                try:
                    self.scan()
                except Exception as e:
                    print("device scan error:", e, flush=True)
            time.sleep(SCAN_EVERY)
