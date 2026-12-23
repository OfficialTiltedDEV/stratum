"""Fans: read speeds (anyone), and control them (root helper, with safety limits).

Linux shows fans in /sys/class/hwmon/hwmonN/: fanN_input (RPM), pwmN (0-255 power) and
pwmN_enable (1 = manual, 2+ = automatic/BIOS). hwmonN numbers can change between boots, so fans are
named by chip name + the device behind it (e.g. "it8686@it87.2624/pwm2").

The controller (stratum.py fans, run as root by stratum-fans.service) only touches fans an admin set
to "fixed" or "curve", never goes below FLOOR, switches every controlled fan to 100% when the CPU is
hot or a temperature can't be read, and hands fans back to the motherboard when it stops.
"""

import json
import os
import re
import signal
import subprocess
import time

HWMON = os.environ.get("STRATUM_HWMON", "/sys/class/hwmon")
FLOOR = 20          # % - never slower than this (some fans stop below it)
HOT = 85            # °C on the CPU: all controlled fans to 100%
CPU_SENSORS = ("coretemp", "k10temp", "zenpower", "cpu_thermal")


def _r(p):
    try:
        with open(p) as f:
            return f.read().strip()
    except OSError:
        return ""


def _settable(p):
    """Can the fan's power be set at all? The driver leaves out the write permission when it can't. (The web server
    itself is never allowed to: the controller below does it, as root. So don't ask what this process may do.)"""
    try:
        return bool(os.stat(p).st_mode & 0o200)
    except OSError:
        return False


def _chip_id(path):
    name = _r(os.path.join(path, "name")) or "chip"
    dev = os.path.realpath(os.path.join(path, "device")) if os.path.exists(os.path.join(path, "device")) else path
    return f"{name}@{os.path.basename(dev)}"


def chips():
    out = []
    try:
        entries = sorted(os.listdir(HWMON))
    except OSError:
        return out
    for e in entries:
        path = os.path.join(HWMON, e)
        try:
            files = os.listdir(path)
        except OSError:
            continue
        cid, name = _chip_id(path), _r(os.path.join(path, "name"))
        fans, pwms, temps = [], [], []
        for f in sorted(files):
            m = re.fullmatch(r"fan(\d+)_input", f)
            if m:
                n = m.group(1)
                rpm = _r(os.path.join(path, f))
                fans.append({"id": f"{cid}/fan{n}", "n": int(n), "rpm": int(rpm) if rpm.isdigit() else None,
                             "label": _r(os.path.join(path, f"fan{n}_label")) or f"Fan {n}"})
            m = re.fullmatch(r"pwm(\d+)", f)
            if m:
                n = m.group(1)
                v, en = _r(os.path.join(path, f)), _r(os.path.join(path, f"pwm{n}_enable"))
                pwms.append({"id": f"{cid}/pwm{n}", "n": int(n), "value": int(v) if v.isdigit() else None,
                             "percent": round(int(v) * 100 / 255) if v.isdigit() else None,
                             "mode": "manual" if en == "1" else "full" if en == "0" else "auto",
                             "writable": _settable(os.path.join(path, f))})
            m = re.fullmatch(r"temp(\d+)_input", f)
            if m:
                n, t = m.group(1), _r(os.path.join(path, f))
                if t.lstrip("-").isdigit():
                    temps.append({"id": f"{cid}/temp{n}", "label": _r(os.path.join(path, f"temp{n}_label")) or f"{name} temp {n}",
                                  "celsius": int(t) / 1000})
        if fans or pwms or temps:
            out.append({"id": cid, "name": name, "path": path, "fans": fans, "pwms": pwms, "temps": temps,
                        "cpu": name in CPU_SENSORS})
    return out


def cpu_temp(cs=None):
    best = None
    for c in cs if cs is not None else chips():
        if not c["cpu"]:
            continue
        for t in c["temps"]:
            if any(k in t["label"].lower() for k in ("package", "tctl", "tdie")) or best is None:
                best = t["celsius"] if best is None else max(best, t["celsius"])
    return best


def summary():
    cs = chips()
    fans = [dict(f, chip=c["name"]) for c in cs for f in c["fans"]]
    pwms = [dict(p, chip=c["name"]) for c in cs for p in c["pwms"]]
    temps = [dict(t, chip=c["name"]) for c in cs for t in c["temps"]]
    return {"fans": fans, "pwms": pwms, "temps": temps, "cpu_temp": cpu_temp(cs)}


# ------------------------------------------------------------ settings

def validate(cfg, known_pwms, known_temps):
    """Clean fan settings sent from the web page. Raises ValueError."""
    out = {}
    for pid, c in (cfg or {}).items():
        if pid not in known_pwms:
            raise ValueError(f"Unknown fan control: {pid}")
        mode = c.get("mode")
        if mode == "auto":
            continue
        if mode == "fixed":
            pct = int(c.get("percent", 50))
            out[pid] = {"mode": "fixed", "percent": min(max(pct, FLOOR), 100)}
        elif mode == "curve":
            pts = sorted((float(t), min(max(int(p), FLOOR), 100)) for t, p in c.get("curve", []))
            if len(pts) < 2 or any(not 0 <= t <= 110 for t, _ in pts):
                raise ValueError("A fan curve needs at least two points between 0 and 110 °C")
            sensor = c.get("sensor") or "cpu"
            if sensor != "cpu" and sensor not in known_temps:
                raise ValueError(f"Unknown temperature sensor: {sensor}")
            out[pid] = {"mode": "curve", "curve": [[t, p] for t, p in pts], "sensor": sensor}
        else:
            raise ValueError(f"Unknown fan mode: {mode}")
    return out


def curve_percent(curve, temp):
    if temp <= curve[0][0]:
        return curve[0][1]
    for (t1, p1), (t2, p2) in zip(curve, curve[1:]):
        if temp <= t2:
            return p1 + (p2 - p1) * (temp - t1) / (t2 - t1 or 1)
    return curve[-1][1]


# ---------------------------------------------------------- controller

AUTO_MODES = ("2", "5", "3", "4")  # automatic modes used by it87 / nct6775 / others, most common first


class Controller:
    def __init__(self, data_dir):
        self.data_dir = data_dir
        self.orig_file = os.path.join(data_dir, "fan-original.json")
        # pwm path -> {"enable": ..., "pwm": ...} as the motherboard had it before Stratum took over.
        # Kept on disk, so a restart of this controller still knows how to hand fans back.
        try:
            with open(self.orig_file) as f:
                self.original = json.load(f)
        except (OSError, ValueError):
            self.original = {}
        self.last = {}
        self.release_errors = {}  # pwm path -> why handing back failed

    def _config(self):
        try:
            with open(os.path.join(self.data_dir, "config.json")) as f:
                return json.load(f).get("fans") or {}
        except (OSError, ValueError):
            return {}

    def _write(self, path, value):
        with open(path, "w") as f:
            f.write(str(value))

    def _save_orig(self):
        tmp = self.orig_file + ".tmp"
        with open(tmp, "w") as f:
            json.dump(self.original, f)
        os.replace(tmp, self.orig_file)

    def _release(self, pwm_path):
        """Give a fan back to the motherboard exactly as it was, and check that it worked."""
        en = pwm_path + "_enable"
        o = self.original.get(pwm_path) or {}
        if isinstance(o, str):  # written by an older version: only the mode was kept
            o = {"enable": o}
        tried, ok = [], False
        if o.get("enable") == "1":
            # The motherboard itself had this fan on a fixed power: put that power back.
            try:
                self._write(en, "1")
                if str(o.get("pwm", "")).isdigit():
                    self._write(pwm_path, o["pwm"])
                ok = _r(en) == "1"
            except OSError as e:
                tried.append(f"1: {e.strerror or e}")
            candidates = [] if ok else list(AUTO_MODES)
        else:
            # Some chips (e.g. ITE on Gigabyte boards) reuse the manual power value as the starting point of
            # their automatic mode: put the motherboard's own value back first, while still in manual mode.
            if str(o.get("pwm", "")).isdigit():
                try:
                    self._write(pwm_path, o["pwm"])
                except OSError:
                    pass
            candidates = ([o["enable"]] if o.get("enable") not in (None, "") else []) + \
                [m for m in AUTO_MODES if m != o.get("enable")]
        for mode in candidates:
            try:
                self._write(en, mode)
                if _r(en) == mode:  # the driver really accepted it
                    ok = True
                    break
                tried.append(f"{mode}: not accepted")
            except OSError as e:
                tried.append(f"{mode}: {e.strerror or e}")
        if ok:
            self.release_errors.pop(pwm_path, None)
        else:
            # Nothing the driver accepts gives the fan back: keep it safe at full speed and say so.
            self.release_errors[pwm_path] = ("the motherboard’s sensor driver didn’t accept automatic mode ("
                                             + "; ".join(tried) + "). Restart the server to give it back.")
            try:
                self._write(en, "1")
                self._write(pwm_path, 255)
            except OSError:
                pass
        self.original.pop(pwm_path, None)
        self.last.pop(pwm_path, None)
        self._save_orig()

    def release_all(self):
        for p in list(self.original):
            self._release(p)

    def step(self):
        cfg = self._config()
        cs = chips()
        pwm_paths = {p["id"]: os.path.join(c["path"], f"pwm{p['n']}") for c in cs for p in c["pwms"]}
        temps = {t["id"]: t["celsius"] for c in cs for t in c["temps"]}
        cpu = cpu_temp(cs)
        status = {"t": time.time(), "cpu_temp": cpu, "safety": None, "fans": {}, "release_errors": {}}
        hot = cpu is not None and cpu >= HOT
        for pid, path in pwm_paths.items():
            c = cfg.get(pid)
            if not c:
                if path in self.original:
                    self._release(path)  # admin switched it back to automatic
                continue
            if c["mode"] == "fixed":
                pct = c["percent"]
            else:
                t = cpu if c.get("sensor") == "cpu" else temps.get(c.get("sensor"))
                if t is None:
                    pct, status["safety"] = 100, "a temperature can’t be read: fans at 100%"
                else:
                    pct = curve_percent(c["curve"], t)
            if hot:
                pct, status["safety"] = 100, f"CPU at {cpu:.0f} °C: fans at 100%"
            pct = min(max(pct, FLOOR), 100)
            try:
                if path not in self.original:
                    self.original[path] = {"enable": _r(path + "_enable") or "2", "pwm": _r(path)}
                    self._save_orig()
                if _r(path + "_enable") != "1":
                    self._write(path + "_enable", 1)
                value = round(pct * 255 / 100)
                if abs(value - self.last.get(path, -99)) >= 3 or pct == 100:  # small steps aren't worth the noise
                    self._write(path, value)
                    self.last[path] = value
                status["fans"][pid] = {"percent": round(pct), "ok": True}
            except OSError as e:
                status["fans"][pid] = {"percent": round(pct), "ok": False, "error": str(e)}
        by_path = {v: k for k, v in pwm_paths.items()}
        status["release_errors"] = {by_path.get(p, p): msg for p, msg in self.release_errors.items()}
        tmp = os.path.join(self.data_dir, "fan-control.json.tmp")
        with open(tmp, "w") as f:
            json.dump(status, f)
        try:
            import pwd
            pw = pwd.getpwnam("stratum")
            os.chown(tmp, pw.pw_uid, pw.pw_gid)
        except (KeyError, ImportError, PermissionError):
            pass
        os.replace(tmp, os.path.join(self.data_dir, "fan-control.json"))
        return status

    def run(self):
        def stop(*_):
            self.release_all()
            raise SystemExit(0)
        signal.signal(signal.SIGTERM, stop)
        signal.signal(signal.SIGINT, stop)
        try:
            while True:
                try:
                    self.step()
                except Exception as e:
                    print("fan control error:", e, flush=True)
                time.sleep(2)
        finally:
            self.release_all()


def status(data_dir):
    try:
        with open(os.path.join(data_dir, "fan-control.json")) as f:
            s = json.load(f)
        s["running"] = time.time() - s.get("t", 0) < 15
        return s
    except (OSError, ValueError):
        return {"running": False}


# ------------------------------------------------- finding hidden sensors

def detect(log):
    """Load the usual motherboard sensor drivers (root). Gigabyte boards need it87 with
    ignore_resource_conflict; ASUS/MSI/ASRock mostly use nct6775."""
    before = len(summary()["fans"])
    tried = []
    for mod, opts in (("nct6775", []), ("it87", []), ("it87", ["ignore_resource_conflict=1"])):
        if len(summary()["fans"]) > before:
            break
        subprocess.run(["modprobe", "-r", mod], capture_output=True)
        r = subprocess.run(["modprobe", mod] + opts, capture_output=True, text=True)
        tried.append(f"{mod} {' '.join(opts)}".strip() + ("" if r.returncode == 0 else " (not available)"))
        time.sleep(1)
    after = summary()["fans"]
    if len(after) > before:
        last = tried[-1].replace(" (not available)", "")
        mod, *opts = last.split()
        with open("/etc/modules-load.d/stratum-fans.conf", "w") as f:
            f.write(f"# Added by Stratum (Detect fan sensors)\n{mod}\n")
        if opts:
            with open("/etc/modprobe.d/stratum-fans.conf", "w") as f:
                f.write(f"# Added by Stratum (Detect fan sensors)\noptions {mod} {' '.join(opts)}\n")
        log.append(f"Found {len(after)} fan sensor(s) with the {mod} driver; it now loads at every start-up.")
    else:
        log.append("No extra fan sensors found. Tried: " + "; ".join(tried) +
                   ". Some motherboards don’t expose fans to Linux at all.")
