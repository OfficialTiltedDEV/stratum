"""Alerts: watch for problems and send push notifications (ntfy) when they start and end."""

import base64
import os
import threading
import time
import urllib.request

from . import fans as fanmod, health, stats
from .store import JsonFile

CHECK_EVERY = 60          # seconds
REMIND_AFTER = 24 * 3600  # re-notify a problem that is still there after a day
SEVERITY = {"info": 0, "warn": 1, "crit": 2}
WORDING = 3               # goes up when the texts below are rewritten, so that dismissed alerts stay dismissed
SERVICES = {"smbd": "Windows file sharing", "nmbd": "Windows network names", "minidlna": "Films for older TVs (DLNA)", "docker": "Docker (your apps)",
            "tailscaled": "Tailscale", "ssh": "SSH", "sshd": "SSH", "nginx": "The web server nginx", "stratum-fans": "Fan control"}


def _header(text):
    """HTTP headers must be plain ASCII; ntfy understands RFC 2047 for anything else (æ, ø, °…)."""
    if text.isascii():
        return text
    return "=?UTF-8?B?" + base64.b64encode(text.encode()).decode() + "?="


def _dismissed_as(key, sev, msg):
    """What a dismissed alert must keep looking like to stay hidden. A temperature changes all the time and doesn't count."""
    return [sev, "" if key.startswith(("cpu:", "gpu:")) else msg]


class Alerts:
    def __init__(self, store, sampler, devices=None, now=None):
        self.store = store
        self.sampler = sampler
        self.devices = devices
        self.now = now
        self.lock = threading.Lock()
        self.file = JsonFile(os.path.join(store.dir, "alerts.json"), lambda: {"active": {}, "history": []})
        self.security = None  # set by serve(): addresses blocked for guessing passwords
        self.hot_since = None
        self.gpu_hot = {}
        self.fan_seen = {}   # fan id -> last time it was spinning
        self.fan_zero = {}   # fan id -> when it stopped

    # ---------------------------------------------------------- settings
    def settings(self):
        n = self.store.config.data.get("notify") or {}
        return {"enabled": bool(n.get("enabled")), "server": n.get("server") or "https://ntfy.sh",
                "topic": n.get("topic") or "", "min_severity": n.get("min_severity") or "warn"}

    def save_settings(self, enabled, server, topic, min_severity):
        server = (server or "https://ntfy.sh").strip().rstrip("/")
        topic = (topic or "").strip()
        if not server.startswith(("https://", "http://")):
            raise ValueError("The ntfy server must start with https://")
        if enabled and not (6 <= len(topic) <= 64 and all(c.isalnum() or c in "-_" for c in topic)):
            raise ValueError("The topic must be 6–64 letters, digits, - or _")
        if min_severity not in SEVERITY:
            min_severity = "warn"
        with self.store.lock:
            self.store.config.data["notify"] = {"enabled": bool(enabled), "server": server, "topic": topic,
                                                "min_severity": min_severity}
            self.store.config.save()

    # ------------------------------------------------------------- sending
    def send(self, title, message, severity="warn", resolved=False, force=False, news=False):
        s = self.settings()
        if not force and (not s["enabled"] or not s["topic"]):
            return False, "notifications are off"
        level = max(SEVERITY[severity], 1 if news else 0)  # news (a new device): not a problem, but you want to know
        if not force and not resolved and level < SEVERITY[s["min_severity"]]:
            return False, "below the chosen level"
        if not force and severity != "crit" and self.now and self.now.is_movie_night():
            return False, "held during movie night"  # sent once movie night ends
        prio = "2" if resolved else {"info": "3", "warn": "4", "crit": "5"}[severity]
        tags = "white_check_mark" if resolved else {"info": "information_source", "warn": "warning",
                                                     "crit": "rotating_light"}[severity]
        host = os.uname().nodename
        req = urllib.request.Request(f"{s['server']}/{s['topic']}", data=message.encode(), method="POST",
                                     headers={"Title": _header(f"[{host}] {title}"),
                                              "Priority": prio, "Tags": tags})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return 200 <= r.status < 300, f"HTTP {r.status}"
        except Exception as e:  # network down, DNS, server error...
            return False, str(e)

    # ------------------------------------------------------------ checking
    def conditions(self):
        """Return {key: (severity, title, message)} for every problem right now."""
        found = {}
        at = {}  # mount point -> the names you know it by
        for sh in self.store.all_shares():
            m = os.path.realpath(sh["path"])
            while m != "/" and not os.path.ismount(m):
                m = os.path.dirname(m)
            at.setdefault(m, []).append(sh["name"])
        for d in stats.disks():
            name = "The system disk" if d["mount"] == "/" else " and ".join(at.get(d["mount"], [])) or d["mount"]
            used = int(d["percent"])
            left = f"{d['free'] / 1e9:.0f} GB" if d["free"] > 2e9 else f"{d['free'] / 1e6:.0f} MB"
            if d["percent"] >= 97:
                found["full:" + d["mount"]] = ("crit", f"{name} is almost full", f"{used}% is used, about {left} is left. "
                                               "Cleaner shows what you can delete.")
            elif d["percent"] >= 90:
                found["full:" + d["mount"]] = ("warn", f"{name} is getting full", f"{used}% is used. Cleaner shows what you can delete.")
        for sh in self.store.all_shares():
            if not os.path.isdir(sh["path"]):
                found["share:" + sh["name"]] = ("warn", f"The folder for {sh['name']} is missing",
                                                f"{sh['path']} can’t be found. Is a disk unplugged?")
        for sv in stats.services(self.store.services()):
            name = SERVICES.get(sv["name"], sv["name"])
            tail = "" if name == sv["name"] else f" The service is called {sv['name']}."
            if sv["state"] == "failed":
                found["svc:" + sv["name"]] = ("crit", f"{name} has crashed", f"It stopped with an error.{tail}")
            elif sv["state"] in ("inactive", "deactivating"):
                found["svc:" + sv["name"]] = ("warn", f"{name} isn’t running", f"It has been stopped.{tail}")
        for r in stats.raid():
            if r["degraded"]:
                found["raid:" + r["name"]] = ("crit", f"The RAID {r['name']} has lost a disk",
                                              f"{r['level']}, {r['health']}. Your files are still there, but one more failure can lose them.")
        now = time.time()
        for f in fanmod.summary()["fans"]:
            if f["rpm"] is None:
                continue
            if f["rpm"] > 0:
                self.fan_seen[f["id"]] = now
                self.fan_zero.pop(f["id"], None)
            elif now - self.fan_seen.get(f["id"], 0) < 7200:  # it was spinning within the last 2 hours
                since = self.fan_zero.setdefault(f["id"], now)
                if now - since >= 30:
                    found["fan:" + f["id"]] = ("crit", f"{f['label']} has stopped",
                                               "It was turning before. Check that nothing blocks it and that its cable is "
                                               "plugged in. The processor can get too hot.")
        temps = stats.temperatures()
        cpu = next((t["celsius"] for t in temps if any(k in t["label"].lower()
                    for k in ("package", "x86_pkg", "tctl", "tdie"))), None)
        if cpu is not None and cpu >= 85:
            self.hot_since = self.hot_since or time.time()
            if time.time() - self.hot_since >= 300:
                found["cpu:hot"] = ("warn", "The processor is running hot", f"It has been at {cpu:.0f}°C for over 5 minutes. "
                                    "Check the fans and that air can reach the PC.")
        else:
            self.hot_since = None

        for g in (self.sampler.snapshot().get("gpus") or []) if self.sampler else []:
            t = g.get("temp")
            key = "gpu:hot:" + g["name"]
            if t is not None and t >= 95:
                found[key] = ("crit", "The graphics card is overheating",
                              f"The {g['name']} is at {t:.0f}°C. Check that its fan spins and that air can reach it.")
            elif t is not None and t >= 87:
                since = self.gpu_hot.setdefault(g["name"], time.time())
                if time.time() - since >= 120:
                    found[key] = ("warn", "The graphics card is running hot",
                                  f"The {g['name']} has been at {t:.0f}°C for over 2 minutes. Check its fan and the airflow.")
            else:
                self.gpu_hot.pop(g["name"], None)

        if self.security:
            for b in self.security.blocks():
                if b["by"] == "Stratum":
                    found["blocked:" + b["ip"]] = ("warn", f"Stratum blocked {b['ip']}", f"{b['reason']}. It is blocked until "
                                                   f"{time.strftime('%H:%M', time.localtime(b['until']))}. If that was someone at "
                                                   "home, unblock them under Security.")

        if self.devices and self.devices.enabled():
            for v in self.devices.unknown():
                what = v["kind_name"] if v["kind"] else "A new device"
                called = f"It calls itself “{v['name']}” and has" if v.get("name") else "It has"
                same = "You know a device with the same name, so it is probably that one with a new address. " if v["again"] else ""
                found["device:" + v["mac"]] = ("info", f"{what} joined your network", f"{called} the address {v['ip']}. {same}Is it yours? "
                                               "Then open Stratum and press “It’s mine”. If nobody at home knows it, "
                                               "change your Wi-Fi password.")

        h = health.load(self.store.dir)
        if h:
            for d in (h.get("smart") or {}).get("disks", []):
                if d["status"] in ("fail", "warn"):
                    sev = "crit" if d["status"] == "fail" else "warn"
                    found["smart:" + d["device"]] = (
                        sev, f"{'A disk is failing' if sev == 'crit' else 'A disk needs watching'}: {d['model']}",
                        "; ".join(d["reasons"]).capitalize() + (". Copy your files somewhere else now." if sev == "crit" else
                        ". It still works, but keep a copy of what’s on it."))
            u = h.get("updates") or {}
            if u.get("reboot_required"):
                found["reboot"] = ("info", "The server needs a restart", "Some updates only start working after one. Restart it "
                                   "under Settings when nobody is using it.")
            if u.get("supported") and not u.get("auto") and (u.get("security") or 0) > 0:
                found["security"] = ("warn", f"{u['security']} security update{' is' if u['security'] == 1 else 's are'} waiting",
                                     "Automatic updates are off. Install them under Settings.")
            if time.time() - h.get("collected_at", 0) > 3 * 3600:
                found["collector"] = ("info", "Health checks have stopped",
                                      "Disk health and update status haven’t been refreshed for 3 hours. "
                                      "Check:  systemctl status stratum-collect.timer")
        return found

    def check(self):
        now = int(time.time())
        found = self.conditions()
        with self.lock:
            self.file.reload()
            data = self.file.data
            active = data.setdefault("active", {})
            history = data.setdefault("history", [])
            changed = False
            for key, (sev, title, msg) in found.items():
                a = active.get(key)
                if not a:
                    active[key] = {"key": key, "severity": sev, "title": title, "message": msg,
                                   "since": now, "notified": 0}
                    a = active[key]
                    changed = True
                else:
                    a.update(severity=sev, title=title, message=msg)
                if a.get("dismissed") and data.get("wording") != WORDING and SEVERITY[sev] <= SEVERITY.get(a["dismissed"][0], 0):
                    a["dismissed"] = _dismissed_as(key, sev, msg)  # only our words changed
                    changed = True
                if a.get("dismissed") and a["dismissed"] != _dismissed_as(key, sev, msg):
                    a.pop("dismissed")  # it changed (got worse, new numbers): show it again
                    a["notified"] = 0
                    changed = True
                if a.get("dismissed"):
                    continue  # dismissed: no banner, no phone reminders, until it changes or clears
                if not a["notified"] or (now - a["notified"] > REMIND_AFTER and sev != "info"):
                    ok, _ = self.send(title, msg, sev, news=key.startswith("device:"))
                    if ok:
                        a["notified"] = now
                        changed = True
            for key in [k for k in active if k not in found]:
                a = active.pop(key)
                a["resolved"] = now
                history.insert(0, a)
                changed = True
                if a.get("notified") and not key.startswith("device:"):
                    self.send("Resolved: " + a["title"], "This problem has cleared.", a["severity"], resolved=True)
            del history[50:]
            if data.get("wording") != WORDING:
                data["wording"] = WORDING
                changed = True
            if changed:
                self.file.save()

    def dismiss(self, key, undo=False):
        """Hide an alert until it changes or clears (or until it is shown again)."""
        with self.lock:
            self.file.reload()
            a = self.file.data.get("active", {}).get(key)
            if not a:
                return False
            if undo:
                a.pop("dismissed", None)
            else:
                a["dismissed"] = _dismissed_as(key, a["severity"], a["message"])
            self.file.save()
            return True

    def drop(self, prefix):
        """Take alerts away at once, for example when you say that a new device is yours."""
        with self.lock:
            self.file.reload()
            act = self.file.data.get("active", {})
            gone = [k for k in act if k == prefix or (prefix.endswith(":") and k.startswith(prefix))]
            for k in gone:
                self.file.data.setdefault("history", []).insert(0, dict(act.pop(k), resolved=int(time.time())))
            if gone:
                self.file.save()

    def active(self):
        with self.lock:
            self.file.reload()
            items = list(self.file.data.get("active", {}).values())
            history = list(self.file.data.get("history", []))[:10]
        items.sort(key=lambda a: (-SEVERITY[a["severity"]], a["since"]))
        return items, history

    def run(self):
        time.sleep(20)  # let the stats sampler warm up
        while True:
            try:
                self.check()
            except Exception as e:
                print("alerts error:", e, flush=True)
            time.sleep(CHECK_EVERY)
