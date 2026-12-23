"""Safe file access inside shares. Every path from the browser goes through resolve()."""

import hashlib
import os
import secrets
import shutil
import threading
import time

from . import media


class PathError(Exception):
    def __init__(self, code, msg):
        super().__init__(msg)
        self.code = code
        self.msg = msg


def resolve(base, rel):
    """Map a share-relative path to a real path, refusing anything outside the share
    (including through symlinks)."""
    base = os.path.realpath(base)
    rel = (rel or "").replace("\\", "/").strip("/")
    if "\0" in rel:
        raise PathError(400, "Bad path")
    target = os.path.realpath(os.path.join(base, rel))
    if target != base and not target.startswith(base + os.sep):
        raise PathError(403, "That path is outside the share")
    return target


def rel_of(base, path):
    r = os.path.relpath(path, os.path.realpath(base))
    return "" if r == "." else r.replace(os.sep, "/")


def check_name(name):
    if (not isinstance(name, str) or not name.strip() or name in (".", "..") or len(name) > 255
            or any(c in name for c in "/\\\0")):
        raise PathError(400, f"Invalid name: {name!r}")
    return name


def entry(path, name):
    st = os.stat(path)
    is_dir = os.path.isdir(path)
    return {"name": name, "dir": is_dir, "size": 0 if is_dir else st.st_size,
            "mtime": int(st.st_mtime), "kind": "dir" if is_dir else media.kind(name)}


# Folders the system or Windows keeps on a disk: not yours, can't (or shouldn't) be deleted.
SYSTEM_DIRS = {"lost+found", "System Volume Information", "$RECYCLE.BIN"}


def listdir(path):
    out = []
    try:
        names = os.listdir(path)
    except PermissionError:
        raise PathError(403, "The server has no permission to read this folder")
    for name in names:
        if name.startswith(".stratum-") or name in SYSTEM_DIRS:
            continue
        try:
            out.append(entry(os.path.join(path, name), name))
        except OSError:
            continue  # broken symlink, vanished file...
    out.sort(key=lambda e: (not e["dir"], e["name"].lower()))
    return out


def search(base, start, query, limit=300):
    q = query.lower()
    out = []
    for root, dirs, fnames in os.walk(start):
        dirs[:] = [d for d in dirs if not d.startswith(".") and d not in SYSTEM_DIRS]
        for name in dirs + fnames:
            if q in name.lower():
                p = os.path.join(root, name)
                try:
                    e = entry(p, name)
                except OSError:
                    continue
                e["path"] = rel_of(base, p)
                out.append(e)
                if len(out) >= limit:
                    return out
    return out


def unique_path(directory, name):
    stem, ext = os.path.splitext(name)
    candidate, n = os.path.join(directory, name), 1
    while os.path.lexists(candidate):
        candidate = os.path.join(directory, f"{stem} ({n}){ext}")
        n += 1
    return candidate


def receive_upload(base, folder, name, stream, length):
    """Write `length` bytes from `stream` into the share. `name` may contain sub-folders
    (folder uploads). Returns the share-relative path that was written."""
    parts = [check_name(p) for p in name.replace("\\", "/").split("/") if p]
    if not parts:
        raise PathError(400, "Missing file name")
    directory = resolve(base, "/".join([folder] + parts[:-1]))
    os.makedirs(directory, exist_ok=True)
    if shutil.disk_usage(directory).free < length + 64 * 1024 * 1024:
        raise PathError(507, "Not enough free space on the disk")
    tmp = os.path.join(directory, f".stratum-upload-{secrets.token_hex(6)}")
    remaining = length
    try:
        with open(tmp, "wb") as f:
            while remaining > 0:
                chunk = stream.read(min(1024 * 1024, remaining))
                if not chunk:
                    raise PathError(400, "Upload was cut off")
                f.write(chunk)
                remaining -= len(chunk)
        dest = unique_path(directory, parts[-1])
        os.replace(tmp, dest)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    return rel_of(base, dest)


def delete(path):
    if os.path.basename(path.rstrip("/")) == "lost+found":
        raise PathError(403, "lost+found belongs to the disk itself (Linux uses it to repair files after a crash). "
                             "It’s empty, takes no space and can’t be deleted.")
    try:
        if os.path.isdir(path) and not os.path.islink(path):
            shutil.rmtree(path)
        else:
            os.unlink(path)
    except PermissionError as e:
        bad = e.filename or path
        inside = os.path.relpath(bad, os.path.dirname(path.rstrip("/"))) if bad else ""
        raise PathError(403, f"No permission to delete “{inside}”: it belongs to another user. "
                             "An admin can fix it on the Disks page: press … and choose Fix permissions.")


def walk_files(path):
    """All files under path (or path itself), for zipping."""
    if not os.path.isdir(path):
        yield path
        return
    for root, dirs, fnames in os.walk(path):
        dirs[:] = sorted(d for d in dirs if not d.startswith(".stratum-"))
        for f in sorted(fnames):
            if not f.startswith(".stratum-"):
                yield os.path.join(root, f)


# ------------------------------------------------------- resumable uploads
#
# Big files (movies) are sent in pieces. Pieces collect in <share>/.stratum-uploads/<key>.part,
# where the key comes from who is uploading what, where, and its size. If the connection drops,
# the browser asks how much arrived and carries on from there, even after a page reload.

UPLOAD_DIR = ".stratum-uploads"
_upload_locks = {}
_upload_locks_guard = threading.Lock()


def _upload_paths(base, folder, name, user, total):
    parts = [check_name(p) for p in name.replace("\\", "/").split("/") if p]
    if not parts:
        raise PathError(400, "Missing file name")
    directory = resolve(base, "/".join([folder] + parts[:-1]))
    key = hashlib.sha256(f"{user}\n{folder}\n{'/'.join(parts)}\n{total}".encode()).hexdigest()[:40]
    updir = os.path.join(os.path.realpath(base), UPLOAD_DIR)
    return directory, parts[-1], updir, os.path.join(updir, key + ".part")


def upload_status(base, folder, name, user, total):
    _, _, _, part = _upload_paths(base, folder, name, user, total)
    try:
        return os.path.getsize(part)
    except OSError:
        return 0


def receive_chunk(base, folder, name, user, total, offset, stream, length):
    """Append one piece. Returns {"received": n, "done": bool, "path": rel-when-done}."""
    if total < 0 or offset < 0 or length < 0 or offset + length > total:
        raise PathError(400, "Bad upload range")
    directory, fname, updir, part = _upload_paths(base, folder, name, user, total)
    with _upload_locks_guard:
        lock = _upload_locks.setdefault(part, threading.Lock())
    if not lock.acquire(blocking=False):
        raise PathError(409, "This file is already being uploaded")
    try:
        os.makedirs(updir, exist_ok=True)
        have = os.path.getsize(part) if os.path.exists(part) else 0
        if offset != have:
            raise PathError(409, f"Expected offset {have}")
        if offset == 0 and shutil.disk_usage(updir).free < total + 64 * 1024 * 1024:
            raise PathError(507, "Not enough free space on the disk for this file")
        received = have
        with open(part, "ab") as f:
            remaining = length
            while remaining > 0:
                chunk = stream.read(min(1024 * 1024, remaining))
                if not chunk:
                    break  # connection dropped: keep what arrived, the browser resumes
                f.write(chunk)
                remaining -= len(chunk)
                received += len(chunk)
        if received < offset + length:
            raise PathError(400, "Upload was cut off")
        if received < total:
            return {"received": received, "done": False}
        os.makedirs(directory, exist_ok=True)
        dest = unique_path(directory, fname)
        try:
            os.replace(part, dest)
        except OSError:
            shutil.move(part, dest)  # destination is on another disk
        return {"received": received, "done": True, "path": rel_of(base, dest)}
    finally:
        lock.release()
        with _upload_locks_guard:
            _upload_locks.pop(part, None)


def cleanup_uploads(base, max_age=3 * 86400):
    """Throw away unfinished uploads nobody has touched for a few days."""
    updir = os.path.join(base, UPLOAD_DIR)
    try:
        names = os.listdir(updir)
    except OSError:
        return
    now = time.time()
    for n in names:
        p = os.path.join(updir, n)
        try:
            if now - os.path.getmtime(p) > max_age:
                os.unlink(p)
        except OSError:
            pass
