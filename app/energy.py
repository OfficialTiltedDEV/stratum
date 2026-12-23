"""Electricity use and cost: measured CPU watts + an allowance for the rest of the PC, priced with
live hourly spot prices (Norway NO1-NO5, Sweden SE1-SE4) or a fixed price."""

import datetime as dt
import json
import os
import threading
import time
import urllib.request

from .store import JsonFile

PRICE_SOURCES = {
    **{f"NO{i}": ("https://www.hvakosterstrommen.no/api/v1/prices/{y}/{m:02d}-{d:02d}_{area}.json", "NOK")
       for i in range(1, 6)},
    **{f"SE{i}": ("https://www.elprisetjustnu.se/api/v1/prices/{y}/{m:02d}-{d:02d}_{area}.json", "SEK")
       for i in range(1, 5)},
}
DEFAULTS = {"area": "fixed", "fixed_price": 1.5, "currency": "NOK", "extra": 0.0, "vat": False,
            "other_watts": 15.0, "fallback_watts": 30.0}
SAMPLE_EVERY = 10  # seconds


def _today():
    return dt.datetime.now().astimezone()


class Energy:
    def __init__(self, store, sampler):
        self.store = store
        self.sampler = sampler
        self.lock = threading.Lock()
        self.data = JsonFile(os.path.join(store.dir, "energy.json"), lambda: {"hours": {}, "days": {}})
        self.prices = {}      # "YYYY-MM-DD" -> [(start, end, price_per_kwh)]
        self.price_error = ""
        self.last_fetch = 0
        self.watts = None

    # ------------------------------------------------------------ settings
    def settings(self):
        s = dict(DEFAULTS)
        s.update(self.store.config.data.get("energy") or {})
        if s["area"] in PRICE_SOURCES:
            s["currency"] = PRICE_SOURCES[s["area"]][1]
        return s

    def save_settings(self, b):
        s = self.settings()
        area = str(b.get("area", s["area"]))
        if area != "fixed" and area not in PRICE_SOURCES:
            raise ValueError("Unknown price area")
        try:
            new = {"area": area,
                   "fixed_price": max(0.0, float(b.get("fixed_price", s["fixed_price"]))),
                   "currency": (str(b.get("currency", s["currency"])) or "NOK")[:5].upper(),
                   "extra": max(0.0, float(b.get("extra", s["extra"]))),
                   "vat": bool(b.get("vat", s["vat"])),
                   "other_watts": min(max(0.0, float(b.get("other_watts", s["other_watts"]))), 2000),
                   "fallback_watts": min(max(1.0, float(b.get("fallback_watts", s["fallback_watts"]))), 2000)}
        except (TypeError, ValueError):
            raise ValueError("Prices and watts must be numbers")
        with self.store.lock:
            self.store.config.data["energy"] = new
            self.store.config.save()
        self.prices = {}
        self.last_fetch = 0

    # -------------------------------------------------------------- prices
    def _fetch_day(self, day, area):
        url_t, _ = PRICE_SOURCES[area]
        url = url_t.format(y=day.year, m=day.month, d=day.day, area=area)
        req = urllib.request.Request(url, headers={"User-Agent": "Stratum home server"})
        with urllib.request.urlopen(req, timeout=15) as r:
            rows = json.load(r)
        out = []
        for row in rows:
            key = next(k for k in row if k.endswith("_per_kWh") and not k.startswith("EUR"))
            out.append((dt.datetime.fromisoformat(row["time_start"]).timestamp(),
                        dt.datetime.fromisoformat(row["time_end"]).timestamp(), float(row[key])))
        return out

    def refresh_prices(self):
        s = self.settings()
        if s["area"] not in PRICE_SOURCES:
            self.price_error = ""
            return
        now = _today()
        days = [now.date()]
        if now.hour >= 13:  # tomorrow's prices are published around 13:00
            days.append(now.date() + dt.timedelta(days=1))
        for day in days:
            k = day.isoformat()
            if k in self.prices:
                continue
            try:
                self.prices[k] = self._fetch_day(day, s["area"])
                self.price_error = ""
            except Exception as e:
                self.price_error = f"Couldn’t get prices for {k}: {e}"
        for k in list(self.prices):
            if k < (now.date() - dt.timedelta(days=1)).isoformat():
                del self.prices[k]
        self.last_fetch = time.time()

    def spot_at(self, ts):
        for rows in self.prices.values():
            for start, end, p in rows:
                if start <= ts < end:
                    return p
        return None

    def price_at(self, ts):
        """Price per kWh including extras and VAT, or None if unknown."""
        s = self.settings()
        spot = s["fixed_price"] if s["area"] == "fixed" else self.spot_at(ts)
        if spot is None:
            return None
        return (spot + s["extra"]) * (1.25 if s["vat"] else 1.0)

    # ------------------------------------------------------------- metering
    def current_watts(self):
        s = self.settings()
        snap = self.sampler.snapshot() if self.sampler else {}
        cpu = snap.get("power_w")
        gpu = sum(g.get("power") or 0 for g in snap.get("gpus") or [])  # graphics card(s), not in the CPU figure
        if cpu is None:
            return s["fallback_watts"] + gpu, False
        return cpu + gpu + s["other_watts"], True

    def tick(self, seconds):
        watts, measured = self.current_watts()
        self.watts = (watts, measured)
        kwh = watts * seconds / 3.6e6
        now = _today()
        price = self.price_at(now.timestamp())
        hk, dk = now.strftime("%Y-%m-%dT%H"), now.strftime("%Y-%m-%d")
        with self.lock:
            d = self.data.data
            h = d["hours"].setdefault(hk, {"kwh": 0.0, "cost": 0.0, "price": price})
            h["kwh"] += kwh
            if price is not None:
                h["cost"] += kwh * price
                h["price"] = price
            day = d["days"].setdefault(dk, {"kwh": 0.0, "cost": 0.0})
            day["kwh"] += kwh
            day["cost"] += kwh * (price or 0)

    def save(self):
        with self.lock:
            d = self.data.data
            for k in sorted(d["hours"])[:-72]:
                del d["hours"][k]
            for k in sorted(d["days"])[:-400]:
                del d["days"][k]
            self.data.save()

    def run(self):
        last = time.monotonic()
        saved = time.time()
        while True:
            time.sleep(SAMPLE_EVERY)
            now = time.monotonic()
            try:
                if time.time() - self.last_fetch > 3600 or (not self.prices and time.time() - self.last_fetch > 300):
                    self.refresh_prices()
                self.tick(now - last)
                if time.time() - saved > 300:
                    self.save()
                    saved = time.time()
            except Exception as e:
                print("energy error:", e, flush=True)
            last = now

    # -------------------------------------------------------------- summary
    def cheapest_window(self, hours=3):
        """Cheapest run of whole hours from now on, over the prices we know."""
        now = time.time()
        slots = sorted((s, e, p) for rows in self.prices.values() for s, e, p in rows if e > now)
        if not slots:
            return None
        hourly = {}
        for s, e, p in slots:  # prices may come in 15-minute slots: average per hour
            h = int(s // 3600 * 3600)
            hourly.setdefault(h, []).append(p)
        hs = sorted(hourly)
        best = None
        for i in range(len(hs) - hours + 1):
            run = hs[i:i + hours]
            if run[-1] - run[0] != (hours - 1) * 3600:
                continue
            avg = sum(sum(hourly[h]) / len(hourly[h]) for h in run) / hours
            if best is None or avg < best[1]:
                best = (run[0], avg)
        if not best:
            return None
        return {"start": best[0], "end": best[0] + hours * 3600, "price": self.price_at(best[0])}

    def summary(self):
        s = self.settings()
        now = _today()
        watts, measured = self.watts or self.current_watts()
        with self.lock:
            d = self.data.data
            today = dict(d["days"].get(now.strftime("%Y-%m-%d"), {"kwh": 0.0, "cost": 0.0}))
            yest = dict(d["days"].get((now - dt.timedelta(days=1)).strftime("%Y-%m-%d"), {"kwh": 0.0, "cost": 0.0}))
            month_key = now.strftime("%Y-%m")
            month = [v for k, v in d["days"].items() if k.startswith(month_key)]
            hours_today = [{"h": int(k[-2:]), "kwh": v["kwh"], "cost": v["cost"]}
                           for k, v in sorted(d["hours"].items()) if k.startswith(now.strftime("%Y-%m-%d"))]
        month_cost = sum(v["cost"] for v in month)
        month_kwh = sum(v["kwh"] for v in month)
        elapsed_days = max(now.day - 1 + now.hour / 24, 0.25)
        days_in_month = ((now.replace(day=28) + dt.timedelta(days=4)).replace(day=1) - dt.timedelta(days=1)).day
        day0 = now.replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
        prices_today = []
        for h in range(24):
            p = self.price_at(day0 + h * 3600 + 1800)
            prices_today.append(None if p is None else round(p, 4))
        return {
            "watts": round(watts, 1), "measured": measured,
            "gpu_watts": round(sum(g.get("power") or 0 for g in (self.sampler.snapshot().get("gpus") or [])), 1) if self.sampler else 0, "area": s["area"], "currency": s["currency"],
            "price_now": self.price_at(time.time()), "price_error": self.price_error,
            "today": today, "yesterday": yest,
            "month": {"kwh": month_kwh, "cost": month_cost,
                      "estimate": month_cost / elapsed_days * days_in_month if month else None},
            "per_year_kwh": watts * 24 * 365 / 1000,
            "prices_today": prices_today, "hour_now": now.hour, "hours_today": hours_today,
            "cheapest": self.cheapest_window(3), "settings": s,
        }
