"""Disks: list them, and (as root, through the helper) set up, attach or detach them.

Safety rules, enforced here in the root helper no matter what the web page asked for:
- never touch the disk the system runs from, or anything that is mounted or in use;
- the disk must still be the same physical disk (serial number and size) as when it was chosen;
- only these operations exist: format (whole disk, one ext4 partition), attach (keep files),
  detach (unmount safely). Everything is logged.
"""

import json
import os
import pwd
import re
import shutil
import subprocess
import time

DISKS_ROOT = "/srv/stratum/disks"
FSTAB = "/etc/fstab"
NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _-]{0,31}$")
SYSTEM_MOUNTS = ("/", "/boot", "/boot/efi", "/efi", "/usr", "/var", "/home", "[SWAP]")
ATTACHABLE = ("ext4", "ext3", "ext2", "xfs", "btrfs", "ntfs", "exfat", "vfat")


def _run(cmd, inp=None, timeout=600):
    r = subprocess.run(cmd, input=inp, capture_output=True, text=True, timeout=timeout)
    return r.returncode, (r.stdout + r.stderr).strip()


def _must(cmd, inp=None, timeout=600):
    code, out = _run(cmd, inp, timeout)
    if code != 0:
        raise RuntimeError(f"{' '.join(cmd)} failed: {out[-300:]}")
    return out


# --------------------------------------------------------------- inventory

def _lsblk():
    cols = "NAME,PATH,SIZE,MODEL,SERIAL,TYPE,FSTYPE,LABEL,UUID,MOUNTPOINTS,RM,TRAN,ROTA,FSUSED,FSSIZE"
    code, out = _run(["lsblk", "-J", "-b", "-o", cols])
    if code != 0:  # older util-linux: MOUNTPOINT (single)
        code, out = _run(["lsblk", "-J", "-b", "-o", cols.replace("MOUNTPOINTS", "MOUNTPOINT")])
    return json.loads(out).get("blockdevices", []) if code == 0 else []


def _mounts(node):
    m = node.get("mountpoints")
    if m is None:
        m = [node.get("mountpoint")]
    return [x for x in m if x]


def _walk(node):
    yield node
    for c in node.get("children") or []:
        yield from _walk(c)


def _num(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def inventory():
    """Whole disks with their partitions, each marked with what Stratum may do with it."""
    out = []
    for d in _lsblk():
        name = d.get("name") or ""
        if name.startswith("loop"):
            if not os.environ.get("STRATUM_TEST_LOOP"):  # loop devices only in the test suite
                continue
        elif d.get("type") != "disk" or name.startswith(("zram", "ram", "sr")):
            continue
        size = _num(d.get("size")) or 0
        if size < 1 << 30:  # under 1 GB: not a storage disk
            continue
        nodes = list(_walk(d))
        mounts = [m for n in nodes for m in _mounts(n)]
        parts = []
        for n in nodes[1:]:
            if n.get("type") not in ("part", "md", "raid1", "lvm", "crypt"):
                continue
            parts.append({"name": n["name"], "path": n["path"], "size": _num(n.get("size")),
                          "fstype": n.get("fstype"), "label": n.get("label"), "uuid": n.get("uuid"),
                          "mounts": _mounts(n), "used": _num(n.get("fsused")), "fssize": _num(n.get("fssize"))})
        system = any(m in SYSTEM_MOUNTS or m.startswith(("/boot", "/usr")) for m in mounts) or \
            any(n.get("fstype") == "swap" and _mounts(n) for n in nodes)
        stratum = [m for m in mounts if m.startswith(DISKS_ROOT + "/")]
        has_data = bool(d.get("fstype")) or any(p["fstype"] for p in parts)
        if system:
            state = "system"
        elif stratum:
            state = "stratum"
        elif mounts:
            state = "mounted"
        elif has_data:
            state = "has_data"
        else:
            state = "empty"
        out.append({
            "name": d["name"], "path": d["path"], "size": size, "model": (d.get("model") or "").strip() or "Unknown disk",
            "serial": (d.get("serial") or "").strip(), "removable": bool(d.get("rm")), "bus": d.get("tran") or "",
            "rotational": bool(d.get("rota")), "fstype": d.get("fstype"), "parts": parts, "mounts": mounts,
            "state": state, "can_format": state in ("empty", "has_data"),
            "attachable": ([p for p in parts if p["fstype"] in ATTACHABLE and not p["mounts"]] or
                           # a file system straight on the disk, without partitions (some USB drives)
                           ([{"name": d["name"], "path": d["path"], "size": size, "fstype": d.get("fstype"),
                              "label": d.get("label"), "uuid": d.get("uuid"), "mounts": [], "used": None, "fssize": None}]
                            if d.get("fstype") in ATTACHABLE and not parts else [])) if state == "has_data" else [],
        })
    return out


# ---------------------------------------------------------------- helpers

def _owner():
    try:
        pw = pwd.getpwnam("stratum")
        return pw.pw_uid, pw.pw_gid
    except KeyError:
        return 0, 0


def _slug(name):
    s = re.sub(r"[^a-z0-9-]+", "-", name.lower()).strip("-") or "disk"
    path, n = os.path.join(DISKS_ROOT, s), 2
    while os.path.exists(path) and os.listdir(path):
        path = os.path.join(DISKS_ROOT, f"{s}-{n}")
        n += 1
    return path


def _find(dev_path):
    for d in inventory():
        if d["path"] == dev_path:
            return d
    return None


def _same_disk(d, req):
    return d and d["size"] == req.get("size") and (d["serial"] or "") == (req.get("serial") or "")


def _fstab_add(uuid, mountpoint, fstype, options):
    line = f"UUID={uuid} {mountpoint} {fstype} {options} 0 {2 if fstype.startswith('ext') else 0}  # added by Stratum\n"
    with open(FSTAB) as f:
        content = f.read()
    if mountpoint in [l.split()[1] for l in content.splitlines() if l.strip() and not l.startswith("#") and len(l.split()) > 1]:
        raise RuntimeError(f"{mountpoint} is already in /etc/fstab")
    shutil.copy2(FSTAB, FSTAB + ".stratum-backup")
    with open(FSTAB, "a") as f:
        if not content.endswith("\n"):
            f.write("\n")
        f.write(line)


def _fstab_uuid(mountpoint):
    """The UUID that /etc/fstab already attaches at this mount point, or None if it isn't listed."""
    with open(FSTAB) as f:
        for l in f:
            p = l.split()
            if l.strip() and not l.lstrip().startswith("#") and len(p) > 1 and p[1] == mountpoint:
                return p[0][5:] if p[0].startswith("UUID=") else p[0]
    return None


def _fstab_remove(mountpoint):
    with open(FSTAB) as f:
        lines = f.readlines()
    keep = [l for l in lines if not (l.split()[1:2] == [mountpoint] and "added by Stratum" in l)]
    if len(keep) != len(lines):
        shutil.copy2(FSTAB, FSTAB + ".stratum-backup")
        with open(FSTAB + ".tmp", "w") as f:
            f.writelines(keep)
        os.replace(FSTAB + ".tmp", FSTAB)


def _config_edit(data_dir, fn):
    path = os.path.join(data_dir, "config.json")
    with open(path) as f:
        cfg = json.load(f)
    fn(cfg)
    st = os.stat(path)
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(cfg, f, indent=2)
    os.chown(tmp, st.st_uid, st.st_gid)
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)


def _add_share(data_dir, name, path, media):
    added = []

    def edit(cfg):
        if any(os.path.realpath(s.get("path", "")) == os.path.realpath(path) for s in cfg.get("shares", [])):
            return  # already shared (a disk attached again): keep the share as it is
        added.append(True)
        names = {s["name"].lower() for s in cfg.get("shares", [])}
        n, i = name, 2
        while n.lower() in names:
            n, i = f"{name} {i}", i + 1
        cfg.setdefault("shares", []).append({"name": n, "path": path, "readonly": False, "media": bool(media), "allow": []})
    _config_edit(data_dir, edit)
    return bool(added)


def _remove_shares_under(data_dir, mountpoint):
    removed = []

    def edit(cfg):
        keep = []
        for s in cfg.get("shares", []):
            if s["path"] == mountpoint or s["path"].startswith(mountpoint + "/"):
                removed.append(s["name"])
            else:
                keep.append(s)
        cfg["shares"] = keep
    _config_edit(data_dir, edit)
    return removed


def refresh_sharing(data_dir, log):
    """Keep the Windows network drive (Samba) and TV media server (DLNA) in step with the shares."""
    with open(os.path.join(data_dir, "config.json")) as f:
        shares = json.load(f).get("shares", [])
    if os.path.exists("/etc/samba/stratum.conf"):
        lines = ["# Generated by Stratum from its shares. Updated automatically when disks are added or removed.\n"]
        for s in shares:
            lines += [f"[{s['name'].replace(']', '')}]", f"   path = {s['path']}",
                      f"   valid users = {' '.join(s.get('allow') or []) or '@stratum-smb'}",
                      f"   read only = {'yes' if s.get('readonly') else 'no'}", "   browseable = yes",
                      "   force user = stratum", "   force group = stratum", "   create mask = 0664",
                      "   directory mask = 0775", "   veto files = /.stratum-*/", "   delete veto files = yes", ""]
        with open("/etc/samba/stratum.conf", "w") as f:
            f.write("\n".join(lines))
        for svc in ("smbd", "smb"):
            if _run(["systemctl", "reload-or-restart", svc])[0] == 0:
                log.append("Updated the Windows network drive (Samba) shares.")
                break
    try:
        dlna = open("/etc/minidlna.conf").read()
    except OSError:
        dlna = ""
    if "Generated by Stratum" in dlna and os.path.exists("/opt/stratum/setup-dlna.sh"):
        code, out = _run(["sh", "/opt/stratum/setup-dlna.sh"], timeout=300)
        log.append("Updated the TV media server (DLNA)." if code == 0 else f"Couldn’t update DLNA: {out[-200:]}")


# -------------------------------------------------------------- operations

def format_disk(req, data_dir, log):
    d = _find(req.get("device", ""))
    if not _same_disk(d, req):
        raise RuntimeError("That disk is not there any more, or it’s a different disk now. Nothing was changed.")
    if not d["can_format"]:
        raise RuntimeError(f"{d['path']} is in use or is the system disk. Nothing was changed.")
    name = req.get("name", "")
    if not NAME_RE.match(name):
        raise RuntimeError("Invalid name")
    dev = d["path"]
    log.append(f"Erasing {dev} ({d['model']}, {d['size'] // 10**9} GB) and creating one partition")
    for p in reversed(d["parts"]):
        _run(["wipefs", "-a", p["path"]])
    _must(["wipefs", "-a", dev])
    _must(["sfdisk", "--wipe", "always", "--wipe-partitions", "always", dev], "label: gpt\n,,L\n")
    _run(["udevadm", "settle"])
    time.sleep(1)
    part = dev + ("p1" if dev[-1].isdigit() else "1")
    for _ in range(20):
        if os.path.exists(part):
            break
        _run(["partx", "-u", dev])
        time.sleep(0.5)
    else:
        raise RuntimeError(f"The new partition {part} didn’t appear. The disk now has an empty partition table; "
                           "unplug and replug it (or restart the server) and try again.")
    label = re.sub(r"[^A-Za-z0-9_-]", "", name)[:16] or "stratum"
    log.append(f"Creating the ext4 file system on {part} (label {label})")
    _must(["mkfs.ext4", "-F", "-q", "-L", label, "-m", "1", part], timeout=3600)
    uuid = _must(["blkid", "-s", "UUID", "-o", "value", part]).strip()
    _mount_and_share(uuid, part, "ext4", name, bool(req.get("media")), data_dir, log, fresh=True)


def attach(req, data_dir, log):
    d = _find(req.get("device", ""))
    if not _same_disk(d, req):
        raise RuntimeError("That disk is not there any more, or it’s a different disk now. Nothing was changed.")
    part = next((p for p in d["attachable"] if p["path"] == req.get("part")), None)
    if not part:
        raise RuntimeError("That partition can’t be attached (unknown file system, or already in use).")
    name = req.get("name", "")
    if not NAME_RE.match(name):
        raise RuntimeError("Invalid name")
    log.append(f"Attaching {part['path']} ({part['fstype']}) and keeping its files")
    _mount_and_share(part["uuid"], part["path"], part["fstype"], name, bool(req.get("media")), data_dir, log, fresh=False)


def _mount_and_share(uuid, part, fstype, name, media, data_dir, log, fresh):
    uid, gid = _owner()
    mnt = _slug(name)
    os.makedirs(mnt, exist_ok=True)
    opts = "defaults,nofail,x-systemd.device-timeout=10s"
    mtype = fstype
    if fstype == "ntfs":
        mtype = "ntfs3"
        opts += f",uid={uid},gid={gid},umask=002"
    elif fstype in ("exfat", "vfat"):
        opts += f",uid={uid},gid={gid},umask=002"
    known = _fstab_uuid(mnt)
    again = known is not None and known.lower() == str(uuid).lower()
    if known is not None and not again:
        raise RuntimeError(f"The name '{name}' is already used by another disk ({mnt}). "
                           "Choose a different name, or detach that disk first. Nothing was changed.")
    if again:
        log.append("This disk was attached before (it is already listed for start-up): attaching it again")
    else:
        _fstab_add(uuid, mnt, mtype, opts)
    try:
        if not os.path.ismount(mnt):
            _must(["mount", mnt])
    except RuntimeError:
        if not again:
            _fstab_remove(mnt)
        raise
    if fstype.startswith("ext") or fstype in ("xfs", "btrfs"):
        os.chown(mnt, uid, gid)
        os.chmod(mnt, 0o775)
    if fresh:
        lf = os.path.join(mnt, "lost+found")
        for sub in (["Movies", "TV", "Music", "Photos"] if media else []):
            p = os.path.join(mnt, sub)
            os.makedirs(p, exist_ok=True)
            os.chown(p, uid, gid)
        if os.path.isdir(lf):
            os.chmod(lf, 0o700)
    log.append(f"Mounted at {mnt}; it will be attached automatically at every start-up")
    if _add_share(data_dir, name, mnt, media):
        log.append(f"Added the share '{name}'" + (" (media: appears in Videos, Music and Photos)" if media else ""))
    else:
        log.append(f"Its share was already there: your files are back where they were")
    refresh_sharing(data_dir, log)


def detach(req, data_dir, log):
    mnt = os.path.realpath(req.get("mount", ""))
    if not mnt.startswith(DISKS_ROOT + "/") or not os.path.ismount(mnt):
        raise RuntimeError("That isn’t a disk Stratum attached.")
    _run(["sync"])
    code, out = _run(["umount", mnt])
    if code != 0:
        raise RuntimeError("The disk is busy (a file may be open or a movie playing). Stop that and try again. " + out[-160:])
    _fstab_remove(mnt)
    removed = _remove_shares_under(data_dir, mnt)
    try:
        os.rmdir(mnt)
    except OSError:
        pass
    log.append(f"Unmounted {mnt}. It’s safe to unplug the disk now.")
    if removed:
        log.append("Removed share(s): " + ", ".join(removed))
    refresh_sharing(data_dir, log)


OPS = {"format": format_disk, "attach": attach, "detach": detach}
