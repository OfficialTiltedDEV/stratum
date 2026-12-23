"""Status light: the CPU cooler's LED shows how the server is doing.

    all good   -> green, breathing slowly
    warning    -> yellow, solid
    critical   -> red, flashing fast

Two halves:
  * the web app (unprivileged) decides what to show and writes light-state.json every few seconds;
  * `stratum.py lights` (root, needs the USB device) reads it and drives the light with liquidctl.

Only colours are changed: pump and fan speeds are left to the cooler. The cooler's own
overheat warning (red when the liquid gets too hot) stays on.
"""
import json
import os
import threading
import time

STATE_FILE = "light-state.json"
STATUS_FILE = "light-status.json"
DEFAULTS = {"enabled": True, "night": "dim"}  # night: what to do during movie night: normal | dim | off
NIGHT_MODES = ("normal", "dim", "off")
TEST_STATES = ("ok", "warn", "crit")

GREEN, GREEN_LOW = [0, 255, 0], [0, 22, 0]
YELLOW = [255, 190, 0]
RED = [255, 0, 0]
BLACK = [0, 0, 0]


def _write_json(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(data, f)
    os.replace(tmp, path)


def _read_json(path):
    try:
        with open(path) as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def settings(store):
    s = dict(DEFAULTS)
    s.update(store.config.data.get("lights") or {})
    return s


# ------------------------------------------------------------------ web side

class Publisher:
    """Runs in the web app: works out what the light should show and writes it down."""

    def __init__(self, store, alerts, now):
        self.store, self.alerts, self.now = store, alerts, now
        self.test = None  # (state, until)

    def set_test(self, state, seconds=15):
        self.test = (state, time.time() + seconds)
        self.publish()

    def current(self):
        if self.test and time.time() < self.test[1]:
            return self.test[0], True
        active, _ = self.alerts.active() if self.alerts else ([], [])
        live = [a for a in active if not a.get("dismissed")]  # dismissed = you've seen it: back to green
        if any(a["severity"] == "crit" for a in live):
            return "crit", False
        if any(a["severity"] == "warn" for a in live):
            return "warn", False
        return "ok", False

    def publish(self):
        state, testing = self.current()
        s = settings(self.store)
        _write_json(os.path.join(self.store.dir, STATE_FILE), {
            "t": time.time(), "state": state, "testing": testing, "enabled": bool(s["enabled"]),
            "night": bool(self.now and self.now.is_movie_night()), "night_mode": s["night"]})

    def run(self):
        while True:
            try:
                self.publish()
            except Exception as e:  # never take the web app down over a light
                print("lights:", e, flush=True)
            time.sleep(3)


def status(data_dir):
    st = _read_json(os.path.join(data_dir, STATUS_FILE)) or {}
    if st and time.time() - st.get("t", 0) > 30:
        st = {"error": "the light service isn’t running (sudo systemctl status stratum-lights)"}
    return st


# ------------------------------------------------------------------ root side

def pattern(want):
    """What to show for a published state: one of ok / ok-dim / warn / warn-dim / crit / off."""
    if not want or time.time() - want.get("t", 0) > 60:
        return "warn"  # the web app stopped telling us anything: that is worth a look
    if not want.get("enabled", True):
        return "off"
    state = want.get("state", "ok")
    if want.get("night") and not want.get("testing") and state != "crit":
        mode = want.get("night_mode", "dim")
        if mode == "off":
            return "off"
        if mode == "dim":
            return state + "-dim"
    return state


class Light:
    def __init__(self, data_dir):
        self.data_dir = data_dir
        self.dev = None
        self.name = None
        self.shown = None
        self.shown_at = 0
        self.blink_on = False
        self.error = None

    # -- device
    def connect(self):
        try:
            from liquidctl import find_liquidctl_devices
            from liquidctl.driver import asetek
        except ImportError:
            raise RuntimeError("liquidctl isn’t installed (sudo apt install liquidctl)")
        for d in find_liquidctl_devices():
            if isinstance(d, asetek._ModernBase690Lc):  # Corsair H80i GT / H100i GTX / H110i GTX / v2, EVGA CLC...
                d.connect()
                d.initialize()
                self.dev, self.name = d, d.description
                self.shown = None
                return
            try:
                d.disconnect()
            except Exception:
                pass
        raise RuntimeError("no supported light found (supported: Corsair Hydro H80i GT / H100i GTX / H110i GTX / "
                           "H80i v2 / H100i v2 / H115i, EVGA CLC and other Asetek 690LC coolers)")

    def disconnect(self):
        if self.dev:
            try:
                self.dev.disconnect()
            except Exception:
                pass
        self.dev = None

    def _color(self, mode, colors, **kw):
        self.dev.set_color("logo", mode, colors, **kw)

    # -- patterns
    def show(self, p):
        if p == "ok":
            self._color("fading", [GREEN, GREEN_LOW], time_per_color=3)       # slow breathing
        elif p == "ok-dim":
            self._color("fading", [[0, 40, 0], [0, 4, 0]], time_per_color=4)
        elif p == "warn":
            self._color("fixed", [YELLOW])
        elif p == "warn-dim":
            self._color("fixed", [[60, 44, 0]])
        elif p == "off":
            self._color("fixed", [BLACK])  # not "blackout": keeps the cooler's own overheat warning working
        # "crit" is flashed by tick(): the cooler's own blinking is at most once a second

    def tick(self, p):
        """Called a few times a second."""
        if p == "crit":
            self.blink_on = not self.blink_on
            self._color("fixed", [RED if self.blink_on else BLACK])
            self.shown = p
            return
        # re-apply now and then too, in case the cooler lost its settings (unplugged, woke from sleep)
        if p != self.shown or time.time() - self.shown_at > 300:
            self.show(p)
            self.shown, self.shown_at = p, time.time()

    def write_status(self, p):
        try:
            _write_json(os.path.join(self.data_dir, STATUS_FILE),
                        {"t": time.time(), "device": self.name, "showing": p if self.dev else None, "error": self.error})
        except OSError:
            pass

    def run(self):
        last_status = 0
        while True:
            want = _read_json(os.path.join(self.data_dir, STATE_FILE))
            p = pattern(want)
            try:
                if not self.dev:
                    self.connect()
                    self.error = None
                    print(f"lights: using {self.name}", flush=True)
                self.tick(p)
            except Exception as e:
                msg = str(e) or e.__class__.__name__
                if msg != self.error:
                    print("lights:", msg, flush=True)
                self.error = msg
                self.disconnect()
                if time.time() - last_status > 2:
                    self.write_status(p)
                    last_status = time.time()
                time.sleep(15)
                continue
            if time.time() - last_status > 5:
                self.write_status(p)
                last_status = time.time()
            time.sleep(0.25 if p == "crit" else 1)
