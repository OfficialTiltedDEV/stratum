"""Disk health (SMART) and system update status.

Reading SMART data and running updates needs root, which the Stratum service deliberately does
not have. So `stratum.py collect` and `stratum.py actions` run as root from small systemd units
(see install.sh) and write their results to health.json in the data folder; the service only reads
that file.
"""

import glob
import json
import os
import pwd
import shutil
import re
import subprocess
import time

HEALTH_FILE = "health.json"
ACTIONS_DIR = "actions"
ACTION_LOG = "actions.log"


# ------------------------------------------------------------------ helpers

def _run(cmd, timeout=60):
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        return r.returncode, r.stdout, r.stderr
    except (OSError, subprocess.TimeoutExpired) as e:
        return -1, "", str(e)


def _write_for_service(data_dir, name, text):
    """Write a file in the data folder that the 'stratum' account can read."""
    path = os.path.join(data_dir, name)
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        f.write(text)
    try:
        pw = pwd.getpwnam("stratum")
        os.chown(tmp, pw.pw_uid, pw.pw_gid)
    except (KeyError, PermissionError):
        pass
    os.chmod(tmp, 0o640)
    os.replace(tmp, path)


# --------------------------------------------------------------------- SMART

def _attr(table, *ids):
    for a in table:
        if a.get("id") in ids:
            return a
    return None


def _disk_summary(d):
    """Turn `smartctl --json -a` output into a short, readable summary with a verdict."""
    dev = d.get("device", {}).get("name", "?")
    out = {
        "device": dev,
        "model": d.get("model_name") or d.get("model_family") or "Unknown disk",
        "capacity": (d.get("user_capacity") or {}).get("bytes"),
        "type": "nvme" if "nvme_smart_health_information_log" in d else
                ("ssd" if d.get("rotation_rate") == 0 else "hdd" if d.get("rotation_rate") else "disk"),
        "smart": None, "temp": (d.get("temperature") or {}).get("current"),
        "hours": (d.get("power_on_time") or {}).get("hours"),
        "life_left": None, "reallocated": None, "pending": None, "uncorrectable": None,
        "media_errors": None, "status": "unknown", "reasons": [],
    }
    st = d.get("smart_status")
    if isinstance(st, dict) and "passed" in st:
        out["smart"] = bool(st["passed"])

    table = (d.get("ata_smart_attributes") or {}).get("table") or []
    def raw(a):
        # Many disks (Hitachi, Seagate, ...) pack several counters into one 48-bit raw value; smartctl's
        # text then reads e.g. "1 (0 1)" while the number is 65537. The first number of the text is the count.
        if not a:
            return None
        r = a.get("raw") or {}
        m = re.match(r"\s*(\d+)", str(r.get("string") or ""))
        if m:
            return int(m.group(1))
        v = r.get("value")
        return v & 0xFFFF if isinstance(v, int) and v > 0xFFFFFFFF else v
    out["reallocated"] = raw(_attr(table, 5))
    out["pending"] = raw(_attr(table, 197))
    out["uncorrectable"] = raw(_attr(table, 198))
    wear = _attr(table, 177, 231, 233, 202)  # Samsung wear-leveling, SSD life left, media wearout
    if wear and isinstance(wear.get("value"), int) and 0 <= wear["value"] <= 100:
        out["life_left"] = wear["value"]

    nv = d.get("nvme_smart_health_information_log")
    if nv:
        if isinstance(nv.get("percentage_used"), int):
            out["life_left"] = max(0, 100 - nv["percentage_used"])
        out["media_errors"] = nv.get("media_errors")
        if nv.get("critical_warning"):
            out["reasons"].append("the drive reports a critical warning")
        if out["temp"] is None:
            out["temp"] = nv.get("temperature")

    # verdict
    fail, warn = [], []
    if out["smart"] is False:
        fail.append("SMART overall health check FAILED")
    if nv and nv.get("critical_warning"):
        fail.append("NVMe critical warning")
    for key, one, many in (("reallocated", "bad sector replaced", "bad sectors replaced"),
                           ("pending", "sector waiting to be replaced", "sectors waiting to be replaced"),
                           ("uncorrectable", "unreadable sector", "unreadable sectors"),
                           ("media_errors", "media error", "media errors")):
        if isinstance(out[key], int) and out[key] > 0:
            warn.append(f"{out[key]} {one if out[key] == 1 else many}")
    if isinstance(out["life_left"], int) and out["life_left"] <= 10:
        warn.append(f"only {out['life_left']}% of its rated life left")
    hot = 55 if out["type"] == "hdd" else 70
    if isinstance(out["temp"], (int, float)) and out["temp"] >= hot:
        warn.append(f"running hot ({out['temp']}°C)")
    out["reasons"] = fail + warn
    if fail:
        out["status"] = "fail"
    elif warn:
        out["status"] = "warn"
    elif out["smart"] is not None or out["life_left"] is not None:
        out["status"] = "ok"
    return out


def smart_disks():
    smartctl = shutil.which("smartctl") or ("/usr/sbin/smartctl" if os.path.exists("/usr/sbin/smartctl") else None)
    if not smartctl:
        return {"available": False, "reason": "smartmontools is not installed", "disks": []}
    code, out, err = _run([smartctl, "--scan-open", "--json"], 30)
    try:
        devices = json.loads(out or "{}").get("devices", [])
    except ValueError:
        devices = []
    disks = []
    for dv in devices:
        args = [smartctl, "--json", "-a", dv["name"]]
        if dv.get("type") and dv["type"] not in ("ata", "nvme", "scsi", "sat"):
            args[2:2] = ["-d", dv["type"]]
        code, out, err = _run(args, 60)
        try:
            data = json.loads(out)
        except ValueError:
            continue
        if not data.get("model_name") and not data.get("smart_status") and not data.get("nvme_smart_health_information_log"):
            continue  # not a real disk (or SMART not supported, e.g. a virtual or USB disk)
        disks.append(_disk_summary(data))
    return {"available": True, "reason": "" if disks else "no disks report SMART data", "disks": disks}


# ------------------------------------------------------------------- updates

def updates():
    info = {"supported": False, "auto": None, "pending": None, "security": None, "packages": [],
            "last_auto_run": None, "last_install": None, "reboot_required": False, "reboot_pkgs": []}
    if os.path.exists("/run/reboot-required"):
        info["reboot_required"] = True
        try:
            info["reboot_pkgs"] = open("/run/reboot-required.pkgs").read().split()[:20]
        except OSError:
            pass
    if not shutil.which("apt-get"):
        info["manager"] = next((m for m in ("dnf", "pacman", "zypper") if shutil.which(m)), "unknown")
        return info
    info["supported"] = True
    info["manager"] = "apt"
    auto = False
    for f in glob.glob("/etc/apt/apt.conf.d/*"):
        try:
            txt = open(f).read()
        except OSError:
            continue
        if 'Unattended-Upgrade "1"' in txt or "Unattended-Upgrade \"1\";" in txt:
            auto = True
    info["auto"] = auto and bool(shutil.which("unattended-upgrade"))
    code, out, err = _run(["apt-get", "-s", "-o", "Debug::NoLocking=1", "dist-upgrade"], 120)
    if code == 0:
        lines = [l for l in out.splitlines() if l.startswith("Inst ")]
        info["pending"] = len(lines)
        info["security"] = sum(1 for l in lines if "security" in l.lower())
        info["packages"] = [l.split()[1] for l in lines][:40]
    for path, key in (("/var/log/unattended-upgrades/unattended-upgrades.log", "last_auto_run"),
                      ("/var/log/apt/history.log", "last_install")):
        try:
            info[key] = int(os.path.getmtime(path))
        except OSError:
            pass
    return info


def _security(data_dir):
    from . import security
    try:
        return security.collect(data_dir)
    except Exception as e:  # never let this stop the disk health check
        return {"error": str(e)}


def collect(data_dir):
    from . import storage
    try:
        disks = storage.inventory()
    except Exception as e:
        disks = {"error": str(e)}
    data = {"collected_at": int(time.time()), "smart": smart_disks(), "updates": updates(), "storage": disks,
            "security": _security(data_dir)}
    _write_for_service(data_dir, HEALTH_FILE, json.dumps(data, indent=1))
    return data


# ------------------------------------------------------------------- actions
# The web app asks for an action by creating a file in <data>/actions/. A systemd path unit
# notices it and runs `stratum.py actions` as root, which does only these fixed jobs.

ACTIONS = ("refresh", "update", "reboot", "fans-detect", "fix-permissions", "firewall", "clean-system")
SAFE_ROOT = "/srv/stratum"  # fix-permissions never touches anything outside this folder


def request_action(data_dir, name):
    if name not in ACTIONS:
        raise ValueError("unknown action")
    d = os.path.join(data_dir, ACTIONS_DIR)
    os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, name), "w") as f:
        f.write(str(int(time.time())))


STORAGE_STATUS = "storage-status.json"


def request_storage(data_dir, req):
    """Queue a disk operation for the root helper (it re-checks everything before acting)."""
    d = os.path.join(data_dir, ACTIONS_DIR)
    os.makedirs(d, exist_ok=True)
    req = dict(req, id=f"{int(time.time())}-{os.getpid()}", requested=int(time.time()))
    tmp = os.path.join(d, ".storage.tmp")
    with open(tmp, "w") as f:
        json.dump(req, f)
    os.replace(tmp, os.path.join(d, f"storage-{req['id']}.json"))
    _status(data_dir, {"id": req["id"], "op": req.get("op"), "state": "queued", "log": [], "time": int(time.time())})
    return req["id"]


def request_app(data_dir, op, app, **extra):
    """Queue an app store job for the root helper (it only knows the apps in apps.CATALOG)."""
    d = os.path.join(data_dir, ACTIONS_DIR)
    os.makedirs(d, exist_ok=True)
    req = dict(extra, op=op, app=app, id=f"{time.time():.3f}", requested=int(time.time()))
    tmp = os.path.join(d, f".apps-{req['id']}.tmp")
    with open(tmp, "w") as f:
        json.dump(req, f)
    # one status file at most: asking twice doesn't help
    os.replace(tmp, os.path.join(d, "apps-status.json" if op == "status" else f"apps-{req['id']}.json"))
    return req["id"]


def app_jobs(data_dir):
    """Waiting app store jobs: [{"id", "op", "app"}]."""
    out = []
    for p in sorted(glob.glob(os.path.join(data_dir, ACTIONS_DIR, "apps-[0-9]*.json"))):
        try:
            with open(p) as f:
                r = json.load(f)
            out.append({k: r.get(k) for k in ("id", "op", "app")})
        except (OSError, ValueError):
            pass
    return out


def _run_apps(data_dir):
    from . import apps
    ran = False
    while True:
        found = sorted(glob.glob(os.path.join(data_dir, ACTIONS_DIR, "apps-*.json")))
        if not found:
            return ran
        ran = True
        try:
            with open(found[0]) as f:
                req = json.load(f)
        except (OSError, ValueError):
            req = None
        os.unlink(found[0])
        if isinstance(req, dict):
            job = apps.run(req, data_dir, lambda text: _write_for_service(data_dir, apps.STATUS, text))
            if job:
                print(f"apps: {job['op']} {job['app']}: {job['state']}: {' | '.join(job['log'])}", flush=True)


def _status(data_dir, st):
    _write_for_service(data_dir, STORAGE_STATUS, json.dumps(st))


def storage_status(data_dir):
    try:
        with open(os.path.join(data_dir, STORAGE_STATUS)) as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def _run_storage(data_dir, path):
    from . import storage
    try:
        with open(path) as f:
            req = json.load(f)
    finally:
        os.unlink(path)
    log = []
    st = {"id": req.get("id"), "op": req.get("op"), "state": "running", "log": log, "time": int(time.time())}
    _status(data_dir, st)
    op = storage.OPS.get(req.get("op"))
    try:
        if not op:
            raise RuntimeError("Unknown disk operation")
        if time.time() - req.get("requested", 0) > 600:
            raise RuntimeError("This request is more than 10 minutes old. Nothing was changed; please try again.")
        op(req, data_dir, log)
        st["state"] = "done"
    except Exception as e:
        st["state"] = "failed"
        log.append(str(e))
    st["time"] = int(time.time())
    _status(data_dir, st)
    stamp = time.strftime("%Y-%m-%d %H:%M:%S")
    try:
        with open(os.path.join(data_dir, "storage.log"), "a") as f:
            f.write(f"[{stamp}] {req.get('op')} {req.get('device') or req.get('mount')} by {req.get('by')}: "
                    f"{st['state']}: {' | '.join(log)}\n")
    except OSError:
        pass


def fix_permissions(data_dir, log, safe_root=None, owner="stratum"):
    """Give the service user every file and folder in the shares, so it can rename and delete them.
    Only shares inside SAFE_ROOT are touched; symlinks are not followed."""
    safe_root = os.path.realpath(safe_root or SAFE_ROOT)
    try:
        with open(os.path.join(data_dir, "config.json")) as f:
            shares = json.load(f).get("shares", [])
        pw = pwd.getpwnam(owner)
    except (OSError, ValueError, KeyError) as e:
        log.append(f"Can’t fix permissions: {e}")
        return
    uid, gid = pw.pw_uid, pw.pw_gid
    for sh in shares:
        real = os.path.realpath(sh.get("path", ""))
        if not real or not (real == safe_root or real.startswith(safe_root + os.sep)):
            log.append(f"Skipped '{sh.get('name')}' ({real}): only folders inside {safe_root} are changed")
            continue
        if not os.path.isdir(real):
            log.append(f"Skipped “{sh.get('name')}”: {real} isn’t there (disk not attached?)")
            continue
        changed = failed = 0
        for root, dirs, files_ in os.walk(real):
            dirs[:] = [d for d in dirs if d != "lost+found"]
            for path, is_dir in [(root, True)] + [(os.path.join(root, n), False) for n in files_] + \
                                [(os.path.join(root, n), True) for n in dirs if os.path.islink(os.path.join(root, n))]:
                try:
                    st = os.lstat(path)
                    if st.st_uid != uid or st.st_gid != gid:
                        os.lchown(path, uid, gid)
                        changed += 1
                    if not os.path.islink(path):
                        want = st.st_mode | (0o770 if is_dir else 0o660)
                        if (st.st_mode & 0o7777) != (want & 0o7777):
                            os.chmod(path, want & 0o7777)
                except OSError:
                    failed += 1
        log.append(f"'{sh.get('name')}' ({real}): {changed} item(s) handed to Stratum" +
                   (f", {failed} couldn’t be changed (this disk’s file system may not store owners)" if failed else ""))


def clean_system(log, stamp):
    """Free space on the system disk: only things that Linux can fetch or make again."""
    log.append(f"[{stamp()}] Cleaning up the system disk")
    before = shutil.disk_usage("/").free
    env = dict(os.environ, DEBIAN_FRONTEND="noninteractive")
    for what, cmd in (("Downloaded update files", ["apt-get", "clean"]),
                      ("Old system logs (200 MB kept)", ["journalctl", "--vacuum-size=200M"]),
                      ("Unused leftovers from app updates", ["docker", "image", "prune", "-f"])):
        if not shutil.which(cmd[0]):
            continue
        try:
            r = subprocess.run(cmd, capture_output=True, text=True, timeout=600, env=env)
            log.append(f"{what}: {'done' if r.returncode == 0 else 'failed: ' + r.stderr.strip()[-200:]}")
        except (OSError, subprocess.TimeoutExpired) as e:
            log.append(f"{what}: failed: {e}")
    log.append(f"[{stamp()}] Freed {max(0, shutil.disk_usage('/').free - before) / 1e6:.0f} MB")


def run_actions(data_dir):
    d = os.path.join(data_dir, ACTIONS_DIR)
    did_storage = False
    for f in sorted(glob.glob(os.path.join(d, "storage-*.json"))):
        _run_storage(data_dir, f)
        did_storage = True
    did_apps = _run_apps(data_dir)
    wanted = []
    for name in ACTIONS:
        p = os.path.join(d, name)
        if os.path.exists(p):
            os.unlink(p)
            wanted.append(name)
    if wanted == ["firewall"] and not did_storage:
        from . import security
        security.firewall(data_dir)  # at once; the slower disk checks aren't needed for this
        return
    if not wanted:
        if did_apps and not did_storage:
            return
        collect(data_dir)  # refresh the disk list after any disk operation
        return
    log = []
    stamp = lambda: time.strftime("%Y-%m-%d %H:%M:%S")
    if "fans-detect" in wanted:
        from . import fans
        log.append(f"[{stamp()}] Looking for fan sensors")
        try:
            fans.detect(log)
        except Exception as e:
            log.append(f"Fan detection failed: {e}")
    if "fix-permissions" in wanted:
        log.append(f"[{stamp()}] Fixing permissions in the shares")
        fix_permissions(data_dir, log)
        log.append(f"[{stamp()}] Done")
    if "clean-system" in wanted:
        clean_system(log, stamp)
    if "update" in wanted:
        log.append(f"[{stamp()}] Installing updates")
        if shutil.which("apt-get"):
            env = dict(os.environ, DEBIAN_FRONTEND="noninteractive")
            for cmd in (["apt-get", "update", "-q"],
                        ["unattended-upgrade", "-v"] if shutil.which("unattended-upgrade") else
                        ["apt-get", "-y", "-q", "-o", "Dpkg::Options::=--force-confold", "upgrade"]):
                try:
                    r = subprocess.run(cmd, capture_output=True, text=True, timeout=3600, env=env)
                    log.append(f"$ {' '.join(cmd)}  (exit {r.returncode})")
                    log.extend((r.stdout + r.stderr).strip().splitlines()[-40:])
                except (OSError, subprocess.TimeoutExpired) as e:
                    log.append(f"$ {' '.join(cmd)}  failed: {e}")
        else:
            log.append("Automatic installs are only supported on Debian/Ubuntu (apt) for now.")
        log.append(f"[{stamp()}] Done")
    collect(data_dir)
    if log:
        _write_for_service(data_dir, ACTION_LOG, "\n".join(log) + "\n")
    if "reboot" in wanted:
        _write_for_service(data_dir, ACTION_LOG, f"[{stamp()}] Restarting the server…\n")
        subprocess.run(["systemctl", "reboot"])


# ------------------------------------------------------------ service reader

_cache = {"mtime": None, "data": None}


def load(data_dir):
    path = os.path.join(data_dir, HEALTH_FILE)
    try:
        m = os.stat(path).st_mtime_ns
    except OSError:
        return None
    if m != _cache["mtime"]:
        try:
            with open(path) as f:
                _cache["data"] = json.load(f)
            _cache["mtime"] = m
        except (OSError, ValueError):
            return _cache["data"]
    return _cache["data"]


def action_log(data_dir):
    try:
        with open(os.path.join(data_dir, ACTION_LOG)) as f:
            return f.read()[-6000:]
    except OSError:
        return ""
