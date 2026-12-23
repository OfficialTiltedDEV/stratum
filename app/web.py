"""HTTP server: serves the web app and the JSON API."""

import gzip
import hashlib
import json
import mimetypes
import os
import re
import shutil
import string
import subprocess
import threading
import time
import traceback
import urllib.parse
import zipfile
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import VERSION, apps, fans, files, health, history, media, players, security, stats, terminal
from .cleaner import Cleaner
from .hls import HlsBusy
from .nowplaying import device_name
from .files import PathError
from .meta import parse_name
from .store import StoreError

STATIC_DIR = os.path.join(os.path.dirname(__file__), "static")
STATIC = {"ui.js": "application/javascript; charset=utf-8", "sound.js": "application/javascript; charset=utf-8",
          "files.js": "application/javascript; charset=utf-8",
          "media.js": "application/javascript; charset=utf-8", "hardware.js": "application/javascript; charset=utf-8",
          "settings.js": "application/javascript; charset=utf-8",
          "pages.js": "application/javascript; charset=utf-8", "history.js": "application/javascript; charset=utf-8",
          "app.js": "application/javascript; charset=utf-8",
          "panel.js": "application/javascript; charset=utf-8",
          "board.js": "application/javascript; charset=utf-8",
          "panel.css": "text/css; charset=utf-8",
          "term.js": "application/javascript; charset=utf-8",
          "term.css": "text/css; charset=utf-8",
          "vendor/xterm.js": "application/javascript; charset=utf-8",
          "vendor/xterm.css": "text/css; charset=utf-8",
          "vendor/addon-fit.js": "application/javascript; charset=utf-8",
          "app.css": "text/css; charset=utf-8",
          "app-themes.css": "text/css; charset=utf-8",
          "icon.svg": "image/svg+xml", "icon-180.png": "image/png", "icon-512.png": "image/png",
          "app.webmanifest": "application/manifest+json; charset=utf-8",
          "theme.js": "application/javascript; charset=utf-8",
          "tv.js": "application/javascript; charset=utf-8",
          "tv.css": "text/css; charset=utf-8",
          "themes.css": "text/css; charset=utf-8",
          "vendor/fonts/LICENSE.txt": "text/plain; charset=utf-8"}
for _f in os.listdir(os.path.join(STATIC_DIR, "vendor", "fonts")) if os.path.isdir(os.path.join(STATIC_DIR, "vendor", "fonts")) else []:
    if _f.endswith(".woff2"):
        STATIC["vendor/fonts/" + _f] = "font/woff2"
_statics = {}  # name -> (changed, contents, gzipped contents or None, short hash)


def static_file(name):
    """(contents, gzipped or None, hash) of one of the web app's own files. Kept in memory, and read again when
    the file changes."""
    path = os.path.join(STATIC_DIR, name)
    st = os.stat(path)
    now = (st.st_mtime_ns, st.st_size)
    hit = _statics.get(name)
    if not hit or hit[0] != now:
        with open(path, "rb") as f:
            data = f.read()
        text = not name.endswith((".woff2", ".png")) and len(data) > 1000
        hit = _statics[name] = (now, data, gzip.compress(data, 9, mtime=0) if text else None, hashlib.sha1(data).hexdigest()[:12])
    return hit[1:]


def static_page(name):
    """An HTML page whose scripts and styles carry their hash in the address: browsers can then keep those files
    for good, and still get new ones right after an update."""
    def stamp(m):
        try:
            return m.group(1) + m.group(2) + b"?v=" + static_file(m.group(2).decode())[2].encode() + b'"'
        except OSError:
            return m.group(0)  # not there: leave the address as it is
    data = re.sub(rb'((?:href|src)="static/)([^"?]+?\.(?:js|css|svg|png|webmanifest))"', stamp, static_file(name)[0])
    return data, gzip.compress(data, 6, mtime=0), hashlib.sha1(data).hexdigest()[:12]


INLINE_OK = ("image/", "video/", "audio/", "text/plain", "application/pdf")
COOKIE = "stratum_session"
CSP_APP = ("default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; "
           "style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'; "
           "base-uri 'none'; form-action 'self'")

for ext, mime in ((".mkv", "video/x-matroska"), (".webm", "video/webm"), (".m4a", "audio/mp4"),
                  (".flac", "audio/flac"), (".opus", "audio/ogg"), (".vtt", "text/vtt"),
                  (".srt", "text/plain"), (".webp", "image/webp"), (".avif", "image/avif")):
    mimetypes.add_type(mime, ext)


class HttpError(Exception):
    def __init__(self, code, msg):
        super().__init__(msg)
        self.code = code
        self.msg = msg


class App:
    def __init__(self, store, sampler, library, alerts=None, energy=None, devices=None, now=None, hls=None):
        self.store = store
        self.sampler = sampler
        self.library = library
        self.alerts = alerts
        self.energy = energy
        self.devices = devices
        self.now = now
        self.hls = hls
        self.security = security.Security(store)
        self.security.on_change = lambda: health.request_action(store.dir, "firewall")
        self.cleaner = Cleaner(store, library)
        self.theme_changed = threading.Condition()  # wakes devices waiting for a new theme


# (method, path) -> (handler name, access) ; access: "public", "user", "admin"
ROUTES = {
    ("GET", "/api/me"): ("me", "public"),
    ("GET", "/api/theme"): ("theme_get", "public"),
    ("POST", "/api/admin/theme"): ("theme_save", "admin"),
    ("POST", "/api/login"): ("login", "public"),
    ("POST", "/api/logout"): ("logout", "public"),
    ("POST", "/api/account/password"): ("change_password", "user"),
    ("GET", "/api/stats"): ("get_stats", "user"),
    ("GET", "/api/history"): ("history_get", "user"),
    ("GET", "/api/shares"): ("get_shares", "user"),
    ("GET", "/api/files/list"): ("files_list", "user"),
    ("GET", "/api/files/search"): ("files_search", "user"),
    ("GET", "/api/files/download"): ("files_download", "user"),
    ("GET", "/api/files/zip"): ("files_zip", "user"),
    ("PUT", "/api/files/upload"): ("files_upload", "user"),
    ("GET", "/api/files/upload-status"): ("files_upload_status", "user"),
    ("POST", "/api/files/mkdir"): ("files_mkdir", "user"),
    ("POST", "/api/files/rename"): ("files_rename", "user"),
    ("POST", "/api/files/delete"): ("files_delete", "user"),
    ("GET", "/api/media/library"): ("media_library", "user"),
    ("GET", "/api/media/info"): ("media_info", "user"),
    ("GET", "/api/media/thumb"): ("media_thumb", "user"),
    ("GET", "/api/media/still"): ("media_still", "user"),
    ("GET", "/api/media/stream"): ("media_stream", "user"),
    ("GET", "/api/media/subtitle"): ("media_subtitle", "user"),
    ("GET", "/api/media/progress"): ("progress_get", "user"),
    ("POST", "/api/media/progress"): ("progress_set", "user"),
    ("POST", "/api/media/rescan"): ("media_rescan", "admin"),
    ("GET", "/api/admin/users"): ("admin_users", "admin"),
    ("POST", "/api/admin/users"): ("admin_users_change", "admin"),
    ("GET", "/api/admin/config"): ("admin_config", "admin"),
    ("GET", "/api/terminal"): ("terminal_session", "admin"),
    ("GET", "/api/health"): ("health_get", "user"),
    ("POST", "/api/media/playing"): ("playing_report", "user"),
    ("GET", "/api/media/poster"): ("media_poster", "user"),
    ("GET", "/api/media/meta"): ("media_meta", "user"),
    ("POST", "/api/media/meta/fix"): ("media_meta_fix", "admin"),
    ("POST", "/api/media/meta/remove"): ("media_meta_remove", "admin"),
    ("GET", "/api/admin/meta"): ("meta_settings", "admin"),
    ("POST", "/api/admin/meta"): ("meta_save", "admin"),
    ("POST", "/api/media/hls"): ("hls_start", "user"),
    ("POST", "/api/media/hls/stop"): ("hls_stop", "user"),
    ("POST", "/api/media/stopped"): ("playing_stopped", "user"),
    ("GET", "/api/now"): ("now_get", "user"),
    ("POST", "/api/movienight"): ("movienight_set", "user"),
    ("GET", "/api/energy"): ("energy_get", "user"),
    ("GET", "/api/admin/energy"): ("energy_settings", "admin"),
    ("POST", "/api/admin/energy"): ("energy_save", "admin"),
    ("GET", "/api/admin/devices"): ("devices_get", "admin"),
    ("POST", "/api/admin/devices"): ("devices_change", "admin"),
    ("POST", "/api/panel/movienight"): ("panel_movienight", "public"),
    ("GET", "/api/panel/thumb"): ("panel_thumb", "public"),
    ("GET", "/api/admin/notify"): ("notify_get", "admin"),
    ("POST", "/api/admin/notify"): ("notify_save", "admin"),
    ("POST", "/api/admin/notify/test"): ("notify_test", "admin"),
    ("POST", "/api/alerts/dismiss"): ("alert_dismiss", "admin"),
    ("POST", "/api/admin/action"): ("admin_action", "admin"),
    ("GET", "/api/fans"): ("fans_get", "user"),
    ("POST", "/api/admin/fans"): ("fans_save", "admin"),
    ("POST", "/api/tv/register"): ("tv_register", "public"),
    ("GET", "/api/tv/next"): ("tv_next", "public"),
    ("POST", "/api/tv/status"): ("tv_status", "public"),
    ("POST", "/api/tv/key"): ("tv_key", "public"),
    ("GET", "/api/tv/keys"): ("tv_keys", "public"),
    ("GET", "/api/tv/library"): ("tv_library", "public"),
    ("GET", "/api/tv/art"): ("tv_art", "public"),
    ("GET", "/api/tv/info"): ("tv_info", "public"),
    ("GET", "/api/tv/files"): ("tv_files", "public"),
    ("GET", "/api/tv/raw"): ("tv_raw", "public"),
    ("POST", "/api/tv/play"): ("tv_play", "public"),
    ("GET", "/api/tvs"): ("tvs_get", "user"),
    ("POST", "/api/tvs/play"): ("tvs_play", "user"),
    ("POST", "/api/tvs/control"): ("tvs_control", "user"),
    ("POST", "/api/admin/tvs/add"): ("tvs_add", "admin"),
    ("POST", "/api/admin/tvs/remove"): ("tvs_remove", "admin"),
    ("POST", "/api/admin/tvs/sound"): ("tvs_sound", "admin"),
    ("GET", "/api/lights"): ("lights_get", "user"),
    ("POST", "/api/admin/lights"): ("lights_save", "admin"),
    ("POST", "/api/admin/lights/test"): ("lights_test", "admin"),
    ("GET", "/api/admin/storage"): ("storage_get", "admin"),
    ("POST", "/api/admin/storage"): ("storage_request", "admin"),
    ("GET", "/api/admin/apps"): ("apps_get", "admin"),
    ("POST", "/api/admin/apps"): ("apps_request", "admin"),
    ("GET", "/api/admin/security"): ("security_get", "admin"),
    ("POST", "/api/admin/security"): ("security_change", "admin"),
    ("GET", "/api/admin/cleaner"): ("cleaner_get", "admin"),
    ("POST", "/api/admin/cleaner/scan"): ("cleaner_scan", "admin"),
    ("POST", "/api/admin/cleaner/delete"): ("cleaner_delete", "admin"),
    ("GET", "/api/panel"): ("panel_stats", "public"),
    ("POST", "/api/panel/pair"): ("panel_pair", "public"),
    ("GET", "/api/panel/pair-status"): ("panel_pair_status", "public"),
    ("GET", "/api/admin/panels"): ("admin_panels", "admin"),
    ("POST", "/api/admin/panels"): ("admin_panels_change", "admin"),
    ("POST", "/api/admin/config"): ("admin_config_save", "admin"),
}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    disable_nagle_algorithm = True  # answer at once (TV remote presses, theme changes)
    server_version = "Stratum/" + VERSION
    app = None  # set by serve()

    def log_message(self, fmt, *args):
        pass

    def do_GET(self):
        self._dispatch("GET")

    def do_HEAD(self):
        self._dispatch("HEAD")

    def do_POST(self):
        self._dispatch("POST")

    def do_PUT(self):
        self._dispatch("PUT")

    # ----------------------------------------------------------- plumbing

    def _dispatch(self, method):
        self.headers_sent = False
        self.body_read = method in ("GET", "HEAD")
        self.head_only = method == "HEAD"
        self.user = None
        try:
            url = urllib.parse.urlsplit(self.path)
            self.q = urllib.parse.parse_qs(url.query)
            path = url.path
            store = self.app.store
            ip = self._ip()
            if self.app.security.blocked(ip):
                self.app.security.refresh()  # it may have been unblocked from the terminal
                if self.app.security.blocked(ip):
                    raise HttpError(403, "This address is blocked on this server.")
            store.refresh()
            self.user = store.session_user(self._cookie(), ip)
            if method in ("GET", "HEAD") and path in ("/", "/index.html"):
                return self._send_static("index.html", "text/html; charset=utf-8")
            if method in ("GET", "HEAD") and path in ("/tv", "/tv/"):
                return self._send_static("tv.html", "text/html; charset=utf-8")
            if method in ("GET", "HEAD") and path in ("/panel", "/panel/"):
                return self._send_static("panel.html", "text/html; charset=utf-8")
            if method in ("GET", "HEAD") and path.startswith("/static/"):
                name = path[len("/static/"):]
                if name in STATIC:
                    return self._send_static(name, STATIC[name])
                raise HttpError(404, "Not found")
            if method in ("GET", "HEAD") and path.startswith("/api/hls/"):
                return self.hls_serve(path)
            if method in ("GET", "HEAD") and path.startswith("/api/cast/"):
                return self.cast_serve(path)
            route = ROUTES.get(("GET" if method == "HEAD" else method, path))
            if not route:
                raise HttpError(404, "Not found")
            handler, access = route
            if method not in ("GET", "HEAD") and self.headers.get("X-Stratum") != "1":
                # Browsers can't add this header cross-site without our permission,
                # which blocks request forgery from other websites.
                raise HttpError(403, "Missing request header")
            if access != "public" and not self.user:
                raise HttpError(401, "Please sign in")
            if access == "admin" and not self.user["admin"]:
                raise HttpError(403, "Admins only")
            getattr(self, handler)()
        except (HttpError, PathError) as e:
            self._error(e.code, e.msg)
        except StoreError as e:
            self._error(400, str(e))
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            self.close_connection = True
        except FileNotFoundError:
            self._error(404, "That file isn’t there any more.")
        except PermissionError:
            self._error(403, "The server has no permission for that file or folder: it belongs to another user. "
                             "An admin can fix it on the Disks page: press … and choose Fix permissions.")
        except Exception:
            traceback.print_exc()
            self._error(500, "Something went wrong on the server. The details are in its log.")

    def _error(self, code, msg):
        if self.headers_sent:
            self.close_connection = True
            return
        if not self.body_read:
            self.close_connection = True  # unread body would corrupt the next request
        try:
            self._json({"error": msg}, code)
        except OSError:
            self.close_connection = True

    def _ip(self):
        """The visitor's address. Remote access (tailscale serve) runs on this server and passes the real one on."""
        ip = security.valid_ip(self.client_address[0]) or self.client_address[0]
        if ip in ("127.0.0.1", "::1"):
            real = security.valid_ip(self.headers.get("X-Forwarded-For", "").split(",")[-1])
            return real or ip
        return ip

    def _device(self):
        return device_name(self.headers.get("User-Agent", ""))[:60]

    def _cookie(self):
        c = cookies.SimpleCookie()
        try:
            c.load(self.headers.get("Cookie", ""))
        except cookies.CookieError:
            return None
        return c[COOKIE].value if COOKIE in c else None

    def _start(self, code, ctype, length=None, extra=None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        if length is not None:
            self.send_header("Content-Length", str(length))
        else:
            self.send_header("Connection", "close")
            self.close_connection = True
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.headers_sent = True

    def _json(self, obj, code=200, extra=None):
        data = json.dumps(obj).encode()
        h = {"Cache-Control": "no-store"}
        if len(data) > 1400:
            h["Vary"] = "Accept-Encoding"
            if self._gzip_ok():
                data = gzip.compress(data, 4, mtime=0)
                h["Content-Encoding"] = "gzip"
        h.update(extra or {})
        self._start(code, "application/json", len(data), h)
        if not self.head_only:
            self.wfile.write(data)

    def _body_json(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length > 1024 * 1024:
            raise HttpError(413, "Request too large")
        raw = self.rfile.read(length) if length else b""
        self.body_read = True
        try:
            data = json.loads(raw or b"{}")
        except ValueError:
            raise HttpError(400, "Bad JSON")
        if not isinstance(data, dict):
            raise HttpError(400, "Bad JSON")
        return data

    def _arg(self, name, default=None, required=True):
        vals = self.q.get(name)
        if not vals:
            if required and default is None:
                raise HttpError(400, f"Missing parameter: {name}")
            return default
        return vals[0]

    def _share(self, name, write=False):
        share = self.app.store.get_share(self.user, name)
        if not share:
            raise HttpError(404, "That folder isn’t shared any more.")
        if write and not self.app.store.can_write(self.user, share):
            raise HttpError(403, "You’re not allowed to change files in this folder.")
        if not os.path.isdir(share["path"]):
            raise HttpError(404, f"“{share['name']}” can’t be found. Is its disk plugged in?")
        return share

    def _target(self, write=False):
        share = self._share(self._arg("share"), write)
        return share, files.resolve(share["path"], self._arg("path", ""))

    def _gzip_ok(self):
        return "gzip" in self.headers.get("Accept-Encoding", "")

    def _same(self, tag):
        """The browser already has this version: tell it so instead of sending it again."""
        return tag in [t.strip().removeprefix("W/") for t in self.headers.get("If-None-Match", "").split(",")]

    def _send_static(self, name, ctype):
        data, small, tag = static_page(name) if name.endswith(".html") else static_file(name)
        kept = self._arg("v", "", False) == tag or name.endswith(".woff2")
        h = {"Content-Security-Policy": CSP_APP, "ETag": f'W/"{tag}"', "Vary": "Accept-Encoding",
             "Cache-Control": "public, max-age=31536000, immutable" if kept else "no-cache"}
        if self._same(f'"{tag}"'):
            return self._start(304, ctype, 0, h)
        if small and self._gzip_ok():
            data = small
            h["Content-Encoding"] = "gzip"
        self._start(200, ctype, len(data), h)
        if not self.head_only:
            self.wfile.write(data)

    def _send_file(self, path, download=False, ctype=None, keep=False):
        """Send a file with HTTP Range support, so videos can seek and downloads resume. keep: the address names
        this exact version (v=…), so the browser never has to ask again."""
        if os.path.isdir(path):
            raise HttpError(400, "That is a folder")
        st = os.stat(path)
        size = st.st_size
        tag = f'"{st.st_mtime_ns:x}-{size:x}"'
        cache = "private, max-age=" + ("31536000, immutable" if keep else "3600" if ctype else "60")
        ctype = ctype or mimetypes.guess_type(path)[0] or "application/octet-stream"
        start, end, code = 0, size - 1, 200
        rng = self.headers.get("Range", "")
        if self.headers.get("If-Range", tag) != tag:
            rng = ""  # the file changed since the first part was sent: start over
        if not rng and self._same(tag):
            return self._start(304, ctype, 0, {"ETag": tag, "Cache-Control": cache})
        if rng.startswith("bytes=") and size > 0:
            first, _, last = rng[6:].split(",")[0].strip().partition("-")
            try:
                if first == "":
                    start = max(size - int(last), 0)
                else:
                    start = int(first)
                    end = min(int(last), size - 1) if last else size - 1
            except ValueError:
                start, end = size, 0
            if start > end or start >= size:
                self._start(416, "text/plain", 0, {"Content-Range": f"bytes */{size}"})
                return
            code = 206
        name = os.path.basename(path)
        inline = not download and ctype.startswith(INLINE_OK)
        disp = "inline" if inline else "attachment"
        quoted = urllib.parse.quote(name)
        headers = {
            "Accept-Ranges": "bytes",
            "Content-Disposition": f"{disp}; filename*=UTF-8''{quoted}",
            # Files from users must never run scripts in our origin (e.g. an uploaded .svg/.html)
            "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self' data:; "
                                       "media-src 'self'; style-src 'unsafe-inline'",
            "Cache-Control": cache,
            "ETag": tag,
        }
        if code == 206:
            headers["Content-Range"] = f"bytes {start}-{end}/{size}"
        length = end - start + 1 if size else 0
        self._start(code, ctype, length, headers)
        if self.head_only or length == 0:
            return
        with open(path, "rb") as f:
            self.wfile.flush()
            try:
                self.connection.sendfile(f, start, length)
            except (AttributeError, OSError) as e:
                if isinstance(e, (BrokenPipeError, ConnectionResetError)):
                    raise
                f.seek(start)
                left = length
                while left > 0:
                    chunk = f.read(min(256 * 1024, left))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    left -= len(chunk)

    # ---------------------------------------------------------- account

    def me(self):
        store = self.app.store
        if not self.user:
            return self._json({"user": None, "setup_needed": not store.has_users()})
        self._json({"user": self.user, "version": VERSION, "ffmpeg": bool(media.FFMPEG),
                    "terminal": terminal.enabled() and bool(terminal.SSH)})

    def login(self):
        store = self.app.store
        body = self._body_json()
        ip, sec = self._ip(), self.app.security
        if not store.login_allowed(ip):
            raise HttpError(429, "Too many failed sign-ins. Wait 5 minutes and try again.")
        name = str(body.get("username", "")).strip()
        if not store.verify(name, str(body.get("password", ""))):
            store.login_failed(ip)
            # what was typed is only kept when it is a real account: people type passwords there by mistake
            known = name if store.get_user(name) else "(unknown name)"
            trusted = any(x["ip"] == ip for x in store.list_sessions())
            if sec.failed(ip, known, self._device(), trusted):
                print(f"security: blocked {ip} after too many wrong passwords", flush=True)
            raise HttpError(401, "Wrong username or password")
        token = store.create_session(name, ip, self._device())
        sec.event("login", ip, name, self._device())
        cookie = (f"{COOKIE}={token}; Path=/; HttpOnly; SameSite=Strict; "
                  f"Max-Age={30 * 86400}")
        if self.headers.get("X-Forwarded-Proto") == "https":
            cookie += "; Secure"
        self._json({"user": store.get_user(name)}, extra={"Set-Cookie": cookie})

    def logout(self):
        self._body_json()
        self.app.store.end_session(self._cookie())
        self._json({"ok": True},
                   extra={"Set-Cookie": f"{COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0"})

    def change_password(self):
        store = self.app.store
        body = self._body_json()
        if not store.verify(self.user["name"], str(body.get("old", ""))):
            raise HttpError(400, "That isn’t the password you have now. Try again.")
        store.update_user(self.user["name"], password=str(body.get("new", "")))
        # changing the password signs out every browser; sign this one back in
        token = store.create_session(self.user["name"], self._ip(), self._device())
        self._json({"ok": True}, extra={"Set-Cookie": f"{COOKIE}={token}; Path=/; HttpOnly; "
                                                      f"SameSite=Strict; Max-Age={30 * 86400}"})

    # ------------------------------------------------------------ stats

    def get_stats(self):
        store = self.app.store
        self._json(stats.collect(self.app.sampler, store.services(), store.shares_for(self.user)))

    def history_get(self):
        name = (self.q.get("range") or ["day"])[0]
        if name not in history.RANGES:
            raise HttpError(400, "Unknown period")
        self._json(self.app.history.query(name, self.app.store.shares_for(self.user)))

    def get_shares(self):
        store = self.app.store
        out = []
        for s in store.shares_for(self.user):
            item = {"name": s["name"], "media": s.get("media", False),
                    "writable": store.can_write(self.user, s),
                    "missing": not os.path.isdir(s["path"])}
            if not item["missing"]:
                u = shutil.disk_usage(s["path"])
                item.update(total=u.total, used=u.used, free=u.free)
            out.append(item)
        self._json({"shares": out})

    # ------------------------------------------------------------ files

    def files_list(self):
        share, path = self._target()
        if not os.path.isdir(path):
            raise HttpError(404, "That folder isn’t there any more.")
        self._json({"share": share["name"], "path": files.rel_of(share["path"], path),
                    "writable": self.app.store.can_write(self.user, share),
                    "entries": files.listdir(path)})

    def files_search(self):
        share, path = self._target()
        q = self._arg("q").strip()
        if len(q) < 2:
            raise HttpError(400, "Type at least 2 characters")
        self._json({"results": files.search(share["path"], path, q)})

    def files_download(self):
        _, path = self._target()
        self._send_file(path, download=self._arg("inline", "", False) != "1")

    def files_zip(self):
        share = self._share(self._arg("share"))
        paths = [files.resolve(share["path"], p) for p in self.q.get("p", [])]
        if not paths:
            raise HttpError(400, "Nothing selected")
        base = os.path.realpath(share["path"])
        parent = os.path.dirname(paths[0]) if len(paths) == 1 else os.path.commonpath(paths)
        if len(paths) > 1 and parent in paths:
            parent = os.path.dirname(parent)
        if not parent.startswith(base):
            parent = base
        top = paths[0] if len(paths) == 1 else parent  # named after what is in it, or the folder it came from
        name = share["name"] if top == base else os.path.basename(top)
        self._start(200, "application/zip", None, {
            "Content-Disposition": f"attachment; filename*=UTF-8''{urllib.parse.quote(name)}.zip",
            "Cache-Control": "no-store"})
        if self.head_only:
            return
        with zipfile.ZipFile(self.wfile, "w", zipfile.ZIP_STORED, allowZip64=True) as z:
            for p in paths:
                for f in files.walk_files(p):
                    real = os.path.realpath(f)
                    if real.startswith(base + os.sep) and os.path.isfile(real):
                        z.write(real, os.path.relpath(f, parent))

    def files_upload(self):
        share, folder = self._target(write=True)
        if not os.path.isdir(folder):
            raise HttpError(404, "That folder isn’t there any more.")
        length = int(self.headers.get("Content-Length") or -1)
        if length < 0:
            raise HttpError(411, "Missing Content-Length")
        rel_folder = files.rel_of(share["path"], folder)
        if self._arg("total", "", False) == "":
            # whole file in one request
            rel = files.receive_upload(share["path"], rel_folder, self._arg("name"), self.rfile, length)
            result = {"path": rel, "done": True}
        else:
            # one piece of a resumable upload
            try:
                total, offset = int(self._arg("total")), int(self._arg("offset", "0", False))
            except ValueError:
                raise HttpError(400, "Bad upload range")
            result = files.receive_chunk(share["path"], rel_folder, self._arg("name"), self.user["name"],
                                         total, offset, self.rfile, length)
        self.body_read = True
        self._json(result)
        if result.get("done") and share.get("media"):
            self.app.library.rescan()

    def files_upload_status(self):
        share, folder = self._target(write=True)
        try:
            total = int(self._arg("total"))
        except ValueError:
            raise HttpError(400, "Bad size")
        self._json({"received": files.upload_status(share["path"], files.rel_of(share["path"], folder),
                                                    self._arg("name"), self.user["name"], total)})

    def files_mkdir(self):
        b = self._body_json()
        share = self._share(b.get("share"), write=True)
        parent = files.resolve(share["path"], b.get("path", ""))
        target = os.path.join(parent, files.check_name(b.get("name")))
        files.resolve(share["path"], files.rel_of(share["path"], target))
        if os.path.lexists(target):
            raise HttpError(409, "There is already something with that name here. Choose another name.")
        os.mkdir(target)
        self._json({"ok": True})

    def files_rename(self):
        b = self._body_json()
        share = self._share(b.get("share"), write=True)
        src = files.resolve(share["path"], b.get("path", ""))
        if src == os.path.realpath(share["path"]):
            raise HttpError(400, "A shared folder gets a new name in Settings, under Shared folders.")
        dest = os.path.join(os.path.dirname(src), files.check_name(b.get("name")))
        if os.path.lexists(dest):
            raise HttpError(409, "There is already something with that name here. Choose another name.")
        os.rename(src, dest)
        self._json({"ok": True})
        if share.get("media"):
            self.app.library.rescan()

    def files_delete(self):
        b = self._body_json()
        share = self._share(b.get("share"), write=True)
        base = os.path.realpath(share["path"])
        paths = b.get("paths") or []
        if not isinstance(paths, list) or not paths:
            raise HttpError(400, "Nothing selected")
        targets = []
        for p in paths:
            # resolve the parent, keep the final name: deleting a symlink removes the link only
            rel = str(p).replace("\\", "/").strip("/")
            parent = files.resolve(base, os.path.dirname(rel))
            t = os.path.join(parent, files.check_name(os.path.basename(rel)))
            if t == base or not os.path.lexists(t):
                raise HttpError(400, f"“{os.path.basename(rel) or p}” can’t be deleted. It may be gone already.")
            targets.append(t)
        for t in targets:
            files.delete(t)
        self._json({"deleted": len(targets)})
        if share.get("media"):
            self.app.library.rescan()

    # ------------------------------------------------------------ media

    def media_library(self):
        k = self._arg("kind")
        if k not in ("video", "audio", "image"):
            raise HttpError(400, "Unknown kind")
        lib = self.app.library
        items = lib.get(k, self.app.store.shares_for(self.user))
        if k == "video" and getattr(self.app, "meta", None):
            allm = self.app.meta.all()
            items = [dict(i, meta=_meta_brief(allm.get(f"{i['share']}\n{i['path']}"), path=i["path"])) for i in items]
        self._json({"items": items,
                    "scanning": lib.scanning, "scanned_at": lib.scanned_at})

    def media_info(self):
        share, path = self._target()
        self._json(self._film_info(share, path, self.user["name"]))

    def _film_info(self, share, path, user_name):
        k = media.kind(path)
        info = media.probe(path) if k in ("video", "audio") else None
        rel = files.rel_of(share["path"], path)
        prog = next((p for p in self.app.store.get_progress(user_name)
                     if p["share"] == share["name"] and p["path"] == rel), None)
        folder = os.path.dirname(rel)
        subs = [{"label": s["label"], "path": f"{folder}/{s['file']}".lstrip("/")}
                for s in media.find_subtitles(path)] if k == "video" else []
        return {"name": os.path.basename(path), "kind": k, "size": os.path.getsize(path),
                "duration": (info or {}).get("duration"),
                "vcodec": (info or {}).get("vcodec"), "acodec": (info or {}).get("acodec"),
                "width": (info or {}).get("width"), "height": (info or {}).get("height"),
                "native": media.is_native(path, k, info),
                "can_transcode": bool(media.FFMPEG), "subtitles": subs, "progress": prog}

    def media_thumb(self):
        _, path = self._target()
        k = media.kind(path)
        if k not in ("video", "image"):
            raise HttpError(400, "No thumbnail for this file")
        night = bool(self.app.now and self.app.now.is_movie_night())
        thumb = media.thumbnail(path, k, self.app.store.cache_dir, cached_only=night)
        if thumb:
            return self._send_file(thumb, ctype="image/jpeg", keep=bool(self._arg("v", "", False)))
        if k == "image" and os.path.splitext(path)[1].lower() in media.NATIVE_IMAGE_EXT:
            return self._send_file(path)
        raise HttpError(404, "No thumbnail")

    def media_still(self):
        """A large picture from the film, for behind its title."""
        _, path = self._target()
        night = bool(self.app.now and self.app.now.is_movie_night())
        pic = media.still(path, self.app.store.cache_dir, cached_only=night) if media.kind(path) == "video" else None
        if not pic:
            raise HttpError(404, "No picture")
        self._send_file(pic, ctype="image/jpeg", keep=bool(self._arg("v", "", False)))

    def media_stream(self):
        """Convert on the fly with ffmpeg for formats browsers can't play."""
        if not media.FFMPEG:
            raise HttpError(501, "Install ffmpeg on the server to play this format")
        _, path = self._target()
        k = media.kind(path)
        if k not in ("video", "audio"):
            raise HttpError(400, "Not a video or audio file")
        try:
            start = max(float(self._arg("t", "0", False)), 0.0)
        except ValueError:
            start = 0.0
        if not media.transcode_slots.acquire(timeout=media.SLOT_WAIT):
            raise HttpError(503, "The server is busy converting other videos. Try again soon.")
        proc = None
        try:
            info = media.probe(path)
            cmd, ctype, used_hw = media.transcode_command(path, k, start, info)
            proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            first = proc.stdout.read(64 * 1024)
            if not first and used_hw:
                # The graphics chip couldn't handle this file: do it on the CPU instead.
                err = proc.stderr.read().decode(errors="replace").strip()[-200:]
                proc.kill()
                proc.wait()
                print(f"hardware encoding failed for {os.path.basename(path)}, using the CPU: {err}", flush=True)
                cmd, ctype, used_hw = media.transcode_command(path, k, start, info, hw=False)
                proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                first = proc.stdout.read(64 * 1024)
            if not first:
                err = proc.stderr.read().decode(errors="replace").strip().splitlines()
                print(f"conversion failed for {os.path.basename(path)}: {err[-1] if err else 'no output'}", flush=True)
                raise HttpError(500, media.why_failed(err[-1] if err else ""))
            proc.stderr.close()
            self._start(200, ctype, None, {"Cache-Control": "no-store",
                                           "X-Stratum-Encoder": "hardware" if used_hw else "software"})
            if self.head_only:
                return
            # paused for 20 minutes: stop converting, so the place is free for others. The player starts again from there
            self.connection.settimeout(1200)
            chunk = first
            while chunk:
                self.wfile.write(chunk)
                chunk = proc.stdout.read(256 * 1024)
        finally:
            if proc:
                proc.kill()
                proc.wait()
            media.transcode_slots.release()

    def media_subtitle(self):
        _, path = self._target()
        if os.path.splitext(path)[1].lower() not in media.SUBS:
            raise HttpError(400, "Not a subtitle file")
        if os.path.getsize(path) > 5 * 1024 * 1024:
            raise HttpError(413, "Subtitle file too large")
        with open(path, "rb") as f:
            raw = f.read()
        try:
            text = raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = raw.decode("latin-1")
        try:
            shift = float(self._arg("shift", "0", False))
        except ValueError:
            shift = 0.0
        data = media.to_vtt(text, shift).encode()
        self._start(200, "text/vtt; charset=utf-8", len(data), {"Cache-Control": "no-store"})
        if not self.head_only:
            self.wfile.write(data)

    def progress_get(self):
        self._json({"items": self.app.store.get_progress(self.user["name"])})

    def progress_set(self):
        b = self._body_json()
        share = self._share(b.get("share"))
        rel = files.rel_of(share["path"], files.resolve(share["path"], b.get("path", "")))
        try:
            pos, dur = float(b.get("pos", 0)), float(b.get("dur", 0))
        except (TypeError, ValueError):
            raise HttpError(400, "Bad position")
        self.app.store.set_progress(self.user["name"], share["name"], rel, pos, dur,
                                    os.path.basename(rel))
        self._json({"ok": True})

    def media_rescan(self):
        self._body_json()
        self.app.library.rescan()
        self._json({"ok": True})

    # ------------------------------------------------------------ admin

    def admin_users(self):
        self._json({"users": self.app.store.list_users()})

    def admin_users_change(self):
        store = self.app.store
        b = self._body_json()
        action, name = b.get("action"), str(b.get("username", "")).strip()
        if action == "add":
            store.add_user(name, str(b.get("password", "")), bool(b.get("admin")),
                           bool(b.get("readonly")))
        elif action == "update":
            if name == self.user["name"] and b.get("admin") is False:
                raise HttpError(400, "You can’t stop being admin yourself. Another admin has to do it.")
            store.update_user(name, admin=b.get("admin"), readonly=b.get("readonly"),
                              password=b.get("password"))
        elif action == "delete":
            if name == self.user["name"]:
                raise HttpError(400, "You can’t remove yourself. Another admin has to do it.")
            store.delete_user(name)
        else:
            raise HttpError(400, "Unknown action")
        self._json({"users": store.list_users()})

    def admin_config(self):
        store = self.app.store
        self._json({"shares": store.all_shares(), "services": store.services(),
                    "ffmpeg": media.FFMPEG, "data_dir": store.dir, "hw": media.HW,
                    "users": [u["name"] for u in store.list_users()]})

    def admin_config_save(self):
        b = self._body_json()
        self.app.store.set_config(b.get("shares") or [], b.get("services") or [])
        self.app.library.rescan()
        self.admin_config()


    # ---------------------------------------------------- health & alerts

    def _health_payload(self):
        h = health.load(self.app.store.dir)
        active, history = self.app.alerts.active() if self.app.alerts else ([], [])
        if self.app.devices and any(a["key"].startswith("device:") for a in active):
            devs = {v["mac"]: v for v in self.app.devices.list()}
            active = [dict(a) for a in active]
            for a in active:
                v = devs.get(a["key"][7:]) if a["key"].startswith("device:") else None
                if v:
                    a["device"] = {k: v.get(k) for k in ("mac", "ip", "name", "kind", "kind_name", "first_seen", "again")}
        return {"health": h, "age": int(time.time() - h["collected_at"]) if h else None,
                "alerts": active, "resolved": history, "hw": media.HW}

    def alert_dismiss(self):
        b = self._body_json()
        key = b.get("key")
        if not isinstance(key, str) or not self.app.alerts or not self.app.alerts.dismiss(key, bool(b.get("undo"))):
            return self._json({"error": "that alert is no longer active"}, 404)
        self._json({"ok": True})

    def health_get(self):
        data = self._health_payload()
        if self.user["admin"]:
            data["action_log"] = health.action_log(self.app.store.dir)
        self._json(data)

    def notify_get(self):
        self._json(self.app.alerts.settings())

    def notify_save(self):
        b = self._body_json()
        try:
            self.app.alerts.save_settings(b.get("enabled"), b.get("server"), b.get("topic"), b.get("min_severity"))
        except ValueError as e:
            raise HttpError(400, str(e))
        self._json(self.app.alerts.settings())

    def notify_test(self):
        self._body_json()
        s = self.app.alerts.settings()
        if not s["topic"]:
            raise HttpError(400, "Save a topic first")
        ok, detail = self.app.alerts.send("Test notification", "Notifications from Stratum are working.",
                                          "info", force=True)
        if not ok:
            raise HttpError(502, f"Couldn’t send: {detail}")
        self._json({"ok": True})

    def admin_action(self):
        b = self._body_json()
        action = b.get("action")
        if action not in health.ACTIONS:
            raise HttpError(400, "Unknown action")
        health.request_action(self.app.store.dir, action)
        print(f"action: admin '{self.user['name']}' requested '{action}'", flush=True)
        self._json({"ok": True, "queued": action})

    # ---------------------------------------------------- app store

    def apps_get(self):
        data = apps.load(self.app.store.dir)
        have = data.get("apps") or {}
        passwords = data.get("passwords") or {}
        out = []
        for a in apps.public_catalog():
            st = have.get(a["id"])
            if st:
                a.update(st, answers=apps.ready(a["id"], st),
                         password=passwords.get(a["id"]) if a["login"] else None)
            out.append(a)
        self._json({"apps": out, "docker": data.get("docker"), "job": data.get("job"), "time": data.get("time"),
                    "waiting": health.app_jobs(self.app.store.dir), "now": int(time.time())})

    def apps_request(self):
        b = self._body_json()
        op, app = b.get("op"), b.get("app")
        if op == "status":
            health.request_app(self.app.store.dir, "status", None)
            return self._json({"ok": True})
        if op not in apps.OPS or app not in apps.CATALOG:
            raise HttpError(400, "Unknown app or action")
        if op == "install" and apps.CATALOG[app].get("agree") and b.get("agree") is not True:
            raise HttpError(400, "You need to accept the terms first")
        if any(j["app"] == app for j in health.app_jobs(self.app.store.dir)):
            raise HttpError(409, "Something is already waiting for that app")
        extra = {"data": b.get("data") is True} if op == "remove" else {}
        jid = health.request_app(self.app.store.dir, op, app, by=self.user["name"], **extra)
        print(f"apps: admin '{self.user['name']}' requested '{op} {app}'", flush=True)
        self._json({"ok": True, "id": jid})

    # ---------------------------------------------------- security

    def security_get(self):
        sec, store = self.app.security, self.app.store
        sec.refresh()
        h = health.load(store.dir) or {}
        root, up = h.get("security") or {}, h.get("updates") or {}
        with sec.lock:
            events = [dict(e) for e in sec.file.data["events"][-60:]][::-1]
        ports = root.get("ports")
        used = {}
        for app in (apps.load(store.dir).get("apps") or {}):
            for host, _, _p in apps.CATALOG.get(app, {}).get("ports", []):
                used[host] = apps.CATALOG[app]["name"]
        mine = self.server.server_address[1]
        for p in ports or []:
            p["name"] = ("Stratum" if p["port"] == mine else used.get(p["port"]) or security.PORT_NAMES.get(p["port"]) or
                         ("Tailscale" if "tailscale" in p["program"] else ""))
        self._json({"sessions": store.list_sessions(self._cookie()), "events": events, "blocks": sec.blocks(),
                    "ports": ports, "ssh": root.get("ssh"), "firewall_error": root.get("firewall_error"),
                    "checked": h.get("collected_at"), "now": int(time.time()), "my_ip": self._ip(), "checks": self._security_checks(root, up, events)})

    def _security_checks(self, root, up, events):
        out = []

        def add(state, title, text):
            out.append({"state": state, "title": title, "text": text})
        if up.get("supported"):
            add(*(("ok", "Automatic security updates are on", "Linux installs them by itself every day.") if up.get("auto") else
                  ("warn", "Automatic security updates are off", "Run <code>sudo stratum update</code> once to turn them on.")))
            if up.get("security"):
                add("warn", f"{up['security']} security update{'s' if up['security'] != 1 else ''} waiting",
                    "Install them under Settings.")
            if up.get("reboot_required"):
                add("warn", "A restart is needed", "Some updates only start working after the server restarts.")
        sshd, ssh = root.get("sshd") or {}, root.get("ssh") or {}
        if sshd.get("root"):
            add(*(("warn", "The root account can sign in over SSH with a password", "Attackers always try the name root. "
                   "Turn it off in <code>/etc/ssh/sshd_config</code> with <code>PermitRootLogin no</code>.") if sshd["root"] == "yes" else
                  ("ok", "Nobody can sign in as root with a password over SSH", "Attackers always try that name first.")))
        n = sum(f["count"] for f in ssh.get("failed", []))
        outside = [f for f in ssh.get("failed", []) if not security.is_home(f["ip"])]
        if outside:
            add("warn", "Strangers are trying to sign in over SSH", f"{sum(f['count'] for f in outside)} attempts from "
                f"{len(outside)} addresses on the internet in 7 days. Close port 22 in your router and use Tailscale instead.")
        elif root.get("ssh") is not None:
            add("ok", "No strangers knocking on SSH", f"{n} failed sign-in{'s' if n != 1 else ''} in 7 days, all from your own network." if n
                else "No failed sign-ins in the last 7 days.")
        far = {e["ip"] for e in events if e["kind"] == "login" and security.valid_ip(e["ip"]) and not security.is_home(e["ip"])
               and time.time() - e["time"] < 30 * 86400}
        if far:
            add("warn", "Someone signed in to Stratum from the internet", "From " + ", ".join(sorted(far)[:3]) +
                ". If that wasn’t you, change your password. Don’t open Stratum’s port in your router; use Tailscale.")
        admins = [u["name"] for u in self.app.store.list_users() if u["admin"]]
        add(*(("ok", "One admin account", "Fewer admins means fewer passwords that can be guessed.") if len(admins) == 1 else
              ("info", f"{len(admins)} admin accounts", ", ".join(admins) + ". Make sure each of them really needs it.")))
        if root.get("firewall_error"):
            add("warn", "Blocks only work inside Stratum", "The firewall couldn’t be updated: " + root["firewall_error"] + ".")
        return out

    def security_change(self):
        b = self._body_json()
        sec, store, op, me = self.app.security, self.app.store, b.get("op"), self.user["name"]
        if op == "sign-out":
            return self._json({"ended": store.end_sessions({str(b.get("id"))}, self._cookie())})
        if op == "sign-out-others":
            return self._json({"ended": store.end_sessions(None, self._cookie())})
        ip = security.valid_ip(b.get("ip"))
        if not ip:
            raise HttpError(400, "That isn’t an address like 192.168.1.20")
        if op == "unblock":
            sec.unblock(ip, me)
        elif op == "block":
            why = "That is the device you’re using now" if ip == self._ip() else security.protected(ip, stats_ips())
            if why:
                raise HttpError(400, why)
            hours = b.get("hours")
            if hours not in (0, 24, 168):
                raise HttpError(400, "Choose how long")
            sec.block(ip, hours, "Blocked by hand", me)
        else:
            raise HttpError(400, "Unknown action")
        self._json({"ok": True})

    # ---------------------------------------------------- cleaner

    def cleaner_get(self):
        data = self.app.cleaner.status()
        disks, seen = [], set()
        for s in self.app.store.all_shares():
            try:
                dev, u = os.stat(s["path"]).st_dev, shutil.disk_usage(s["path"])
            except OSError:
                continue
            if dev in seen:
                next(d for d in disks if d["dev"] == dev)["shares"].append(s["name"])
                continue
            seen.add(dev)
            disks.append({"dev": dev, "shares": [s["name"]], "total": u.total, "free": u.free, "used": u.used})
        try:
            u = shutil.disk_usage("/")
            if os.stat("/").st_dev not in seen:
                disks.append({"dev": 0, "shares": [], "total": u.total, "free": u.free, "used": u.used})
        except OSError:
            pass
        self._json(dict(data, disks=disks, now=int(time.time())))

    def cleaner_scan(self):
        self._body_json()
        self.app.cleaner.start_scan()
        self._json({"ok": True})

    def cleaner_delete(self):
        b = self._body_json()
        items = b.get("items")
        if not isinstance(items, list) or not items or len(items) > 1000 or not all(isinstance(i, dict) for i in items):
            raise HttpError(400, "Nothing selected")
        self.app.cleaner.start_delete(items, lambda name: self._share(name, write=True))
        print(f"cleaner: admin '{self.user['name']}' deletes {len(items)} files", flush=True)
        self._json({"ok": True})

    # ---------------------------------------------------- fans

    def fans_get(self):
        data = fans.summary()
        data["control"] = fans.status(self.app.store.dir)
        data["settings"] = self.app.store.config.data.get("fans") or {}
        data["floor"], data["hot"] = fans.FLOOR, fans.HOT
        self._json(data)

    def fans_save(self):
        b = self._body_json()
        s = fans.summary()
        try:
            clean = fans.validate(b.get("fans") or {}, {p["id"] for p in s["pwms"]}, {t["id"] for t in s["temps"]})
        except (ValueError, TypeError) as e:
            raise HttpError(400, str(e))
        with self.app.store.lock:
            self.app.store.config.data["fans"] = clean
            self.app.store.config.save()
        print(f"fans: admin '{self.user['name']}' changed fan settings: {clean}", flush=True)
        self.fans_get()

    # ---------------------------------------------------- theme (shared by every device)

    THEMES = ("graphite", "datacenter", "tty", "noc", "synthwave", "blueprint", "frost", "bevel", "silver")

    def theme_get(self):
        # Only a theme name: safe to give to the login screen and the tablet before they sign in.
        # ?wait=<theme the device shows>: hold the request until the theme changes (at most 25 s),
        # so every device switches the moment an admin picks a new one.
        current = lambda: self.app.store.config.data.get("theme") or "graphite"
        wait = (self.q.get("wait") or [""])[0]
        if wait and wait == current():
            deadline = time.time() + 25
            with self.app.theme_changed:
                while current() == wait and time.time() < deadline:
                    self.app.theme_changed.wait(deadline - time.time())
        self._json({"theme": current()})

    def theme_save(self):
        theme = self._body_json().get("theme")
        if theme not in self.THEMES:
            raise HttpError(400, "unknown theme")
        with self.app.store.lock:
            self.app.store.config.data["theme"] = theme
            self.app.store.config.save()
        with self.app.theme_changed:
            self.app.theme_changed.notify_all()
        self._json({"theme": theme})

    # ---------------------------------------------------- Stratum TV (Raspberry Pi players)

    def _tv(self):
        tv = self.app.players.check(self.headers.get("X-Stratum-TV", "")
                                    or (self._arg("tv", "", False) if self.command == "GET" else ""))  # <img> can't send headers
        if not tv:
            raise HttpError(401, "Unknown TV: set it up again with a new code")
        return tv

    def tv_register(self):
        b = self._body_json()
        try:
            r = self.app.players.register(b.get("code"), self.client_address[0])
        except players.PlayerError as e:
            raise HttpError(403, str(e))
        print(f"tv: '{r['name']}' set up from {self.client_address[0]}", flush=True)
        self._json(r)

    def tv_next(self):
        tv = self._tv()
        self._json({"command": self.app.players.next_command(tv, wait=25)})

    def tv_key(self):
        tv = self._tv()
        key = self._body_json().get("key")
        if key not in ("up", "down", "left", "right", "enter", "back", "intro"):
            raise HttpError(400, "unknown key")
        self.app.players.push_key(tv, key)
        self._json({"ok": True})

    def tv_keys(self):
        tv = self._tv()
        try:
            after = int(self._arg("after", "-1", False))
        except ValueError:
            after = -1
        seen = self._arg("v", "", False)  # the version the page runs: answer at once after an update
        keys, last = self.app.players.keys_since(tv, after, 25 if seen in ("", VERSION) else 0)
        self._json({"keys": keys, "last": last, "server": VERSION,
                    "pi": (self.app.players.status.get(tv) or {}).get("version") or ""})

    def _tv_user(self, tv):
        u = self.app.store.get_user(self.app.players.user(tv) or "")
        if not u:
            raise HttpError(403, "The account this TV was set up with doesn’t exist any more: add the TV again")
        return u

    def tv_library(self):
        tv = self._tv()
        u = self._tv_user(tv)
        items = self.app.library.get("video", self.app.store.shares_for(u))
        allm = self.app.meta.all() if getattr(self.app, "meta", None) else {}
        prog = {f"{p['share']}\n{p['path']}": p for p in self.app.store.get_progress(u["name"])}
        out = []
        for i in items:
            k = f"{i['share']}\n{i['path']}"
            p = prog.get(k)
            out.append({"share": i["share"], "path": i["path"], "name": i["name"], "folder": i["folder"], "mtime": i["mtime"],
                        "meta": _meta_brief(allm.get(k), overview=True, path=i["path"]), "pos": p["pos"] if p else 0, "dur": p["dur"] if p else 0, "t": p["t"] if p else 0})
        self._json({"tv": self.app.players.name(tv), "user": u["name"], "items": out,
                    "scanning": self.app.library.scanning})

    def tv_art(self):
        tv = self._tv()
        u = self._tv_user(tv)
        share = self.app.store.get_share(u, self._arg("share"))
        if not share:
            raise HttpError(404, "That folder isn’t shared any more.")
        rel, want = self._arg("path"), self._arg("want", "poster", False)  # poster, still or thumb
        keep = bool(self._arg("v", "", False))
        poster = self.app.meta.poster_path(share["name"], rel) if want == "poster" and getattr(self.app, "meta", None) else None
        if poster:
            return self._send_file(poster, ctype="image/jpeg", keep=keep)
        path, cache = files.resolve(share["path"], rel), self.app.store.cache_dir
        k = media.kind(path)
        if k not in ("video", "image"):
            raise HttpError(404, "No picture")
        night = bool(self.app.now and self.app.now.is_movie_night())
        pic = media.still(path, cache, cached_only=night) if want == "still" and k == "video" else None
        pic = pic or media.thumbnail(path, k, cache, cached_only=night)
        if not pic:
            raise HttpError(404, "No picture")
        self._send_file(pic, ctype="image/jpeg", keep=keep)

    def tv_info(self):
        tv = self._tv()
        u = self._tv_user(tv)
        share = self.app.store.get_share(u, self._arg("share"))
        if not share:
            raise HttpError(404, "That folder isn’t shared any more.")
        path = files.resolve(share["path"], self._arg("path"))
        if not os.path.isfile(path):
            raise HttpError(404, "That file isn’t there any more.")
        self._json(self._film_info(share, path, u["name"]))

    def tv_files(self):
        """Read-only browsing for the Files tab on the TV (as the account the TV watches as)."""
        tv = self._tv()
        u = self._tv_user(tv)
        name = self._arg("share", "", False)
        if not name:
            out = []
            for sh in self.app.store.shares_for(u):
                try:
                    du = shutil.disk_usage(sh["path"])
                    out.append({"name": sh["name"], "media": bool(sh.get("media")), "total": du.total, "free": du.free})
                except OSError:
                    pass
            return self._json({"shares": out})
        share = self.app.store.get_share(u, name)
        if not share:
            raise HttpError(404, "That folder isn’t shared any more.")
        path = files.resolve(share["path"], self._arg("path", "", False))
        if not os.path.isdir(path):
            raise HttpError(400, "That is not a folder")
        self._json({"share": share["name"], "path": files.rel_of(share["path"], path), "entries": files.listdir(path)})

    def tv_raw(self):
        """Pictures for the TV's photo viewer (only pictures)."""
        tv = self._tv()
        u = self._tv_user(tv)
        share = self.app.store.get_share(u, self._arg("share"))
        if not share:
            raise HttpError(404, "That folder isn’t shared any more.")
        path = files.resolve(share["path"], self._arg("path"))
        if media.kind(path) != "image" or not os.path.isfile(path):
            raise HttpError(400, "Only pictures")
        if os.path.splitext(path)[1].lower() not in media.NATIVE_IMAGE_EXT:
            thumb = media.thumbnail(path, "image", self.app.store.cache_dir)
            if not thumb:
                raise HttpError(415, "This picture format can’t be shown")
            return self._send_file(thumb, ctype="image/jpeg", keep=bool(self._arg("v", "", False)))
        self._send_file(path)

    def tv_play(self):
        tv = self._tv()
        u = self._tv_user(tv)
        b = self._body_json()
        share = self.app.store.get_share(u, b.get("share"))
        if not share:
            raise HttpError(404, "That folder isn’t shared any more.")
        self._cast_to(tv, u["name"], share, b.get("path", ""), b.get("resume"))
        self._json({"ok": True})

    def _cast_to(self, tv, user_name, share, rel_in, resume):
        abs_path = files.resolve(share["path"], rel_in)
        if not os.path.isfile(abs_path):
            raise HttpError(404, "That file isn’t there any more.")
        rel = files.rel_of(share["path"], abs_path)
        name = os.path.basename(abs_path)
        token = self.app.players.new_cast(user_name, share["name"], rel, abs_path, name, tv)
        ip = (stats.local_ips() or ["127.0.0.1"])[0]
        url = f"http://{ip}:{self.server.server_address[1]}/api/cast/{token}/{urllib.parse.quote(name)}"
        m = self.app.meta.get(share["name"], rel) if getattr(self.app, "meta", None) else None
        title = (m or {}).get("title") if (m or {}).get("status") == "ok" else None
        try:
            resume = max(0.0, float(resume or 0))
        except (TypeError, ValueError):
            resume = 0.0
        theme = self.app.store.config.data.get("theme")
        info = {"colors": _theme_colors(theme), "look": theme or "", "subs": [], "sub": "", "next": None}
        for s in media.find_subtitles(abs_path):
            f = os.path.join(os.path.dirname(abs_path), s["file"])
            st = self.app.players.new_cast(user_name, share["name"], files.rel_of(share["path"], f), f, s["file"], tv)
            parts = s["label"].split(".") if s["label"] != "Subtitles" else []
            lang = next((p for p in parts if re.fullmatch(r"[A-Za-z]{2,3}", p)), "")
            info["subs"].append({"url": f"http://{ip}:{self.server.server_address[1]}/api/cast/{st}/{urllib.parse.quote(s['file'])}",
                                 "lang": lang, "label": " ".join(p for p in parts if p != lang)})
        _, clean, year, episode = parse_name(rel)
        title = title or (string.capwords(clean) if clean.isupper() or clean.islower() else clean)
        ep = re.fullmatch(r"S(\d+)E(\d+)", (m or {}).get("episode") or episode or "", re.I)
        info["sub"] = "    ".join(str(x) for x in (f"Season {int(ep[1])}, episode {int(ep[2])}" if ep else "", (m or {}).get("year") or year) if x)
        if episode:
            info["next"] = self._next_episode(user_name, share, rel)
        try:
            self.app.players.send(tv, {"op": "play", "url": url, "cast": token, "resume": resume, "info": info,
                                       "title": title or os.path.splitext(name)[0]})
        except players.PlayerError as e:
            raise HttpError(409, str(e))
        print(f"tv: '{user_name}' plays {rel!r} on {self.app.players.name(tv)}", flush=True)

    def _next_episode(self, user_name, share, rel):
        """The episode after this one: same series (by file name), in the same share."""
        _, title, _, episode = parse_name(rel)
        after = []
        for i in self.app.library.get("video", [share]):
            k, t, _, ep = parse_name(i["path"])
            if k == "tv" and t.lower() == title.lower() and ep > episode:
                after.append((ep, i["path"], t))
        if not after:
            return None
        ep, path, t = min(after)
        return {"share": share["name"], "path": path, "title": f"{t} {ep}"}

    def tv_status(self):
        tv = self._tv()
        self.app.players.report(tv, self._body_json())
        self._json({"ok": True, "clicks": self._tv_clicks(tv)})

    def _tv_clicks(self, tv):
        """The click sounds for a TV's remote: the instrument and the notes, for the Raspberry Pi to play. Without notes: off."""
        s, (style, loud) = _click_sounds(), self.app.players.sound(tv)
        if style == "look":
            style = s["looks"].get(self.app.store.config.data.get("theme") or "graphite", "soft")
        st = s["styles"].get(style)
        if not st:
            return {"id": "off"}
        return {"id": f"{style} {loud}", "loud": s["loud"].get(loud, 1), "vary": st["vary"], "v": st["v"], "n": {k: st["n"][k] for k in ("move", "tap", "close")}}

    def cast_serve(self, path):
        # /api/cast/<token>/<file name>: a one-time address for one film, used by a TV's player
        token = path[len("/api/cast/"):].split("/", 1)[0]
        c = self.app.players.cast(token)
        if not c or not os.path.isfile(c["abs"]):
            raise HttpError(404, "Not found")
        self._send_file(c["abs"])

    def tvs_get(self):
        self._json({"tvs": self.app.players.public()})

    def tvs_play(self):
        b = self._body_json()
        share = self._share(b.get("share"))
        self._cast_to(b.get("tv"), self.user["name"], share, b.get("path", ""), b.get("resume"))
        self._json({"ok": True})

    def tvs_control(self):
        b = self._body_json()
        op = b.get("op")
        if op not in ("playpause", "stop", "seek", "volume"):
            raise HttpError(400, "unknown action")
        try:
            value = float(b.get("value") or 0)
        except (TypeError, ValueError):
            value = 0
        try:
            self.app.players.send(b.get("tv"), {"op": op, "value": max(-3600, min(3600, value))})
        except players.PlayerError as e:
            raise HttpError(409, str(e))
        self._json({"ok": True})

    def tvs_add(self):
        code = self.app.players.new_setup_code(self._body_json().get("name"), self.user["name"])
        ip = (stats.local_ips() or ["127.0.0.1"])[0]  # the Pi is on the home network: give it the LAN address
        self._json({"code": code, "expires_in": players.SETUP_TTL, "server": f"http://{ip}:{self.server.server_address[1]}"})

    def tvs_remove(self):
        try:
            self.app.players.remove(self._body_json().get("id"))
        except players.PlayerError as e:
            raise HttpError(404, str(e))
        self._json({"ok": True})

    def tvs_sound(self):
        b = self._body_json()
        s, tv, sound, loud = _click_sounds(), b.get("id"), b.get("sound"), b.get("loud")
        if sound not in ("look", "off", *s["styles"]) or loud not in list(s["loud"]):
            raise HttpError(400, "unknown sound")
        try:
            self.app.players.set_sound(tv, sound, loud)
        except players.PlayerError as e:
            raise HttpError(404, str(e))
        try:  # the TV plays an example at once
            self.app.players.send(tv, {"op": "clicks", "clicks": self._tv_clicks(tv)})
        except players.PlayerError:
            pass  # it is off: it gets them when it comes back
        self._json({"ok": True})

    # ---------------------------------------------------- status light

    def lights_get(self):
        from . import lights
        state, testing = self.app.lights.current() if getattr(self.app, "lights", None) else ("ok", False)
        self._json({"settings": lights.settings(self.app.store), "status": lights.status(self.app.store.dir),
                    "state": state, "testing": testing})

    def lights_save(self):
        from . import lights
        b = self._body_json()
        night = b.get("night", "dim")
        if night not in lights.NIGHT_MODES:
            raise HttpError(400, "unknown movie night setting")
        with self.app.store.lock:
            self.app.store.config.data["lights"] = {"enabled": bool(b.get("enabled", True)), "night": night}
            self.app.store.config.save()
        if getattr(self.app, "lights", None):
            self.app.lights.publish()
        self.lights_get()

    def lights_test(self):
        from . import lights
        state = self._body_json().get("state")
        if state not in lights.TEST_STATES or not getattr(self.app, "lights", None):
            raise HttpError(400, "unknown state")
        self.app.lights.set_test(state, 15)
        self.lights_get()

    # ---------------------------------------------------- disks

    def storage_get(self):
        h = health.load(self.app.store.dir) or {}
        smart = {d["device"]: d for d in (h.get("smart") or {}).get("disks", [])}
        disks = h.get("storage") if isinstance(h.get("storage"), list) else []
        shares = self.app.store.all_shares()
        for d in disks:
            d["health"] = smart.get(d["path"])
            d["shares"] = [s["name"] for s in shares for m in d["mounts"] if s["path"] == m or s["path"].startswith(m + "/")]
            if d["state"] == "stratum":
                try:
                    m = next(x for x in d["mounts"] if x.startswith("/srv/stratum/disks/"))
                    u = shutil.disk_usage(m)
                    d["usage"] = {"mount": m, "total": u.total, "used": u.used, "free": u.free}
                except (StopIteration, OSError):
                    pass
        self._json({"disks": disks, "age": int(time.time() - h["collected_at"]) if h else None,
                    "error": h.get("storage", {}).get("error") if isinstance(h.get("storage"), dict) else None,
                    "status": health.storage_status(self.app.store.dir), "now": int(time.time())})

    def storage_request(self):
        b = self._body_json()
        op = b.get("op")
        if op not in ("format", "attach", "detach"):
            raise HttpError(400, "Unknown disk operation")
        req = {"op": op, "by": self.user["name"]}
        if op in ("format", "attach"):
            name = str(b.get("name", "")).strip()
            if not re.match(r"^[A-Za-z0-9][A-Za-z0-9 _-]{0,31}$", name):
                raise HttpError(400, "Use letters, numbers, spaces, - or _ in the name, at most 32 characters.")
            try:
                req.update(device=str(b["device"]), serial=str(b.get("serial") or ""), size=int(b["size"]),
                           name=name, media=bool(b.get("media")), part=str(b.get("part") or ""))
            except (KeyError, TypeError, ValueError):
                raise HttpError(400, "Missing disk details")
        if op == "format":
            # Erasing needs the admin's password and the disk's name typed out.
            if not self.app.store.verify(self.user["name"], str(b.get("password", ""))):
                raise HttpError(403, "That isn’t your password. Try again.")
            if str(b.get("confirm", "")).strip() != req["device"].rsplit("/", 1)[-1]:
                raise HttpError(400, "Type the name of the disk exactly as it is shown.")
        if op == "detach":
            req["mount"] = str(b.get("mount", ""))
        st = health.storage_status(self.app.store.dir)
        if st and st.get("state") in ("queued", "running") and time.time() - st.get("time", 0) < 3600:
            raise HttpError(409, "The server is still busy with another disk. Try again when that is done.")
        rid = health.request_storage(self.app.store.dir, req)
        print(f"storage: admin '{self.user['name']}' requested {op} on {req.get('device') or req.get('mount')}", flush=True)
        self._json({"ok": True, "id": rid})

    # ---------------------------------------------------- posters & movie information

    def media_poster(self):
        share, path = self._target()
        p = self.app.meta.poster_path(share["name"], files.rel_of(share["path"], path))
        if not p:
            raise HttpError(404, "No poster")
        self._send_file(p, ctype="image/jpeg", keep=self._arg("v", "", False) == os.path.basename(p)[:10])

    def media_meta(self):
        share, path = self._target()
        self._json({"meta": self.app.meta.get(share["name"], files.rel_of(share["path"], path)),
                    "settings": self.app.meta.public_settings()})

    def media_meta_fix(self):
        b = self._body_json()
        share = self._share(b.get("share"))
        rel = files.rel_of(share["path"], files.resolve(share["path"], b.get("path", "")))
        title = str(b.get("title", "")).strip()
        if not title:
            raise HttpError(400, "Type a title")
        year = b.get("year")
        try:
            year = int(year) if str(year or "").strip() else None
        except ValueError:
            raise HttpError(400, "The year must be a number")
        try:
            m = self.app.meta.fix(share["name"], rel, title, year, b.get("kind"))
        except Exception as e:
            raise HttpError(502, f"Couldn’t look it up: {e}")
        self._json({"meta": m})

    def media_meta_remove(self):
        b = self._body_json()
        share = self._share(b.get("share"))
        rel = files.rel_of(share["path"], files.resolve(share["path"], b.get("path", "")))
        self._json({"meta": self.app.meta.remove(share["name"], rel)})

    def meta_settings(self):
        self._json(self.app.meta.public_settings())

    def meta_save(self):
        b = self._body_json()
        s = self.app.meta.settings()
        key = s["tmdb_key"] if b.get("tmdb_key") is None else b.get("tmdb_key")
        try:
            self.app.meta.save_settings(b.get("enabled", True), key, b.get("language"))
        except ValueError as e:
            raise HttpError(400, str(e))
        self._json(self.app.meta.public_settings())

    # ---------------------------------------------------- HLS (iPhone / iPad streaming)

    def hls_start(self):
        b = self._body_json()
        share = self._share(b.get("share"))
        path = files.resolve(share["path"], b.get("path", ""))
        if media.kind(path) != "video" or not os.path.isfile(path):
            raise HttpError(400, "Not a video")
        try:
            start = max(float(b.get("t") or 0), 0.0)
        except (TypeError, ValueError):
            start = 0.0
        viewer = self.user["name"] + "\n" + hashlib.sha256((self._cookie() or "").encode()).hexdigest()  # two devices can watch the same film
        self.app.hls.replace(viewer, path)
        try:
            sid = self.app.hls.start(self.user["name"], path, start, media.probe(path), viewer)
        except HlsBusy as e:
            raise HttpError(503, str(e))
        except RuntimeError as e:
            raise HttpError(501, str(e))
        self._json({"id": sid, "url": f"api/hls/{sid}/index.m3u8"})

    def hls_stop(self):
        b = self._body_json()
        sid = str(b.get("id", ""))
        s = self.app.hls.sessions.get(sid)
        if s and s["user"] == self.user["name"]:
            self.app.hls.stop(sid)
        self._json({"ok": True})

    def hls_serve(self, path):
        parts = path.split("/")  # ['', 'api', 'hls', sid, file]
        if len(parts) != 5:
            raise HttpError(404, "Not found")
        sid, name = parts[3], parts[4]
        if name == "index.m3u8":
            try:
                text = self.app.hls.playlist(sid)
            except RuntimeError as e:
                raise HttpError(500, str(e))
            if text is None:
                raise HttpError(404, "This stream has ended. Press play again.")
            data = text.encode()
            self._start(200, "application/vnd.apple.mpegurl", len(data), {"Cache-Control": "no-store"})
            if not self.head_only:
                self.wfile.write(data)
            return
        p = self.app.hls.segment(sid, name)
        if not p:
            raise HttpError(404, "Not found")
        self._send_file(p, ctype="video/mp2t")

    # ---------------------------------------------------- now playing & movie night

    def playing_report(self):
        b = self._body_json()
        share = self._share(b.get("share"))
        path = files.resolve(share["path"], b.get("path", ""))
        if not os.path.isfile(path):
            raise HttpError(404, "That file isn’t there any more.")
        rel = files.rel_of(share["path"], path)
        k = media.kind(path)
        if k not in ("video", "audio"):
            raise HttpError(400, "Not a video or audio file")
        try:
            pos, dur = float(b.get("pos") or 0), float(b.get("dur") or 0)
        except (TypeError, ValueError):
            pos, dur = 0.0, 0.0
        cover = None
        if k == "audio":
            c = str(b.get("cover") or "")
            if c and media.kind(c) == "image":
                try:
                    files.resolve(share["path"], c)
                    cover = c
                except PathError:
                    cover = None
        client = str(b.get("client", ""))[:40] or self.client_address[0]
        self.app.now.heartbeat(self.user["name"], client, {
            "share": share["name"], "path": rel, "name": os.path.basename(rel), "folder": os.path.dirname(rel),
            "kind": k, "pos": pos, "dur": dur, "paused": bool(b.get("paused")), "cover": cover,
            "device": device_name(self.headers.get("User-Agent", "")).split(", ")[0]})
        self._json({"ok": True, "movie_night": self.app.now.movie_night()})

    def playing_stopped(self):
        b = self._body_json()
        self.app.now.stopped(self.user["name"], str(b.get("client", ""))[:40] or self.client_address[0])
        self._json({"ok": True})

    def now_get(self):
        m = getattr(self.app, "meta", None)
        self._json({"now": [dict({k: v.get(k) for k in ("name", "kind", "user", "device", "pos", "dur", "paused",
                                                       "folder", "share", "path", "cover", "via")},
                                 meta=_meta_brief(m.get(v["share"], v["path"]), path=v["path"] if v["kind"] == "video" else None) if m else None)
                            for v in self.app.now.current()],
                    "movie_night": self.app.now.movie_night()})

    def movienight_set(self):
        b = self._body_json()
        night = self.app.now.set_movie_night(bool(b.get("on")), b.get("hours", 4), by=self.user["name"])
        if not night["on"]:
            self.app.library.rescan()  # catch up on anything that waited
        self._json(night)

    # ---------------------------------------------------- energy

    def energy_get(self):
        self._json(self.app.energy.summary())

    def energy_settings(self):
        from .energy import PRICE_SOURCES
        self._json({"settings": self.app.energy.settings(), "areas": sorted(PRICE_SOURCES)})

    def energy_save(self):
        try:
            self.app.energy.save_settings(self._body_json())
        except ValueError as e:
            raise HttpError(400, str(e))
        self.energy_settings()

    # ---------------------------------------------------- network devices

    def devices_get(self):
        d = self.app.devices
        self._json({"enabled": d.enabled(), "last_scan": d.last_scan, "devices": d.list()})

    def devices_change(self):
        b = self._body_json()
        d, a, mac = self.app.devices, b.get("action"), str(b.get("mac", "")).lower()
        try:
            if a == "known":
                d.update(mac, known=True)
            elif a == "unknown":
                d.update(mac, known=False)
            elif a == "label":
                d.update(mac, label=b.get("label", ""))
            elif a == "forget":
                d.update(mac, forget=True)
            elif a == "all_known":
                d.mark_all_known()
            elif a in ("enable", "disable"):
                d.set_enabled(a == "enable")
            elif a == "scan":
                threading.Thread(target=d.scan, daemon=True).start()
            else:
                raise HttpError(400, "Unknown action")
        except ValueError as e:
            raise HttpError(400, str(e))
        if self.app.alerts and a in ("known", "forget", "all_known", "disable"):
            self.app.alerts.drop("device:" + mac if a in ("known", "forget") else "device:")
        self.devices_get()

    # ---------------------------------------------------- terminal

    def _same_origin(self):
        origin = urllib.parse.urlsplit(self.headers.get("Origin", "")).netloc
        if not origin:
            return False
        hosts = {self.headers.get("Host", "")}
        if self.client_address[0] in ("127.0.0.1", "::1"):
            # A reverse proxy on this machine (e.g. Tailscale's https address) forwards the host.
            hosts.add(self.headers.get("X-Forwarded-Host", ""))
        return origin in hosts

    def terminal_session(self):
        """Upgrade to a WebSocket and attach it to an SSH login on this machine (admins only)."""
        if not terminal.enabled():
            raise HttpError(403, "The terminal is turned off on this server")
        if self.headers.get("Upgrade", "").lower() != "websocket" or not self.headers.get("Sec-WebSocket-Key"):
            raise HttpError(400, "WebSocket required")
        # Browsers send Origin on WebSockets; refuse other websites trying to use your session.
        if not self._same_origin():
            raise HttpError(403, "Terminal requests from other websites are refused")
        user = self._arg("user").strip()
        if not terminal.USER_RE.match(user):
            raise HttpError(400, "Invalid Linux username")
        try:
            cols = min(max(int(self._arg("cols", "80", False)), 10), 500)
            rows = min(max(int(self._arg("rows", "24", False)), 3), 300)
        except ValueError:
            cols, rows = 80, 24
        self.send_response(101)
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", terminal.accept_key(self.headers["Sec-WebSocket-Key"]))
        self.end_headers()
        self.wfile.flush()
        self.headers_sent = True
        self.close_connection = True
        print(f"terminal: Stratum admin '{self.user['name']}' from {self.client_address[0]} "
              f"opened SSH as '{user}'", flush=True)
        try:
            terminal.run(terminal.WebSocket(self.rfile, self.connection), user, cols, rows,
                         self.app.store.dir)
        finally:
            print(f"terminal: session for '{user}' closed", flush=True)

    # ---------------------------------------------------- display panel

    def panel_stats(self):
        store = self.app.store
        if not self.user and not store.panel_check(self.headers.get("X-Stratum-Panel", "")):
            raise HttpError(401, "This display is not paired")
        data = stats.collect(self.app.sampler, store.services(), store.all_shares())
        data["library"] = self.app.library.counts()
        data["version"] = VERSION
        hp = self._health_payload()
        data["alerts"] = [{k: a.get(k) for k in ("key", "severity", "title", "message", "since")} for a in hp["alerts"] if not a.get("dismissed")]
        h = hp["health"] or {}
        data["disk_health"] = [{k: d.get(k) for k in ("device", "model", "status", "life_left", "temp")}
                               for d in (h.get("smart") or {}).get("disks", [])]
        u = h.get("updates") or {}
        data["updates"] = {k: u.get(k) for k in ("auto", "pending", "security", "reboot_required")}
        data["now"] = [dict({k: v.get(k) for k in ("name", "kind", "user", "device", "pos", "dur", "paused", "folder", "via")},
                            meta=_meta_brief(self.app.meta.get(v["share"], v["path"]), overview=True, path=v["path"] if v["kind"] == "video" else None) if getattr(self.app, "meta", None) else None)
                       for v in (self.app.now.current() if self.app.now else [])]
        data["movie_night"] = self.app.now.movie_night() if self.app.now else {"on": False}
        if self.app.energy:
            e = self.app.energy.summary()
            data["energy"] = {k: e[k] for k in ("watts", "measured", "currency", "price_now", "today", "month",
                                                 "prices_today", "hour_now", "cheapest")}
        data["fans"] = [{"label": f["label"], "rpm": f["rpm"]} for f in fans.summary()["fans"] if f["rpm"] is not None]
        if self.app.devices and self.app.devices.enabled():
            devs = self.app.devices.list()
            data["devices"] = {"online": sum(1 for v in devs if v["online"]),
                               "unknown": sum(1 for v in devs if not v.get("known", True))}
        self._json(data)

    def _panel_allowed(self):
        return bool(self.user) or self.app.store.panel_check(self.headers.get("X-Stratum-Panel", ""))

    def panel_movienight(self):
        if not self._panel_allowed():
            raise HttpError(401, "This display is not paired")
        b = self._body_json()
        self._json(self.app.now.set_movie_night(bool(b.get("on")), b.get("hours", 4),
                                                by=self.user["name"] if self.user else "tablet"))

    def panel_thumb(self):
        """Poster for something that is playing right now (the only picture a paired screen may see)."""
        if not self._panel_allowed():
            raise HttpError(401, "This display is not paired")
        try:
            item = self.app.now.current()[int(self._arg("i", "0", False))]
        except (ValueError, IndexError):
            raise HttpError(404, "Nothing playing")
        share = self.app.store.get_share({"name": "", "admin": True, "readonly": True}, item["share"])
        if not share:
            raise HttpError(404, "That folder isn’t shared any more.")
        poster = self.app.meta.poster_path(item["share"], item["path"]) if getattr(self.app, "meta", None) else None
        if poster:
            return self._send_file(poster, ctype="image/jpeg")
        target = item["cover"] if item["kind"] == "audio" and item.get("cover") else item["path"]
        path = files.resolve(share["path"], target)
        k = media.kind(path)
        thumb = media.thumbnail(path, k, self.app.store.cache_dir, cached_only=True) if k in ("video", "image") else None
        if not thumb:
            raise HttpError(404, "No poster")
        self._send_file(thumb, ctype="image/jpeg")

    def panel_pair(self):
        self._body_json()
        code, secret = self.app.store.panel_pair_start(self.client_address[0],
                                                       self.headers.get("User-Agent", ""))
        self._json({"code": code, "secret": secret, "expires_in": 600})

    def panel_pair_status(self):
        status, token = self.app.store.panel_pair_status(self._arg("secret"))
        self._json({"status": status, "token": token})

    def admin_panels(self):
        store = self.app.store
        self._json({"panels": store.list_panels(), "pending": store.panel_pending()})

    def admin_panels_change(self):
        b = self._body_json()
        if b.get("action") == "approve":
            self.app.store.panel_approve(b.get("code", ""), b.get("name", ""))
        elif b.get("action") == "delete":
            self.app.store.delete_panel(str(b.get("id", "")))
        else:
            raise HttpError(400, "Unknown action")
        self.admin_panels()


def _meta_brief(m, overview=False, path=None):
    if not m and path:  # not looked up yet: at least a clean title from the file name
        kind, title, _, episode = parse_name(path)
        m = {"query": title, "episode": episode, "kind": kind}
    if not m or m.get("status") != "ok":
        q = m.get("query") if m else None
        if q and q.isupper():  # from an ALL-CAPS file name: "RUSH HOUR" -> "Rush Hour"
            q = string.capwords(q.lower())
        return {"title": q, "episode": m.get("episode"), "kind": m.get("kind")} if m else None
    out = {k: m.get(k) for k in ("title", "year", "rating", "kind", "episode", "source")}
    out["poster"] = (m.get("poster") or "")[:10] or False  # which one: a new poster gets a new address
    if overview:
        out["overview"] = (m.get("overview") or "")[:400]
    return out


_ext_cache = {"mtime": None, "data": None}


_THEME_CSS = {}


def _theme_colors(theme):
    """The shared theme's colours for the menu over a film on the TV (plain #rrggbb ones; the menu has defaults for the rest)."""
    if not _THEME_CSS:
        try:
            with open(os.path.join(STATIC_DIR, "themes.css"), encoding="utf-8") as f:
                css = f.read()
            for m in re.finditer(r"(?::root|html\[data-theme=(\w+)\])\{([^}]*)\}", css):
                _THEME_CSS.setdefault(m.group(1) or "", m.group(2))
        except OSError:
            _THEME_CSS[""] = ""
    css, base, out = _THEME_CSS.get(theme or "", ""), _THEME_CSS.get("", ""), {}
    for var, name in (("accent", "accent"), ("accent-ink", "ink"), ("panel", "panel"), ("text", "text"), ("dim", "dim")):
        for text in (css, base):
            m = re.search(r"--%s:\s*#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\s*(?:;|$)" % var, text)
            if m:
                h = m.group(1)
                out[name] = "#" + (h if len(h) == 6 else "".join(c * 2 for c in h))
                break
    return out


_SOUNDS = {}


def _click_sounds():
    """The styles and their notes, from the web app's own sound.js: they are written down in one place only."""
    if not _SOUNDS:
        with open(os.path.join(STATIC_DIR, "sound.js"), encoding="utf-8") as f:
            _SOUNDS.update(json.loads(re.search(r"^const SOUNDS = (\{.*?^\});", f.read(), re.S | re.M).group(1)))
    return _SOUNDS


def external_playing(app):
    """Movies the watcher saw being played through the network drive or the TV media server."""
    path = os.path.join(app.store.dir, "external-playing.json")
    try:
        mt = os.stat(path).st_mtime_ns
        if mt != _ext_cache["mtime"]:
            with open(path) as f:
                _ext_cache["data"] = json.load(f)
            _ext_cache["mtime"] = mt
    except (OSError, ValueError):
        return []
    d = _ext_cache["data"] or {}
    now = time.time()
    if now - d.get("t", 0) > 60:  # watcher not running
        return []
    names = {}
    if app.devices:
        for v in app.devices.list():
            names[v["ip"]] = v.get("label") or v.get("name") or ""
    out = []
    for it in d.get("items", []):
        k = media.kind(it["path"])
        if k not in ("video", "audio"):
            continue
        info = media.probe(it["path"]) or {}
        dur = info.get("duration") or 0
        if it.get("max_pos") and it.get("size") and dur:
            pos = min(it["max_pos"] / it["size"] * dur, dur)  # how far the player has read
        else:
            pos = min(now - it["first_seen"], dur or 1e9)      # TV media server: estimate from start time
        client = it.get("client") or ""
        device = names.get(client) or client
        out.append({"share": it["share"], "path": it["rel"], "name": os.path.basename(it["rel"]),
                    "folder": os.path.dirname(it["rel"]), "kind": k, "pos": pos, "dur": dur,
                    "paused": bool(it.get("paused")), "user": "", "via": it["via"],
                    "device": device,
                    "started": it["first_seen"], "external": True})
    return out


def stats_ips():
    """This server's own addresses."""
    return security.own_addresses()


def serve(app, host, port):
    Handler.app = app
    httpd = ThreadingHTTPServer((host, port), Handler)
    httpd.daemon_threads = True
    return httpd
