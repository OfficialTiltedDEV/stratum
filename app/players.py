"""Stratum TV: a Raspberry Pi on a TV (see pi/ in the repository).

When idle the TV shows Stratum's overview (the /panel page). "Play on TV" in Stratum queues a command
for that Pi; its agent picks it up at once (it keeps one request waiting on the server) and plays the
film full-screen with mpv, from a one-time address on this server: a long random token, valid for a few
hours and only for that one file. mpv plays the original file (MKV, HEVC, 4K, surround), so nothing is
converted. The agent reports position and state every few seconds; Stratum saves it as the user's
progress and shows it in Now playing.

A TV is added by an admin (Settings -> TVs and tablets -> Add a TV), which shows a one-time setup code
that the Pi's installer exchanges for its own token. The same token lets its screen show the overview.
"""
import hashlib
import hmac
import os
import secrets
import threading
import time

CAST_TTL = 12 * 3600
SETUP_TTL = 15 * 60


def _hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


class PlayerError(Exception):
    pass


class Players:
    def __init__(self, store):
        self.store = store
        self.lock = threading.Lock()
        self.changed = threading.Condition(self.lock)
        self.setup_codes = {}  # code -> {"name", "expires"}
        self.queues = {}       # tv id -> [command, ...]
        self.casts = {}        # token -> {"share", "path", "abs", "name", "user", "expires", "tv"}
        self.status = {}       # tv id -> what its agent reported, plus "t"
        self.last_saved = {}
        self.keys = {}         # tv id -> [(n, key), ...] remote presses for the TV page
        self.key_n = 0

    # -------------------------------------------------------------- TVs and setup
    def _tvs(self):
        return self.store.config.data.setdefault("tvs", [])

    def public(self):
        now = time.time()
        out = []
        for t in self._tvs():
            st = dict(self.status.get(t["id"]) or {})
            st["online"] = now - st.get("t", 0) < 40
            sound, loud = self.sound(t["id"])
            out.append({"id": t["id"], "name": t["name"], "created": t["created"], "status": st, "sound": sound, "loud": loud})
        return out

    def new_setup_code(self, name, user=""):
        name = (name or "").strip()[:40] or "TV"
        with self.lock:
            now = time.time()
            self.setup_codes = {c: v for c, v in self.setup_codes.items() if v["expires"] > now}
            code = f"{secrets.randbelow(10 ** 6):06d}"
            self.setup_codes[code] = {"name": name, "user": user, "expires": now + SETUP_TTL}
        return code

    def register(self, code, ip=""):
        """The Pi's installer trades the setup code for a token (used by its agent and its screen)."""
        code = str(code or "").replace(" ", "").replace("-", "")
        with self.lock:
            now = time.time()
            self.failures = [t for t in getattr(self, "failures", []) if now - t < SETUP_TTL]
            if len(self.failures) >= 10:  # no guessing six-digit codes
                raise PlayerError("Too many wrong codes. Wait 15 minutes, then make a new code.")
            v = self.setup_codes.pop(code, None)
            if not v:
                self.failures.append(now)
        if not v or v["expires"] < time.time():
            raise PlayerError("That setup code is wrong or has expired. Make a new one in Stratum, under Settings, TVs and tablets.")
        token = secrets.token_urlsafe(32)
        tv_id = secrets.token_hex(4)
        with self.store.lock:
            self._tvs().append({"id": tv_id, "name": v["name"], "hash": _hash(token), "created": int(time.time()),
                                "user": v.get("user", "")})
            # its screen shows the overview: let the same token in as a display panel
            self.store.config.data.setdefault("panels", []).append(
                {"id": "tv-" + tv_id, "name": v["name"] + " (TV screen)", "hash": self.store._key(token),
                 "created": int(time.time()), "ip": ip, "tv": tv_id})
            self.store.config.save()
        return {"token": token, "id": tv_id, "name": v["name"]}

    def check(self, token):
        if not token:
            return None
        h = _hash(token)
        return next((t["id"] for t in self._tvs() if hmac.compare_digest(h, t["hash"])), None)

    def remove(self, tv_id):
        with self.store.lock:
            d = self.store.config.data
            before = len(d.get("tvs", []))
            d["tvs"] = [t for t in d.get("tvs", []) if t["id"] != tv_id]
            d["panels"] = [p for p in d.get("panels", []) if p.get("tv") != tv_id]
            if len(d["tvs"]) == before:
                raise PlayerError("That TV isn’t set up any more.")
            self.store.config.save()
        self.status.pop(tv_id, None)

    def user(self, tv_id):
        """The account a TV watches as (whose library and progress it uses): the admin who added it."""
        return next((t.get("user") for t in self._tvs() if t["id"] == tv_id), None)

    def name(self, tv_id):
        return next((t["name"] for t in self._tvs() if t["id"] == tv_id), None)

    def sound(self, tv_id):
        """Click sounds for the remote: which style ("look": the one that goes with the look) and how loud."""
        t = next((t for t in self._tvs() if t["id"] == tv_id), {})
        return t.get("sound") or "look", t.get("loud") or "normal"

    def set_sound(self, tv_id, sound, loud):
        with self.store.lock:
            t = next((t for t in self._tvs() if t["id"] == tv_id), None)
            if not t:
                raise PlayerError("That TV isn’t set up any more.")
            t["sound"], t["loud"] = sound, loud
            self.store.config.save()

    # -------------------------------------------------------------- commands
    def send(self, tv_id, cmd):
        if not self.name(tv_id):
            raise PlayerError("That TV isn’t set up any more. Add it again in Settings, under TVs and tablets.")
        if time.time() - (self.status.get(tv_id) or {}).get("t", 0) > 40:
            raise PlayerError("That TV isn’t connected right now. Is its Raspberry Pi switched on?")
        with self.changed:
            q = self.queues.setdefault(tv_id, [])
            q.append(dict(cmd, n=secrets.token_hex(4)))
            del q[:-20]
            self.changed.notify_all()

    def next_command(self, tv_id, wait=25):
        """Held until there is a command for this TV (at most `wait` seconds)."""
        deadline = time.time() + wait
        with self.changed:
            while not self.queues.get(tv_id) and time.time() < deadline:
                self.changed.wait(deadline - time.time())
            q = self.queues.get(tv_id) or []
            return q.pop(0) if q else None

    def push_key(self, tv_id, key):
        with self.changed:
            self.key_n += 1
            q = self.keys.setdefault(tv_id, [])
            q.append((self.key_n, key))
            del q[:-50]
            self.changed.notify_all()

    def keys_since(self, tv_id, after, wait=25):
        """Remote presses newer than `after`; held until there is one. after < 0: only the current number."""
        deadline = time.time() + wait
        with self.changed:
            if after < 0 or after > self.key_n:  # first call, or the server restarted
                return [], self.key_n
            while True:
                new = [{"n": n, "key": k} for n, k in self.keys.get(tv_id, []) if n > after]
                left = deadline - time.time()
                if new or left <= 0:
                    return new, new[-1]["n"] if new else after
                self.changed.wait(left)

    def new_cast(self, user, share, rel, abs_path, name, tv_id):
        token = secrets.token_urlsafe(24)
        with self.lock:
            now = time.time()
            for t in [t for t, c in self.casts.items() if c["expires"] < now]:
                del self.casts[t]
            self.casts[token] = {"share": share, "path": rel, "abs": abs_path, "name": name, "user": user,
                                 "expires": now + CAST_TTL, "tv": tv_id}
        return token

    def cast(self, token):
        with self.lock:
            c = self.casts.get(token or "")
        return c if c and c["expires"] > time.time() else None

    # -------------------------------------------------------------- reports from the Pi
    def report(self, tv_id, st):
        prev = self.status.get(tv_id) or {}
        clean = {"playing": bool(st.get("playing")), "paused": bool(st.get("paused")),
                 "title": str(st.get("title") or "")[:200], "pos": float(st.get("pos") or 0),
                 "dur": float(st.get("dur") or 0), "volume": st.get("volume"), "cast": st.get("cast"),
                 "version": str(st.get("version") or "")[:20], "t": time.time()}
        c = self.cast(clean["cast"]) if clean["cast"] else None
        clean["item"] = {"share": c["share"], "path": c["path"], "name": c["name"], "user": c["user"]} if c else None
        same = clean["item"] and prev.get("item") and prev["item"]["path"] == clean["item"]["path"]
        clean["started"] = prev.get("started") if same else time.time()
        self.status[tv_id] = clean
        if c and clean["playing"] and clean["dur"] and time.time() - self.last_saved.get(tv_id, 0) > 15:
            self.store.set_progress(c["user"], c["share"], c["path"], clean["pos"], clean["dur"], c["name"])
            self.last_saved[tv_id] = time.time()

    def now_items(self):
        """What the TVs are playing from Stratum, in Now playing's format."""
        out = []
        for t in self._tvs():
            st = self.status.get(t["id"]) or {}
            it = st.get("item")
            if not st.get("playing") or not it or time.time() - st.get("t", 0) > 30:
                continue
            out.append({"share": it["share"], "path": it["path"], "name": it["name"], "folder": os.path.dirname(it["path"]),
                        "kind": "video", "pos": st.get("pos", 0), "dur": st.get("dur", 0), "paused": st.get("paused", False),
                        "user": it["user"], "via": "stratum tv", "device": t["name"],
                        "started": st.get("started", time.time()), "external": True})
        return out
