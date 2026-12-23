"""History: one measurement a minute of load, temperatures, fans, network, power and disk space.

Kept in <data>/history.db (SQLite) at three levels of detail, so two years stay small and fast:
every minute for 3 days, every 15 minutes for 35 days, every hour for about 2 years."""

import datetime as dt
import json
import os
import sqlite3
import threading
import time

from . import fans, stats

TIERS = ((60, 3 * 86400), (900, 35 * 86400), (3600, 800 * 86400))  # (seconds per row, how long it is kept)
RANGES = {"hour": 3600, "day": 86400, "week": 7 * 86400, "month": 30 * 86400, "year": 365 * 86400}
BUCKETS = (60, 120, 300, 600, 1800, 3600, 7200, 21600, 86400)
MAX_POINTS = 400
SAMPLE_EVERY = 10       # seconds
MIN_DISK = 2 * 10 ** 9  # boot partitions and the like are not interesting
PANELS = (  # prefix of the series, title, unit
    ("temp", "Temperatures", "°C"), ("load", "Load", "%"), ("power", "Power use", "W"), ("net", "Network", "B/s"),
    ("disk", "Disk space", "%"), ("dtemp", "Disk temperatures", "°C"), ("fan", "Fans", "rpm"))


def _unique(names):
    """Two equal names (e.g. two of the same graphics card) become "name 1" and "name 2"."""
    return [f"{n} {names[:i + 1].count(n)}" if names.count(n) > 1 else n for i, n in enumerate(names)]


class History:
    def __init__(self, store, sampler, energy=None):
        self.store = store
        self.sampler = sampler
        self.energy = energy
        self.path = os.path.join(store.dir, "history.db")
        self.lock = threading.Lock()
        self.ids = {}
        try:
            self._open()
        except sqlite3.DatabaseError as e:  # damaged file (e.g. a power cut): keep it aside and start again
            print(f"history: starting a new file, the old one can't be read ({e})", flush=True)
            for end in ("-wal", "-shm"):
                if os.path.exists(self.path + end):
                    os.remove(self.path + end)
            os.replace(self.path, self.path + ".damaged")
            self._open()

    def _open(self):
        self.db = sqlite3.connect(self.path, check_same_thread=False, timeout=10)
        os.chmod(self.path, 0o600)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("PRAGMA synchronous=NORMAL")
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS series (id INTEGER PRIMARY KEY, key TEXT UNIQUE NOT NULL, label TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS samples (res INTEGER, t INTEGER, series INTEGER, avg REAL, lo REAL, hi REAL, n INTEGER,
                PRIMARY KEY (res, t, series)) WITHOUT ROWID;""")
        self.ids = {k: (i, label) for i, k, label in self.db.execute("SELECT id, key, label FROM series")}

    # ------------------------------------------------------------ measuring
    def _disk_temps(self):
        try:
            with open(os.path.join(self.store.dir, "health.json")) as f:
                h = json.load(f)
        except (OSError, ValueError):
            return []
        if time.time() - (h.get("collected_at") or 0) > 45 * 60:
            return []  # measured every half hour: an old number is not today's temperature
        out = []
        for d in (h.get("smart") or {}).get("disks") or []:
            if isinstance(d.get("temp"), (int, float)):
                out.append((str(d.get("serial") or d.get("device")), str(d.get("model") or d.get("device")), d["temp"]))
        return out

    def measure(self, slow=False):
        """{key: (label, [values])}. `slow` adds what changes slowly (disks), once a minute."""
        snap = self.sampler.snapshot()
        last = max(1, round(SAMPLE_EVERY / self.sampler.interval))
        out = {}
        for key, label, src in (("load:cpu", "Processor", "cpu"), ("load:mem", "Memory", "mem"),
                                ("net:rx", "Download", "rx"), ("net:tx", "Upload", "tx")):
            if snap["history"][src]:
                out[key] = (label, snap["history"][src][-last:])
        gpus = snap["gpus"]
        cs = fans.chips()
        cpu = fans.cpu_temp(cs)
        if cpu is not None:
            out["temp:cpu"] = ("Processor", [cpu])
        for i, (g, name) in enumerate(zip(gpus, _unique([g["name"] for g in gpus]))):
            if g.get("temp") is not None:
                out[f"temp:gpu{i}"] = (name, [g["temp"]])
        for c in cs:
            for f in c["fans"]:
                if f.get("rpm") is not None:
                    out[f"fan:{f['id']}"] = (f["label"], [f["rpm"]])
        if self.energy:
            out["power:total"] = ("Whole server", [self.energy.current_watts()[0]])
        if slow:
            for d in stats.disks():
                if d["total"] >= MIN_DISK and not d["mount"].startswith("/boot"):
                    out[f"disk:{d['mount']}"] = (d["mount"], [100.0 * d["used"] / d["total"]])
            temps = self._disk_temps()
            for (serial, _, temp), name in zip(temps, _unique([t[1] for t in temps])):
                out[f"dtemp:{serial}"] = (name, [temp])
        return out

    def record(self, t, values):
        """Save one minute: values = {key: (label, [numbers])}."""
        with self.lock, self.db:
            for key, (label, nums) in values.items():
                known = self.ids.get(key)
                if not known:
                    cur = self.db.execute("INSERT INTO series (key, label) VALUES (?, ?)", (key, label))
                    known = self.ids[key] = (cur.lastrowid, label)
                elif known[1] != label:
                    self.db.execute("UPDATE series SET label = ? WHERE id = ?", (label, known[0]))
                    self.ids[key] = (known[0], label)
                avg = sum(nums) / len(nums)
                for res, _ in TIERS:
                    self.db.execute(
                        "INSERT INTO samples VALUES (?,?,?,?,?,?,1) ON CONFLICT (res, t, series) DO UPDATE SET"
                        " avg = (avg * n + excluded.avg) / (n + 1), lo = MIN(lo, excluded.lo), hi = MAX(hi, excluded.hi), n = n + 1",
                        (res, int(t) // res * res, known[0], avg, min(nums), max(nums)))

    def prune(self, now=None):
        now = now or time.time()
        with self.lock, self.db:
            for res, keep in TIERS:
                self.db.execute("DELETE FROM samples WHERE res = ? AND t < ?", (res, int(now - keep)))
            self.db.execute("DELETE FROM series WHERE id NOT IN (SELECT DISTINCT series FROM samples)")
            self.ids = {k: (i, label) for i, k, label in self.db.execute("SELECT id, key, label FROM series")}

    def run(self):
        minute, held, pruned = int(time.time() // 60), {}, 0
        while True:
            time.sleep(SAMPLE_EVERY)
            try:
                now = time.time()
                for key, (label, nums) in self.measure().items():
                    held.setdefault(key, (label, []))[1].extend(nums)
                if int(now // 60) != minute:
                    for key, v in self.measure(slow=True).items():
                        held.setdefault(key, v)
                    done, held = held, {}
                    t, minute = minute * 60, int(now // 60)
                    self.record(t, done)
                    if now - pruned > 6 * 3600:
                        self.prune()
                        pruned = now
            except Exception as e:
                held = {}
                print("history error:", e, flush=True)

    # -------------------------------------------------------------- reading
    def _since(self):
        """When recording started (the hourly rows only know the hour, the first days know the minute)."""
        first = {res: self.db.execute("SELECT t FROM samples WHERE res = ? ORDER BY t LIMIT 1", (res,)).fetchone()
                 for res in (60, 3600)}
        if not first[3600]:
            return None
        hour = first[3600][0]
        return first[60][0] if first[60] and first[60][0] - hour < 3600 else hour

    def query(self, name, shares=(), now=None):
        """Everything the History page needs for one period. `shares`: those this user may see."""
        now = int(now or time.time())
        span = RANGES[name]
        with self.lock:
            since = self._since()
            start = max(now - span, since or now)
            bucket = next((b for b in BUCKETS if (now - start) / b <= MAX_POINTS), BUCKETS[-1])
            res = 60 if bucket < 900 else 900 if bucket < 3600 else 3600
            off = int(dt.datetime.fromtimestamp(now).astimezone().utcoffset().total_seconds()) if bucket > 3600 else 0
            if since and start > since:  # begin with a whole hour or day: half of one would look like a jump
                start = max(since, (start + off) // bucket * bucket - off)
            latest = {i: v for i, v in self.db.execute(
                "SELECT series, avg FROM samples WHERE res = 60 AND t >= ? ORDER BY t", (now - 300,))}
            rows = self.db.execute(
                "SELECT series, (t + ?) / ? * ? - ? AS b, SUM(avg * n) / SUM(n), MIN(lo), MAX(hi) FROM samples"
                " WHERE res = ? AND t >= ? AND t <= ? GROUP BY series, b ORDER BY series, b",
                (off, bucket, bucket, off, res, start // res * res, now)).fetchall()
            known = sorted((i, k, label) for k, (i, label) in self.ids.items())
        points = {}
        for sid, t, avg, lo, hi in rows:
            points.setdefault(sid, []).append([t, round(avg, 2), round(lo, 2), round(hi, 2)])
        live = {d["mount"]: d for d in stats.disks()}
        names = self._disk_names(shares, live)
        panels = []
        for prefix, title, unit in PANELS:
            mine = [(i, k, label) for i, k, label in known if k.startswith(prefix + ":")]
            shown = [m for m in mine if m[0] in points]
            if prefix == "fan":  # a fan header with nothing on it always says 0
                shown = [m for m in shown if any(q[3] > 0 for q in points[m[0]])]
            # A colour belongs to a sensor or disk, also when another one is missing from this period.
            order = [m[0] for m in (mine if len(mine) <= 8 else shown)]
            series = []
            for i, k, label in shown[:8]:
                s = {"name": label, "slot": order.index(i) + 1, "points": points[i], "now": latest.get(i)}
                if prefix == "disk":
                    mount = k.partition(":")[2]
                    s["name"] = names.get(mount, "System disk" if mount == "/" else mount)
                    s["total"] = live[mount]["total"] if mount in live else None
                series.append(s)
            if series:
                panels.append({"id": prefix, "title": title, "unit": unit, "series": series, "more": len(shown) - len(series)})
        measured = self.energy.current_watts()[1] if self.energy else True
        return {"range": name, "from": start, "to": now, "bucket": bucket, "since": since, "panels": panels,
                "power_measured": measured, "energy": self._energy(name)}

    @staticmethod
    def _disk_names(shares, live):
        """Name a disk after the shares on it: {mount: "Media, Files"}."""
        out = {}
        for s in shares:
            path = os.path.realpath(s["path"])
            on = [m for m in live if path == m or path.startswith(m.rstrip("/") + "/")]
            if on:
                out.setdefault(max(on, key=len), []).append(s["name"])
        return {m: ", ".join(n) + (" (system disk)" if m == "/" else "") for m, n in out.items()}

    def _energy(self, name):
        """kWh and cost per hour, day or month, from the electricity meter's own file."""
        if not self.energy or name == "hour":
            return None
        now = dt.datetime.now()
        with self.energy.lock:
            days, hours = dict(self.energy.data.data["days"]), dict(self.energy.data.data["hours"])
        if name == "day":
            keys, src, per = [(now - dt.timedelta(hours=h)).strftime("%Y-%m-%dT%H") for h in range(23, -1, -1)], hours, "hour"
        elif name in ("week", "month"):
            n = 7 if name == "week" else 30
            keys, src, per = [(now - dt.timedelta(days=d)).strftime("%Y-%m-%d") for d in range(n - 1, -1, -1)], days, "day"
        else:
            keys, per, src = [], "month", {}
            y, m = now.year, now.month
            for _ in range(12):
                keys.insert(0, f"{y}-{m:02d}")
                y, m = (y - 1, 12) if m == 1 else (y, m - 1)
            for k, v in days.items():
                x = src.setdefault(k[:7], {"kwh": 0.0, "cost": 0.0})
                x["kwh"] += v["kwh"]
                x["cost"] += v["cost"]
        bars = [{"k": k, "kwh": round(src[k]["kwh"], 4) if k in src else None,
                 "cost": round(src[k]["cost"], 4) if k in src else None} for k in keys]
        return {"per": per, "currency": self.energy.settings()["currency"], "bars": bars}
