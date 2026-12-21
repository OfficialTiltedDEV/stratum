"""What is playing right now (players report in every few seconds), and movie night mode."""

import re
import threading
import time

STALE_AFTER = 40  # seconds without a report = stopped


def device_name(agent):
    a = agent or ""
    if "iPad" in a or ("Macintosh" in a and "Mobile" in a):
        dev = "iPad"
    elif "iPhone" in a:
        dev = "iPhone"
    elif "Android" in a:
        dev = "Android phone" if "Mobile" in a else "Android tablet"
    elif re.search(r"SmartTV|SMART-TV|Tizen|Web0S|webOS|BRAVIA|AFT\w|CrKey", a):
        dev = "TV"
    elif "Windows" in a:
        dev = "Windows PC"
    elif "Macintosh" in a:
        dev = "Mac"
    elif "CrOS" in a:
        dev = "Chromebook"
    elif "Linux" in a:
        dev = "Linux PC"
    else:
        dev = "Browser"
    for name, pat in (("Edge", "Edg/"), ("Samsung Internet", "SamsungBrowser"), ("Firefox", "Firefox/"),
                      ("Chrome", "Chrome/"), ("Safari", "Safari/")):
        if pat in a:
            return f"{dev} · {name}"
    return dev


class NowPlaying:
    def __init__(self):
        self.lock = threading.Lock()
        self.sessions = {}
        self.night = {"on": False, "until": 0, "by": "", "since": 0}
        self.external_source = lambda: []  # playback seen through the network drive / TV media server

    def heartbeat(self, user, client, item):
        item.update(user=user, t=time.time())
        with self.lock:
            prev = self.sessions.get((user, client))
            item["started"] = prev["started"] if prev and prev["path"] == item["path"] else time.time()
            self.sessions[(user, client)] = item

    def stopped(self, user, client):
        with self.lock:
            self.sessions.pop((user, client), None)

    def current(self):
        now = time.time()
        with self.lock:
            for k in [k for k, v in self.sessions.items() if now - v["t"] > STALE_AFTER]:
                del self.sessions[k]
            items = [dict(v) for v in self.sessions.values()]
        try:
            items += self.external_source()
        except Exception as e:
            print("now playing (external) error:", e, flush=True)
        items.sort(key=lambda v: (v.get("paused", False), -v["started"]))
        return items

    # ------------------------------------------------------- movie night
    def movie_night(self):
        with self.lock:
            if self.night["on"] and time.time() > self.night["until"]:
                self.night.update(on=False, until=0)
            return dict(self.night)

    def is_movie_night(self):
        return self.movie_night()["on"]

    def set_movie_night(self, on, hours=4, by=""):
        hours = min(max(float(hours or 4), 0.5), 12)
        with self.lock:
            if on:
                self.night = {"on": True, "until": time.time() + hours * 3600, "by": by, "since": time.time()}
            else:
                self.night = {"on": False, "until": 0, "by": by, "since": 0}
        return self.movie_night()
