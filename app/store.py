"""Persistent settings: shares, users (hashed passwords), login sessions, playback progress.

Everything lives as small JSON files in the data directory. Files are re-read when they
change on disk, so the command-line tools (adduser, passwd...) work while the server runs.
"""

import hashlib
import hmac
import json
import os
import re
import secrets
import threading
import time

PBKDF2_ITERATIONS = 310_000
SESSION_DAYS = 30
MAX_SESSIONS = 200
USERNAME_RE = re.compile(r"^[A-Za-z0-9_.-]{1,32}$")
SERVICE_RE = re.compile(r"^[A-Za-z0-9_.@:-]{1,100}$")
MIN_PASSWORD = 8


class StoreError(ValueError):
    pass


def hash_password(password, salt=None, iterations=PBKDF2_ITERATIONS):
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), iterations)
    return {"salt": salt, "iterations": iterations, "hash": digest.hex()}


def check_password(password, record):
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(record["salt"]),
                                 record["iterations"]).hex()
    return hmac.compare_digest(digest, record["hash"])


_DUMMY = hash_password("not-a-real-password")


def valid_share_name(name):
    return (isinstance(name, str) and 0 < len(name) <= 64 and name not in (".", "..")
            and not any(c in name for c in "/\\\0"))


class JsonFile:
    def __init__(self, path, default):
        self.path = path
        self.default = default
        self.mtime = None
        self.data = None
        self.reload()

    def reload(self):
        try:
            mtime = os.stat(self.path).st_mtime_ns
        except FileNotFoundError:
            if self.data is None:
                self.data = self.default() if callable(self.default) else self.default
            return
        if mtime != self.mtime:
            with open(self.path) as f:
                self.data = json.load(f)
            self.mtime = mtime

    def save(self):
        tmp = f"{self.path}.{secrets.token_hex(4)}.tmp"
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump(self.data, f, indent=2)
        os.replace(tmp, self.path)
        self.mtime = os.stat(self.path).st_mtime_ns


class Store:
    def __init__(self, data_dir):
        self.dir = os.path.abspath(data_dir)
        os.makedirs(self.dir, mode=0o700, exist_ok=True)
        self.cache_dir = os.path.join(self.dir, "cache")
        os.makedirs(self.cache_dir, exist_ok=True)
        self.lock = threading.RLock()
        self.config = JsonFile(os.path.join(self.dir, "config.json"), self._default_config)
        self.users = JsonFile(os.path.join(self.dir, "users.json"), dict)
        self.progress = JsonFile(os.path.join(self.dir, "progress.json"), dict)
        self.sessions = {}      # sha256(token) -> {"user", "pw", "expires", ...}
        self.sessions_file = None   # set by keep_sessions()
        self.sessions_saved = 0
        self.failures = {}      # ip -> [timestamps]
        self.pairings = {}      # secret -> pending display-panel pairing
        if not os.path.exists(self.config.path):
            self.config.save()

    def _default_config(self):
        root = os.environ.get("STRATUM_SHARES_ROOT") or os.path.join(self.dir, "shares")
        shares = []
        for name, media in (("Files", False), ("Media", True)):
            path = os.path.join(root, name)
            os.makedirs(path, exist_ok=True)
            shares.append({"name": name, "path": path, "readonly": False, "media": media,
                           "allow": []})
        return {"shares": shares, "services": []}

    def refresh(self):
        with self.lock:
            for f in (self.config, self.users, self.progress):
                try:
                    f.reload()
                except (OSError, ValueError) as e:
                    print(f"could not reload {f.path}: {e}", flush=True)

    # ------------------------------------------------------------------ users

    def has_users(self):
        return bool(self.users.data)

    def get_user(self, name):
        u = self.users.data.get(name)
        if not u:
            return None
        return {"name": name, "admin": bool(u.get("admin")), "readonly": bool(u.get("readonly"))}

    def list_users(self):
        return [self.get_user(n) for n in sorted(self.users.data)]

    def add_user(self, name, password, admin=False, readonly=False):
        with self.lock:
            if not USERNAME_RE.match(name or ""):
                raise StoreError("Use letters, numbers, dots or dashes in the name. No spaces, and at most 32 characters.")
            if name in self.users.data:
                raise StoreError("Someone already has that name. Choose another one.")
            self._check_password_rules(password)
            self.users.data[name] = {"password": hash_password(password), "admin": bool(admin),
                                     "readonly": bool(readonly)}
            self.users.save()

    def update_user(self, name, admin=None, readonly=None, password=None):
        with self.lock:
            u = self.users.data.get(name)
            if not u:
                raise StoreError("That person isn’t here any more. Reload the page.")
            if admin is False and u.get("admin") and self._admin_count() <= 1:
                raise StoreError("Someone has to be admin. Make another person admin first.")
            if password is not None:
                self._check_password_rules(password)
            if admin is not None:
                u["admin"] = bool(admin)
            if readonly is not None:
                u["readonly"] = bool(readonly)
            if password is not None:
                u["password"] = hash_password(password)
                self.drop_sessions(name)
            self.users.save()

    def delete_user(self, name):
        with self.lock:
            u = self.users.data.get(name)
            if not u:
                raise StoreError("That person isn’t here any more. Reload the page.")
            if u.get("admin") and self._admin_count() <= 1:
                raise StoreError("This is the only admin. Make another person admin first.")
            del self.users.data[name]
            self.users.save()
            self.drop_sessions(name)
            self.progress.data.pop(name, None)
            self.progress.save()

    def _admin_count(self):
        return sum(1 for u in self.users.data.values() if u.get("admin"))

    @staticmethod
    def _check_password_rules(password):
        if not isinstance(password, str) or len(password) < MIN_PASSWORD:
            raise StoreError(f"Use at least {MIN_PASSWORD} characters in the password.")

    def verify(self, name, password):
        u = self.users.data.get(name or "")
        if not u:
            check_password(password or "", _DUMMY)  # same timing for unknown users
            return False
        return check_password(password or "", u["password"])

    # --------------------------------------------------------------- sessions
    #
    # The server keeps them in sessions.json, so an update or a restart signs nobody out. The cookie itself is never
    # stored, only a hash of it. Each one also remembers which password it was made with: a new password ends it, even
    # when it was changed from the terminal.

    def keep_sessions(self):
        """Read the saved sign-ins, and save them from now on. Only the server does this, not the terminal commands."""
        path = os.path.join(self.dir, "sessions.json")
        with self.lock:
            try:
                f = JsonFile(path, dict)
                f.data = {k: s for k, s in f.data.items() if self._alive(s)}
            except (OSError, ValueError, TypeError, KeyError, AttributeError) as e:
                print(f"could not read the saved sign-ins, everybody has to sign in again: {e}", flush=True)
                f = JsonFile.__new__(JsonFile)
                f.path, f.default, f.mtime, f.data = path, dict, None, {}
            self.sessions, self.sessions_file, self.sessions_saved = f.data, f, time.time()

    def _save_sessions(self):
        if self.sessions_file:
            self.sessions_saved = time.time()
            try:
                self.sessions_file.save()
            except OSError as e:  # a full disk must not keep anybody out
                print(f"could not save the sign-ins: {e}", flush=True)

    def _password_mark(self, name):
        u = self.users.data.get(name)
        return hashlib.sha256(u["password"]["hash"].encode()).hexdigest()[:16] if u else None

    def _alive(self, s):
        return s["expires"] > time.time() and s["pw"] == self._password_mark(s["user"])

    @staticmethod
    def _key(token):
        return hashlib.sha256(token.encode()).hexdigest()

    def create_session(self, name, ip="", device=""):
        token = secrets.token_urlsafe(32)
        now = int(time.time())
        with self.lock:
            for k in [k for k, s in self.sessions.items() if not self._alive(s)]:
                del self.sessions[k]
            for k in sorted(self.sessions, key=lambda k: self.sessions[k]["seen"])[:-(MAX_SESSIONS - 1)]:
                del self.sessions[k]
            self.sessions[self._key(token)] = {"user": name, "pw": self._password_mark(name), "ip": ip, "device": device,
                                               "created": now, "seen": now, "expires": now + SESSION_DAYS * 86400}
            self._save_sessions()
        return token

    def session_user(self, token, ip=None):
        if not token:
            return None
        with self.lock:
            s = self.sessions.get(self._key(token))
            if not s:
                return None
            if not self._alive(s):
                del self.sessions[self._key(token)]
                self._save_sessions()
                return None
            if ip:
                s["ip"], s["seen"] = ip, int(time.time())
                if time.time() - self.sessions_saved > 600:
                    self._save_sessions()
            return self.get_user(s["user"])

    def list_sessions(self, current=None):
        me = self._key(current or "")
        with self.lock:
            return sorted(({"id": k[:16], "me": k == me, **{f: s.get(f) for f in ("user", "ip", "device", "created", "seen")}}
                           for k, s in self.sessions.items() if self._alive(s)), key=lambda s: (not s["me"], -s["seen"]))

    def end_sessions(self, ids=None, keep_token=None):
        """Sign out the given session ids, or every session except keep_token."""
        keep = self._key(keep_token or "")
        with self.lock:
            gone = [k for k in self.sessions if k != keep and (ids is None or k[:16] in ids)]
            for k in gone:
                del self.sessions[k]
            if gone:
                self._save_sessions()
        return len(gone)

    def end_session(self, token):
        with self.lock:
            if self.sessions.pop(self._key(token or ""), None):
                self._save_sessions()

    def drop_sessions(self, name, keep_token=None):
        keep = self._key(keep_token) if keep_token else None
        with self.lock:
            gone = [k for k, s in self.sessions.items() if s["user"] == name and k != keep]
            for k in gone:
                del self.sessions[k]
            if gone:
                self._save_sessions()

    def login_allowed(self, ip):
        now = time.time()
        with self.lock:
            recent = [t for t in self.failures.get(ip, []) if now - t < 300]
            self.failures[ip] = recent
            return len(recent) < 5

    def login_failed(self, ip):
        with self.lock:
            self.failures.setdefault(ip, []).append(time.time())

    # ----------------------------------------------------------------- shares

    def all_shares(self):
        return list(self.config.data.get("shares", []))

    def shares_for(self, user):
        return [s for s in self.all_shares()
                if user["admin"] or not s.get("allow") or user["name"] in s["allow"]]

    def get_share(self, user, name):
        for s in self.shares_for(user):
            if s["name"] == name:
                return s
        return None

    @staticmethod
    def can_write(user, share):
        return not user["readonly"] and not share.get("readonly")

    def services(self):
        return list(self.config.data.get("services", []))

    def set_config(self, shares, services):
        clean, names = [], set()
        had = {x["path"] for x in self.config.data.get("shares") or []}
        for s in shares:
            name = (s.get("name") or "").strip()
            path = (s.get("path") or "").strip()
            if not valid_share_name(name):
                raise StoreError(f"“{name}” can’t be used as a name. Leave out / and \\ and use at most 64 characters." if name
                                 else "Give the folder a name.")
            if name.lower() in names:
                raise StoreError(f"Two folders are called “{name}”. Give one of them another name.")
            names.add(name.lower())
            if not os.path.isabs(path):
                raise StoreError(f"Type the whole folder for “{name}”, starting with /. For example /srv/films.")
            # A folder that was already shared may be on a disk that is unplugged right now: keep it.
            if not os.path.isdir(path) and os.path.normpath(path) not in had:
                raise StoreError(f"Stratum can’t find {path}. Check the spelling, and that Stratum is allowed to open it.")
            allow = [a for a in (s.get("allow") or []) if isinstance(a, str) and a]
            clean.append({"name": name, "path": os.path.normpath(path),
                          "readonly": bool(s.get("readonly")), "media": bool(s.get("media")),
                          "allow": allow})
        svc = [x.strip() for x in services if isinstance(x, str) and x.strip()]
        for x in svc:
            if not SERVICE_RE.match(x):
                raise StoreError(f"“{x}” isn’t a service. Type one name, like smbd or docker.")
        with self.lock:
            self.config.data["shares"] = clean
            self.config.data["services"] = svc
            self.config.save()

    # --------------------------------------------------------------- progress

    def set_progress(self, user, share, path, pos, dur, name):
        with self.lock:
            p = self.progress.data.setdefault(user, {})
            p[f"{share}\n{path}"] = {"share": share, "path": path, "name": name,
                                     "pos": round(pos, 1), "dur": round(dur, 1),
                                     "t": int(time.time())}
            if len(p) > 2000:  # keep the file small
                for k in sorted(p, key=lambda k: p[k]["t"])[:len(p) - 2000]:
                    del p[k]
            self.progress.save()

    def get_progress(self, user):
        return list(self.progress.data.get(user, {}).values())

    # --------------------------------------------------------- display panels
    #
    # A tablet opens /panel, which asks for a pairing. The tablet shows a 6-digit code; an admin
    # approves it in Settings. The tablet then gets a token that can only read stats.

    def _panels(self):
        return self.config.data.setdefault("panels", [])

    def panel_pair_start(self, ip, agent=""):
        now = time.time()
        with self.lock:
            self.pairings = {k: p for k, p in self.pairings.items() if p["expires"] > now}
            if (len(self.pairings) >= 20
                    or sum(1 for p in self.pairings.values() if p["ip"] == ip) >= 3):
                raise StoreError("Too many pairing requests. Wait a few minutes and try again.")
            codes = {p["code"] for p in self.pairings.values()}
            code = f"{secrets.randbelow(10 ** 6):06d}"
            while code in codes:
                code = f"{secrets.randbelow(10 ** 6):06d}"
            secret = secrets.token_urlsafe(24)
            self.pairings[secret] = {"code": code, "ip": ip, "agent": agent[:120],
                                     "expires": now + 600, "token": None}
            return code, secret

    def panel_pair_status(self, secret):
        """Returns ("pending"|"expired"|"approved", token-or-None)."""
        with self.lock:
            p = self.pairings.get(secret or "")
            if not p or p["expires"] < time.time():
                self.pairings.pop(secret or "", None)
                return "expired", None
            if p["token"]:
                del self.pairings[secret]
                return "approved", p["token"]
            return "pending", None

    def panel_pending(self):
        now = time.time()
        with self.lock:
            return [{"code": p["code"], "ip": p["ip"], "agent": p["agent"],
                     "expires_in": int(p["expires"] - now)}
                    for p in self.pairings.values() if p["expires"] > now and not p["token"]]

    def panel_approve(self, code, name):
        name = (name or "").strip()[:40] or "Display panel"
        now = time.time()
        with self.lock:
            for p in self.pairings.values():
                if p["code"] == str(code).strip() and p["expires"] > now and not p["token"]:
                    token = secrets.token_urlsafe(32)
                    self._panels().append({"id": secrets.token_hex(6), "name": name,
                                           "hash": self._key(token), "created": int(now),
                                           "ip": p["ip"]})
                    self.config.save()
                    p["token"] = token
                    p["expires"] = now + 120  # time for the tablet to collect it
                    return
        raise StoreError("No screen is waiting with that code. A code works for 10 minutes: open the address on the screen again.")

    def panel_check(self, token):
        if not token:
            return False
        h = self._key(token)
        return any(hmac.compare_digest(h, p["hash"]) for p in self._panels())

    def list_panels(self):
        return [{k: p[k] for k in ("id", "name", "created", "ip")} for p in self._panels()]

    def delete_panel(self, panel_id):
        with self.lock:
            panels = self._panels()
            keep = [p for p in panels if p["id"] != panel_id]
            if len(keep) == len(panels):
                raise StoreError("That screen isn’t connected any more.")
            self.config.data["panels"] = keep
            self.config.save()
