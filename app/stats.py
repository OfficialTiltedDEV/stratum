"""System statistics read straight from /proc and /sys (works on any Linux)."""

import os
import platform
import shutil
import socket
import subprocess
import threading
import time

SKIP_FS = {
    "proc", "sysfs", "devtmpfs", "devpts", "tmpfs", "cgroup", "cgroup2", "securityfs",
    "pstore", "debugfs", "tracefs", "configfs", "fusectl", "mqueue", "hugetlbfs",
    "autofs", "binfmt_misc", "bpf", "overlay", "squashfs", "nsfs", "ramfs", "efivarfs",
    "rpc_pipefs", "fuse.gvfsd-fuse", "fuse.portal", "selinuxfs",
}


RAPL = "/sys/class/powercap/intel-rapl:0"


def read(path, default=""):
    try:
        with open(path) as f:
            return f.read()
    except OSError:
        return default


class Sampler:
    """Samples CPU and network counters in the background so rates are always ready."""

    def __init__(self, interval=2.0, history=60):
        self.interval = interval
        self.history = history
        self.lock = threading.Lock()
        self.cpu_percent = 0.0
        self.per_core = []
        self.net_rates = {}
        self.hist = {"cpu": [], "mem": [], "rx": [], "tx": [], "power": []}
        self.power_w = None
        self._rapl_max = int(read(RAPL + "/max_energy_range_uj", "0").strip() or 0)
        e = self._energy()
        self._prev_energy = (e, time.monotonic()) if e is not None else None
        self._prev_cpu = self._cpu_times()
        self._prev_net = (time.monotonic(), self._net_counters())

    @staticmethod
    def _energy():
        """CPU package energy counter in microjoules (Intel/AMD RAPL), or None if unreadable."""
        v = read(RAPL + "/energy_uj").strip()
        return int(v) if v.isdigit() else None

    @staticmethod
    def _cpu_times():
        out = {}
        for line in read("/proc/stat").splitlines():
            if line.startswith("cpu"):
                parts = line.split()
                vals = list(map(int, parts[1:]))
                idle = vals[3] + (vals[4] if len(vals) > 4 else 0)
                out[parts[0]] = (sum(vals), idle)
        return out

    @staticmethod
    def _net_counters():
        out = {}
        for line in read("/proc/net/dev").splitlines()[2:]:
            name, _, data = line.partition(":")
            name = name.strip()
            fields = data.split()
            if name == "lo" or name.startswith(("ifb", "veth")) or len(fields) < 9:
                continue
            out[name] = (int(fields[0]), int(fields[8]))
        return out

    def _tick(self):
        cur = self._cpu_times()
        usage = {}
        for k, (total, idle) in cur.items():
            pt, pi = self._prev_cpu.get(k, (0, 0))
            dt, di = total - pt, idle - pi
            usage[k] = round(100.0 * (dt - di) / dt, 1) if dt > 0 else 0.0
        self._prev_cpu = cur

        now = time.monotonic()
        net = self._net_counters()
        pt, pnet = self._prev_net
        elapsed = max(now - pt, 1e-6)
        rates = {}
        for k, (rx, tx) in net.items():
            prx, ptx = pnet.get(k, (rx, tx))
            rates[k] = (max(rx - prx, 0) / elapsed, max(tx - ptx, 0) / elapsed)
        self._prev_net = (now, net)

        power = None
        e = self._energy()
        if e is not None and self._prev_energy:
            de = e - self._prev_energy[0]
            if de < 0 and self._rapl_max:
                de += self._rapl_max  # counter wrapped around
            dt = now - self._prev_energy[1]
            if de >= 0 and dt > 0:
                power = round(de / 1e6 / dt, 1)
        self._prev_energy = (e, now) if e is not None else None

        mem = memory()
        with self.lock:
            self.cpu_percent = usage.get("cpu", 0.0)
            self.per_core = [usage[k] for k in sorted(usage, key=lambda s: (len(s), s)) if k != "cpu"]
            self.net_rates = rates
            self.power_w = power
            for key, val in (("cpu", self.cpu_percent), ("mem", mem["percent"]),
                             ("rx", sum(r[0] for r in rates.values())),
                             ("tx", sum(r[1] for r in rates.values())),
                             ("power", power or 0)):
                h = self.hist[key]
                h.append(round(val, 1))
                del h[:-self.history]

    def run(self):
        while True:
            time.sleep(self.interval)
            try:
                self._tick()
            except Exception as e:
                print("sampler error:", e, flush=True)

    def snapshot(self):
        with self.lock:
            return {
                "cpu_percent": self.cpu_percent,
                "per_core": list(self.per_core),
                "net_rates": dict(self.net_rates),
                "power_w": self.power_w,
                "history": {k: list(v) for k, v in self.hist.items()},
            }


def memory():
    info = {}
    for line in read("/proc/meminfo").splitlines():
        key, _, rest = line.partition(":")
        parts = rest.split()
        if parts:
            info[key] = int(parts[0]) * 1024
    total = info.get("MemTotal", 0)
    avail = info.get("MemAvailable", info.get("MemFree", 0))
    stotal = info.get("SwapTotal", 0)
    sused = stotal - info.get("SwapFree", 0)
    return {
        "total": total, "used": total - avail, "available": avail,
        "percent": round(100.0 * (total - avail) / total, 1) if total else 0.0,
        "swap_total": stotal, "swap_used": sused,
    }


def disks():
    out, seen = [], set()
    for line in read("/proc/mounts").splitlines():
        parts = line.split()
        if len(parts) < 3:
            continue
        dev, mnt, fs = parts[0], parts[1].replace("\\040", " "), parts[2]
        if fs in SKIP_FS or mnt.startswith(("/snap/", "/proc", "/sys", "/run", "/dev")):
            continue
        if dev in seen:
            continue
        try:
            u = shutil.disk_usage(mnt)
        except OSError:
            continue
        if u.total == 0:
            continue
        seen.add(dev)
        out.append({"device": dev, "mount": mnt, "fs": fs, "total": u.total, "used": u.used,
                    "free": u.free, "percent": round(100.0 * u.used / u.total, 1)})
    return out


def raid():
    """Software RAID (mdadm) arrays from /proc/mdstat."""
    arrays, cur = [], None
    for line in read("/proc/mdstat").splitlines():
        if line.startswith("md") and ":" in line:
            name, _, rest = line.partition(":")
            words = rest.split()
            cur = {"name": name.strip(), "state": words[0] if words else "?",
                   "level": next((w for w in words if w.startswith("raid")), ""),
                   "devices": [w.split("[")[0] for w in words if "[" in w],
                   "health": "", "degraded": False, "sync": ""}
            arrays.append(cur)
        elif cur and "[" in line and "/" in line and "]" in line and "blocks" in line:
            health = line.strip().split()[-1]
            cur["health"] = health
            cur["degraded"] = "_" in health
        elif cur and ("recovery" in line or "resync" in line or "check" in line):
            cur["sync"] = line.strip()
    return arrays


def temperatures():
    temps = []
    base = "/sys/class/thermal"
    if os.path.isdir(base):
        for z in sorted(os.listdir(base)):
            if z.startswith("thermal_zone"):
                t = read(f"{base}/{z}/temp").strip()
                if t.lstrip("-").isdigit():
                    temps.append({"label": read(f"{base}/{z}/type").strip() or z,
                                  "celsius": round(int(t) / 1000, 1)})
    hw = "/sys/class/hwmon"
    if os.path.isdir(hw):
        for h in sorted(os.listdir(hw)):
            name = read(f"{hw}/{h}/name").strip()
            try:
                files = sorted(os.listdir(f"{hw}/{h}"))
            except OSError:
                continue
            for f in files:
                if f.startswith("temp") and f.endswith("_input"):
                    t = read(f"{hw}/{h}/{f}").strip()
                    if t.lstrip("-").isdigit():
                        label = read(f"{hw}/{h}/{f.replace('_input', '_label')}").strip()
                        temps.append({"label": f"{name} {label}".strip() or h,
                                      "celsius": round(int(t) / 1000, 1)})
    return temps[:12]


def os_name():
    for line in read("/etc/os-release").splitlines():
        if line.startswith("PRETTY_NAME="):
            return line.split("=", 1)[1].strip('"')
    return platform.system()


def cpu_model():
    for line in read("/proc/cpuinfo").splitlines():
        if line.lower().startswith(("model name", "hardware")):
            return line.split(":", 1)[1].strip()
    return platform.machine()


def local_ips():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))  # sends nothing; picks the LAN address
        ip = s.getsockname()[0]
        s.close()
        return [ip]
    except OSError:
        return []


def processes(limit=8):
    page = os.sysconf("SC_PAGE_SIZE")
    procs = []
    for pid in os.listdir("/proc"):
        if not pid.isdigit():
            continue
        statm = read(f"/proc/{pid}/statm").split()
        if len(statm) < 2:
            continue
        procs.append({"pid": int(pid), "name": read(f"/proc/{pid}/comm").strip(),
                      "rss": int(statm[1]) * page})
    procs.sort(key=lambda p: p["rss"], reverse=True)
    return procs[:limit], len(procs)


def services(units):
    if not units or not shutil.which("systemctl"):
        return [{"name": u, "state": "unknown"} for u in units]
    out = []
    for u in units:
        try:
            r = subprocess.run(["systemctl", "is-active", u], capture_output=True,
                               text=True, timeout=3)
            state = r.stdout.strip() or "unknown"
        except (OSError, subprocess.TimeoutExpired):
            state = "unknown"
        out.append({"name": u, "state": state})
    return out


def share_usage(shares):
    out = []
    for s in shares:
        try:
            u = shutil.disk_usage(s["path"])
            out.append({"name": s["name"], "total": u.total, "used": u.used, "free": u.free,
                        "percent": round(100.0 * u.used / u.total, 1) if u.total else 0})
        except OSError:
            out.append({"name": s["name"], "missing": True})
    return out


def collect(sampler, units, shares):
    up = float(read("/proc/uptime", "0").split()[0] or 0)
    load = read("/proc/loadavg", "0 0 0").split()[:3]
    top, count = processes()
    s = sampler.snapshot()
    return {
        "time": int(time.time()),
        "host": {
            "hostname": socket.gethostname(), "os": os_name(), "kernel": platform.release(),
            "arch": platform.machine(), "cpu_model": cpu_model(), "cores": os.cpu_count(),
            "uptime_seconds": int(up), "ips": local_ips(),
        },
        "cpu": {"percent": s["cpu_percent"], "per_core": s["per_core"],
                "load": [float(x) for x in load], "power_w": s["power_w"]},
        "memory": memory(),
        "disks": disks(),
        "raid": raid(),
        "shares": share_usage(shares),
        "network": [{"iface": k, "rx_rate": round(v[0]), "tx_rate": round(v[1])}
                    for k, v in sorted(s["net_rates"].items())],
        "temperatures": temperatures(),
        "processes": {"count": count, "top": top},
        "services": services(units),
        "history": s["history"],
    }
