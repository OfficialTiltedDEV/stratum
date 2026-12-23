#!/usr/bin/env python3
"""Stratum - home server dashboard, NAS and media streaming for any Linux distribution.

Start the server:
    python3 stratum.py [serve] [--host 0.0.0.0] [--port 8088] [--data DIR]

Manage accounts (works while the server is running):
    python3 stratum.py adduser NAME [--admin] [--readonly]
    python3 stratum.py passwd NAME
    python3 stratum.py deluser NAME
    python3 stratum.py users
"""

import argparse
import getpass
import os
import sys
import threading

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import time  # noqa: E402

from app import VERSION, files, health, media, web  # noqa: E402
from app.alerts import Alerts  # noqa: E402
from app.devices import Devices  # noqa: E402
from app.energy import Energy  # noqa: E402
from app.hls import HlsManager  # noqa: E402
from app.meta import Meta  # noqa: E402
from app.nowplaying import NowPlaying  # noqa: E402
from app.stats import Sampler  # noqa: E402
from app.store import Store, StoreError  # noqa: E402


def ask_password(args):
    if args.password_stdin:
        return sys.stdin.readline().rstrip("\n")
    while True:
        a = getpass.getpass("Password: ")
        if a == getpass.getpass("Repeat password: "):
            return a
        print("The passwords don't match. Try again.")


def main():
    ap = argparse.ArgumentParser(prog="stratum", description="Stratum home server")
    ap.add_argument("--data", default=os.environ.get("STRATUM_DATA", os.path.join(HERE, "data")),
                    help="folder for settings, accounts and caches")
    sub = ap.add_subparsers(dest="cmd")

    s = sub.add_parser("serve", help="run the server (default)")
    for p in (ap, s):
        p.add_argument("--host", default=os.environ.get("STRATUM_HOST", "0.0.0.0"))
        p.add_argument("--port", type=int, default=int(os.environ.get("STRATUM_PORT", "8088")))

    a = sub.add_parser("adduser", help="create an account")
    a.add_argument("name")
    a.add_argument("--admin", action="store_true", help="can manage users and shares")
    a.add_argument("--readonly", action="store_true", help="can't upload, rename or delete")
    a.add_argument("--password-stdin", action="store_true")
    p = sub.add_parser("passwd", help="set a new password")
    p.add_argument("name")
    p.add_argument("--password-stdin", action="store_true")
    d = sub.add_parser("deluser", help="delete an account")
    d.add_argument("name")
    sub.add_parser("users", help="list accounts")
    u = sub.add_parser("unblock", help="let a blocked address in again (all of them without an address)")
    u.add_argument("ip", nargs="?")
    sub.add_parser("collect", help="(root) refresh disk health and update status")
    sub.add_parser("actions", help="(root) run actions requested from the web page")
    sub.add_parser("watch", help="(root) notice playback through the network drive and TV media server")
    sub.add_parser("fans", help="(root) apply the fan settings chosen in the web page")
    sub.add_parser("lights", help="(root) show the server's status on the CPU cooler's light")

    args = ap.parse_args()
    if args.cmd == "fans":
        from app import fans
        fans.Controller(args.data).run()
        return
    if args.cmd == "lights":
        from app import lights
        lights.Light(args.data).run()
        return
    if args.cmd == "watch":
        from app import watcher
        watcher.run(args.data)
        return
    if args.cmd in ("collect", "actions"):
        # Root helpers: no accounts or settings needed, just the data folder.
        os.makedirs(args.data, exist_ok=True)
        if args.cmd == "collect":
            health.collect(args.data)
        else:
            health.run_actions(args.data)
        return
    store = Store(args.data)

    try:
        if args.cmd == "adduser":
            store.add_user(args.name, ask_password(args), args.admin, args.readonly)
            print(f"Created {'admin ' if args.admin else ''}account '{args.name}'.")
            return
        if args.cmd == "passwd":
            if not store.get_user(args.name):
                sys.exit(f"No account called '{args.name}'.")
            store.update_user(args.name, password=ask_password(args))
            print("Password changed.")
            return
        if args.cmd == "deluser":
            store.delete_user(args.name)
            print(f"Deleted '{args.name}'.")
            return
        if args.cmd == "unblock":
            from app.security import Security
            sec = Security(store)
            ips = [args.ip] if args.ip else [b["ip"] for b in sec.blocks()]
            done = [ip for ip in ips if sec.unblock(ip, "terminal")]
            health.request_action(store.dir, "firewall")
            print("Unblocked: " + ", ".join(done) if done else "Nothing was blocked.")
            return
        if args.cmd == "users":
            for u in store.list_users():
                flags = [f for f, on in (("admin", u["admin"]), ("read-only", u["readonly"])) if on]
                print(u["name"], f"({', '.join(flags)})" if flags else "")
            return
    except StoreError as e:
        sys.exit(str(e))

    store.keep_sessions()
    sampler = Sampler()
    threading.Thread(target=sampler.run, daemon=True).start()
    library = media.Library(store)
    threading.Thread(target=library.run, daemon=True).start()

    def janitor():
        while True:
            for share in store.all_shares():
                files.cleanup_uploads(share["path"])
            time.sleep(3600)
    threading.Thread(target=janitor, daemon=True).start()

    now = NowPlaying()
    library.paused = now.is_movie_night
    devices = Devices(store)
    threading.Thread(target=devices.run, daemon=True).start()
    energy = Energy(store, sampler)
    threading.Thread(target=energy.run, daemon=True).start()
    alerts = Alerts(store, sampler, devices, now)
    threading.Thread(target=alerts.run, daemon=True).start()
    def find_hw():
        # graphics drivers (NVIDIA above all) can finish loading after Stratum starts at boot: look again later
        for wait in (0, 30, 90, 300):
            time.sleep(wait)
            if media.detect_hw().get("nvenc") or media.HW.get("vaapi"):
                return
    threading.Thread(target=find_hw, daemon=True).start()

    hls = HlsManager(store.cache_dir)
    meta = Meta(store, library, paused=now.is_movie_night)
    threading.Thread(target=meta.run, daemon=True).start()
    app = web.App(store, sampler, library, alerts, energy, devices, now, hls)
    alerts.security = app.security
    from app import players
    app.players = players.Players(store)
    from app import lights
    app.lights = lights.Publisher(store, alerts, now)
    threading.Thread(target=app.lights.run, daemon=True).start()
    from app import history
    app.history = history.History(store, sampler, energy)
    threading.Thread(target=app.history.run, daemon=True).start()
    app.meta = meta
    now.external_source = lambda: web.external_playing(app) + app.players.now_items()
    busy = lambda: now.is_movie_night() or bool(now.current())
    threading.Thread(target=media.fill_stills, args=(library, store, busy), daemon=True).start()
    httpd = web.serve(app, args.host, args.port)
    print(f"Stratum {VERSION} on http://{args.host}:{args.port}  (data: {store.dir})", flush=True)
    if not media.FFMPEG:
        print("ffmpeg not found: no thumbnails, and MKV/AVI/HEVC videos won't play in the browser.",
              flush=True)
    if not store.has_users():
        print(f"No accounts yet. Create one with:  {sys.argv[0]} adduser NAME --admin", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
