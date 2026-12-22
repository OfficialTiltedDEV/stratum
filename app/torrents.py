"""Downloads (BitTorrent) through Transmission, which `sudo stratum downloads` installs and runs as the
stratum user (so finished files belong to Stratum). Transmission's control port listens on 127.0.0.1
only, with a random password that only Stratum can read.

Smart rules, applied every 15 s:
  * pause during movie night
  * download only in the cheapest hours of the day (spot price), or 00-06 with a fixed price
  * pause everything when the disk it saves to has less than N GB free
  * stop sharing at a ratio (Transmission does this itself)
  * finished downloads in a media share are added to the library at once
Torrents that a rule paused are resumed by Stratum when the rule no longer applies; ones you
paused yourself stay paused.
"""
import base64
import json
import os
import shutil
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

RPC_FILE = "transmission-rpc.json"   # written by setup-downloads.sh: {"url", "user", "password"}
STATE_FILE = "downloads-state.json"  # ids Stratum paused, and why
DEFAULTS = {"night_pause": True, "cheap_hours": False, "cheap_count": 6, "ratio_on": True, "ratio": 2.0,
            "min_free_gb": 20, "down_kbs": 0, "up_kbs": 0}
FIELDS = ["id", "name", "totalSize", "percentDone", "status", "rateDownload", "rateUpload", "peersConnected",
          "eta", "uploadRatio", "downloadDir", "error", "errorString", "addedDate", "doneDate", "leftUntilDone",
          "uploadedEver", "downloadedEver", "isFinished", "metadataPercentComplete"]
STATUS = {0: "paused", 1: "waiting to check", 2: "checking", 3: "queued", 4: "downloading", 5: "queued to share",
          6: "sharing"}


class RpcError(Exception):
    pass


class Torrents:
    def __init__(self, store, library=None, now=None, energy=None):
        self.store, self.library, self.now, self.energy = store, library, now, energy
        self.session_id = ""
        self.lock = threading.Lock()
        self.last_error = None
        self.done_seen = set()
        self.state_path = os.path.join(store.dir, STATE_FILE)
        try:
            with open(self.state_path) as f:
                self.paused_by = {int(k): v for k, v in json.load(f).items()}
        except (OSError, ValueError):
            self.paused_by = {}  # torrent id -> reason Stratum paused it

    # -------------------------------------------------------------- settings
    def settings(self):
        s = dict(DEFAULTS)
        s.update(self.store.config.data.get("downloads") or {})
        return s

    def save_settings(self, b):
        s = self.settings()
        try:
            s.update(night_pause=bool(b.get("night_pause", s["night_pause"])),
                     cheap_hours=bool(b.get("cheap_hours", s["cheap_hours"])),
                     cheap_count=min(max(int(b.get("cheap_count", s["cheap_count"])), 1), 23),
                     ratio_on=bool(b.get("ratio_on", s["ratio_on"])),
                     ratio=min(max(float(b.get("ratio", s["ratio"])), 0.1), 50),
                     min_free_gb=min(max(int(b.get("min_free_gb", s["min_free_gb"])), 0), 10000),
                     down_kbs=min(max(int(b.get("down_kbs", s["down_kbs"])), 0), 10_000_000),
                     up_kbs=min(max(int(b.get("up_kbs", s["up_kbs"])), 0), 10_000_000))
        except (TypeError, ValueError):
            raise ValueError("Settings must be numbers")
        with self.store.lock:
            self.store.config.data["downloads"] = s
            self.store.config.save()
        self._apply_session(s)
        return s

    def _apply_session(self, s):
        self.rpc("session-set", {"seedRatioLimited": s["ratio_on"], "seedRatioLimit": s["ratio"],
                                 "speed-limit-down-enabled": s["down_kbs"] > 0, "speed-limit-down": s["down_kbs"],
                                 "speed-limit-up-enabled": s["up_kbs"] > 0, "speed-limit-up": s["up_kbs"]})

    # -------------------------------------------------------------- RPC
    def _creds(self):
        try:
            with open(os.path.join(self.store.dir, RPC_FILE)) as f:
                return json.load(f)
        except (OSError, ValueError):
            return None

    def installed(self):
        return self._creds() is not None

    def rpc(self, method, arguments=None):
        c = self._creds()
        if not c:
            raise RpcError("Downloads aren't set up yet: run  sudo stratum downloads  on the server")
        body = json.dumps({"method": method, "arguments": arguments or {}}).encode()
        auth = base64.b64encode(f"{c['user']}:{c['password']}".encode()).decode()
        for _ in range(2):
            req = urllib.request.Request(c.get("url", "http://127.0.0.1:9091/transmission/rpc"), data=body, headers={
                "Content-Type": "application/json", "Authorization": "Basic " + auth,
                "X-Transmission-Session-Id": self.session_id})
            try:
                with urllib.request.urlopen(req, timeout=10) as r:
                    data = json.loads(r.read())
                break
            except urllib.error.HTTPError as e:
                if e.code == 409:  # Transmission hands out a session id on the first call
                    self.session_id = e.headers.get("X-Transmission-Session-Id", "")
                    continue
                raise RpcError(f"Transmission answered {e.code}")
            except (urllib.error.URLError, OSError) as e:
                raise RpcError("Transmission isn't running (sudo systemctl status transmission-daemon): "
                               + str(getattr(e, "reason", e)))
        else:
            raise RpcError("Transmission didn't accept the session")
        if data.get("result") != "success":
            raise RpcError(str(data.get("result")))
        return data.get("arguments", {})

    # -------------------------------------------------------------- queries
    def overview(self):
        t = self.rpc("torrent-get", {"fields": FIELDS})["torrents"]
        stats = self.rpc("session-stats")
        out = []
        for x in sorted(t, key=lambda x: -x["addedDate"]):
            st = STATUS.get(x["status"], "?")
            reason = self.paused_by.get(x["id"])
            if x["status"] == 0 and x["percentDone"] >= 1:
                st = "done"
            name = x["name"]
            if x["metadataPercentComplete"] < 1:  # still the magnet's "dn=Big+Buck+Bunny"
                name = urllib.parse.unquote_plus(name)
            out.append({"id": x["id"], "name": name, "size": x["totalSize"], "done": x["percentDone"],
                        "status": st, "paused_by": reason, "down": x["rateDownload"], "up": x["rateUpload"],
                        "peers": x["peersConnected"], "eta": x["eta"], "ratio": x["uploadRatio"],
                        "dir": x["downloadDir"], "error": x["errorString"] if x["error"] else "",
                        "metadata": x["metadataPercentComplete"]})
        return {"torrents": out, "down": stats.get("downloadSpeed", 0), "up": stats.get("uploadSpeed", 0),
                "total_down": (stats.get("cumulative-stats") or {}).get("downloadedBytes", 0),
                "total_up": (stats.get("cumulative-stats") or {}).get("uploadedBytes", 0)}

    # -------------------------------------------------------------- actions
    def add(self, folder, link=None, torrent_b64=None):
        args = {"download-dir": folder, "paused": False}
        if link:
            link = link.strip()
            if not (link.startswith("magnet:?") or link.startswith("https://") or link.startswith("http://")):
                raise ValueError("Paste a magnet link (magnet:?…) or a web address of a .torrent file")
            args["filename"] = link
        elif torrent_b64:
            raw = base64.b64decode(torrent_b64, validate=True)
            if len(raw) > 4 * 1024 * 1024 or not raw.startswith(b"d"):
                raise ValueError("That isn't a .torrent file")
            args["metainfo"] = base64.b64encode(raw).decode()
        else:
            raise ValueError("Paste a magnet link or choose a .torrent file")
        r = self.rpc("torrent-add", args)
        t = r.get("torrent-added") or r.get("torrent-duplicate") or {}
        return {"name": t.get("name"), "duplicate": "torrent-duplicate" in r}

    def act(self, ids, op):
        ids = [int(i) for i in ids]
        if op == "start":
            self.rpc("torrent-start", {"ids": ids})
            for i in ids:
                self.paused_by.pop(i, None)
        elif op == "stop":
            self.rpc("torrent-stop", {"ids": ids})
            for i in ids:
                self.paused_by.pop(i, None)  # paused by you: rules won't resume it
        elif op in ("remove", "delete"):
            self.rpc("torrent-remove", {"ids": ids, "delete-local-data": op == "delete"})
            for i in ids:
                self.paused_by.pop(i, None)
        else:
            raise ValueError("unknown action")
        self._save_state()

    def _save_state(self):
        tmp = self.state_path + ".tmp"
        with open(tmp, "w") as f:
            json.dump(self.paused_by, f)
        os.replace(tmp, self.state_path)

    # -------------------------------------------------------------- rules
    def cheap_window(self, s=None):
        """Hours of today in which downloading is allowed by the cheap-power rule (set of hours)."""
        s = s or self.settings()
        n = s["cheap_count"]
        prices = None
        try:
            prices = self.energy.summary().get("prices_today") if self.energy else None
        except Exception:
            prices = None
        if prices and all(p is not None for p in prices) and len(set(prices)) > 1:
            best = min(range(0, 24 - n + 1), key=lambda h: sum(prices[h:h + n]))
            return set(range(best, best + n)), True
        return set(range(0, min(n, 24))), False  # fixed price: the night

    def blocked_reason(self, t, s):
        if s["night_pause"] and self.now and self.now.is_movie_night():
            return "movie night"
        if t["leftUntilDone"] <= 0:
            return None  # finished: only movie night pauses sharing
        if s["cheap_hours"] and time.localtime().tm_hour not in self.cheap_window(s)[0]:
            return "waiting for cheap power"
        try:
            if shutil.disk_usage(t["downloadDir"]).free < s["min_free_gb"] * 1024 ** 3:
                return "disk nearly full"
        except OSError:
            pass
        return None

    def tick(self):
        s = self.settings()
        ts = self.rpc("torrent-get", {"fields": ["id", "status", "leftUntilDone", "downloadDir", "percentDone"]})["torrents"]
        ids = {t["id"] for t in ts}
        for i in list(self.paused_by):
            if i not in ids:
                self.paused_by.pop(i)
        stop, start = [], []
        for t in ts:
            why = self.blocked_reason(t, s)
            if why and t["status"] != 0:
                stop.append(t["id"])
                self.paused_by[t["id"]] = why
            elif not why and t["status"] == 0 and t["id"] in self.paused_by:
                start.append(t["id"])
                self.paused_by.pop(t["id"])
            elif why and t["id"] in self.paused_by:
                self.paused_by[t["id"]] = why
            # just finished: add it to the media library at once
            if t["percentDone"] >= 1 and t["id"] not in self.done_seen:
                if self.done_seen and self.library:  # not on the first pass after start-up
                    self.library.rescan()
                self.done_seen.add(t["id"])
        if not self.done_seen:
            self.done_seen.add(-1)
        if stop:
            self.rpc("torrent-stop", {"ids": stop})
        if start:
            self.rpc("torrent-start", {"ids": start})
        if stop or start:
            self._save_state()

    def run(self):
        applied = False
        while True:
            if self.installed():
                try:
                    if not applied:
                        self._apply_session(self.settings())
                        applied = True
                    self.tick()
                    self.last_error = None
                except Exception as e:
                    self.last_error = str(e)
                    applied = False
            time.sleep(15)
