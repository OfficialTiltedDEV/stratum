"""The Cleaner: what fills the shares, duplicate files, films in two versions, and leftovers.

Nothing is ever deleted by the scan. When duplicates are deleted, each one is first compared
byte for byte with the copy that stays.
"""

import hashlib
import os
import re
import threading
import time

from . import files, media
from .meta import parse_name

MIN_DUP = 1024 * 1024
SAMPLE = 256 * 1024
EXTRA = re.compile(r"\b(sample|trailer|cd ?\d|disc ?\d|disk ?\d|part ?\d|extras?|featurette|behind the scenes|deleted)\b", re.I)
JUNK_EXT = (".part", ".crdownload", ".partial", ".!ut", ".tmp")
JUNK_NAMES = {".ds_store", "thumbs.db", "desktop.ini"}
QUALITY = re.compile(r"\b(2160p|4k|1080p|720p|576p|480p)\b", re.I)


def _is_junk(name, age):
    low = name.lower()
    return low in JUNK_NAMES or low.startswith("._") or (low.endswith(JUNK_EXT) and age > 86400)


def fingerprint(path, size):
    """Size plus the start, middle and end of the file: quick even for a 50 GB film."""
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for pos in sorted({0, max(0, size // 2 - SAMPLE // 2), max(0, size - SAMPLE)}):
            f.seek(pos)
            h.update(f.read(SAMPLE))
    return h.digest()


def same_content(a, b, tick=lambda n: None):
    with open(a, "rb") as fa, open(b, "rb") as fb:
        while True:
            x, y = fa.read(4 << 20), fb.read(4 << 20)
            if x != y:
                return False
            if not x:
                return True
            tick(len(x))


class Cleaner:
    def __init__(self, store, library=None):
        self.store = store
        self.library = library
        self.lock = threading.Lock()
        self.state = {"state": "idle"}     # idle | scanning | done | failed
        self.job = None                    # the running or last deletion
        self.result = None
        self.index = {}                    # (share, path) -> (size, mtime_ns), for everything offered

    def status(self):
        with self.lock:
            return {"scan": dict(self.state), "job": dict(self.job) if self.job else None, "result": self.result}

    def start_scan(self):
        with self.lock:
            if self.state["state"] == "scanning":
                return
            self.state = {"state": "scanning", "files": 0, "step": "Looking through your files", "started": int(time.time())}
        threading.Thread(target=self._scan_safe, daemon=True).start()

    def _scan_safe(self):
        try:
            self._scan()
            with self.lock:
                self.state = {"state": "done", "time": int(time.time())}
        except Exception as e:
            print(f"cleaner: scan failed: {e!r}", flush=True)
            with self.lock:
                self.state = {"state": "failed", "error": str(e)}

    def _walk(self):
        """Every regular file once, even when one share lies inside another."""
        seen = set()
        for s in sorted(self.store.all_shares(), key=lambda s: -len(os.path.realpath(s["path"]))):
            base = os.path.realpath(s["path"])
            stack = [base]
            while stack:
                d = stack.pop()
                try:
                    st = os.stat(d)
                    if (st.st_dev, st.st_ino) in seen:
                        continue
                    seen.add((st.st_dev, st.st_ino))
                    entries = list(os.scandir(d))
                except OSError:
                    continue
                for e in entries:
                    try:
                        if e.is_symlink() or e.name.startswith(".stratum-"):
                            continue
                        if e.is_dir():
                            if e.name not in files.SYSTEM_DIRS:
                                stack.append(e.path)
                        elif e.is_file():
                            yield s, files.rel_of(base, e.path), e.path, e.stat(follow_symlinks=False)
                    except OSError:
                        continue

    def _scan(self):
        now, n = time.time(), 0
        by_size, big, junk, films, folders, shares, index = {}, [], [], {}, {}, {}, {}
        inodes = set()

        def item(s, rel, st):
            index[(s["name"], rel)] = (st.st_size, st.st_mtime_ns)
            return {"share": s["name"], "path": rel, "size": st.st_size, "mtime": int(st.st_mtime),
                    "locked": bool(s.get("readonly"))}

        for s, rel, full, st in self._walk():
            n += 1
            if n % 500 == 0:
                self.state["files"] = n
            if st.st_nlink > 1:  # two names for one file: deleting one frees nothing
                if (st.st_dev, st.st_ino) in inodes:
                    continue
                inodes.add((st.st_dev, st.st_ino))
            share = shares.setdefault(s["name"], {"name": s["name"], "size": 0, "files": 0})
            share["size"] += st.st_size
            share["files"] += 1
            top = rel.split("/")[:2] if rel.count("/") >= 2 else rel.split("/")[:1] if "/" in rel else None
            if top:
                k = (s["name"], "/".join(top))
                folders[k] = folders.get(k, 0) + st.st_size
            name = os.path.basename(rel)
            if _is_junk(name, now - st.st_mtime):
                junk.append((s, rel, st))
                continue
            if st.st_size >= MIN_DUP:
                by_size.setdefault(st.st_size, []).append((s, rel, full, st))
            if st.st_size >= 50 * MIN_DUP:
                big.append((s, rel, st))
                if media.kind(name) == "video" and not EXTRA.search(re.sub(r"[._-]+", " ", rel)):
                    _, title, year, episode = parse_name(rel)
                    if title and (year or episode):
                        films.setdefault((title.lower(), year if not episode else None, episode), []).append((s, rel, st, title))
        self.state.update(files=n, step="Comparing files of the same size")

        dups, dup_paths = [], {}
        for size, group in by_size.items():
            if len(group) < 2:
                continue
            prints = {}
            for g in group:
                try:
                    prints.setdefault(fingerprint(g[2], size), []).append(g)
                except OSError:
                    continue
            for same in prints.values():
                if len(same) > 1:
                    # suggest keeping the tidiest copy: not "(1)" or "copy", then the oldest
                    same.sort(key=lambda g: (bool(re.search(r"\(\d+\)|\bcopy\b|\bkopi\b", g[1], re.I)), g[3].st_mtime, len(g[1])))
                    dups.append({"size": size, "waste": size * (len(same) - 1), "files": [item(g[0], g[1], g[3]) for g in same]})
                    for g in same:
                        dup_paths[(g[0]["name"], g[1])] = len(dups)
        versions = []
        for (_, year, episode), group in films.items():
            # exact copies are already listed as duplicates
            if len(group) < 2 or len({dup_paths.get((g[0]["name"], g[1]), g[1]) for g in group}) < 2:
                continue
            group.sort(key=lambda g: -g[2].st_size)
            versions.append({"title": group[0][3], "year": year, "episode": episode, "waste": sum(g[2].st_size for g in group[1:]),
                             "files": [dict(item(g[0], g[1], g[2]), quality=(QUALITY.search(g[1]) or [""])[0]) for g in group]})
        dups.sort(key=lambda d: -d["waste"])
        versions.sort(key=lambda d: -d["waste"])
        big.sort(key=lambda g: -g[2].st_size)
        result = {
            "files": n, "shares": sorted(shares.values(), key=lambda x: -x["size"]),
            "folders": [{"share": k[0], "path": k[1], "size": v} for k, v in sorted(folders.items(), key=lambda x: -x[1])[:15]],
            "biggest": [item(*g) for g in big[:40]],
            "duplicates": dups[:200], "duplicates_waste": sum(d["waste"] for d in dups),
            "versions": versions[:100],
            "junk": [item(*g) for g in junk[:500]], "junk_size": sum(g[2].st_size for g in junk)}
        with self.lock:
            self.index, self.result = index, result

    # ------------------------------------------------------------ deleting

    def start_delete(self, wanted, share_of):
        """wanted: [{"share", "path", "keep": {"share", "path"} or None}]; share_of(name) checks access."""
        todo, gone = [], {(str(w.get("share")), str(w.get("path"))) for w in wanted}
        with self.lock:
            index = self.index
            if self.job and self.job["state"] == "running":
                raise files.PathError(409, "Another clean-up is still running")
        # when every copy of a duplicate is chosen, one must stay
        for group in (self.result or {}).get("duplicates", []):
            if all((f["share"], f["path"]) in gone for f in group["files"]):
                raise files.PathError(400, f"Every copy of {group['files'][0]['path']} is selected. Leave at least one.")

        def full(share, rel):
            if (share, rel) not in index:
                raise files.PathError(400, "The list is out of date. Scan again.")
            base = os.path.realpath(share_of(share)["path"])
            parent = files.resolve(base, os.path.dirname(rel))
            return os.path.join(parent, files.check_name(os.path.basename(rel)))

        for w in wanted:
            key = (str(w.get("share")), str(w.get("path")))
            keep = w.get("keep")
            if keep:
                kkey = (str(keep.get("share")), str(keep.get("path")))
                if kkey in gone:
                    raise files.PathError(400, "The copy to keep is also selected")
                keep = full(*kkey)
            todo.append((key, full(*key), keep))
        with self.lock:
            self.job = {"state": "running", "total": len(todo), "done": 0, "freed": 0, "errors": [], "step": ""}
        threading.Thread(target=self._delete, args=(todo, index), daemon=True).start()

    def _delete(self, todo, index):
        job, removed = self.job, set()
        for key, path, keep in todo:
            name = os.path.basename(path)
            try:
                st = os.lstat(path)
                if (st.st_size, st.st_mtime_ns) != index[key]:
                    raise RuntimeError("changed since the scan, so it was kept")
                if keep:
                    job["step"] = f"Checking {name} against the copy that stays"
                    if os.path.samefile(path, keep) or os.path.islink(keep):
                        raise RuntimeError("is the same file as the copy to keep")
                    if not same_content(path, keep):
                        raise RuntimeError("is not completely equal to the other copy, so it was kept")
                job["step"] = f"Deleting {name}"
                os.unlink(path)
                job["freed"] += st.st_size
                removed.add(key)
            except PermissionError:
                job["errors"].append(f"{name}: no permission. Open Disks, press … and choose Fix permissions, then try again.")
            except FileNotFoundError:
                removed.add(key)
            except (OSError, RuntimeError) as e:
                job["errors"].append(f"{name}: {e}")
            job["done"] += 1
        with self.lock:
            self._forget(removed)
            job["state"], job["step"], job["time"] = "done", "", int(time.time())
        if self.library and removed:
            self.library.rescan()

    def _forget(self, removed):
        r = self.result
        if not r:
            return
        left = lambda items: [f for f in items if (f["share"], f["path"]) not in removed]
        new = dict(r, biggest=left(r["biggest"]), junk=left(r["junk"]))
        for k in ("duplicates", "versions"):
            new[k] = []
            for g in r[k]:
                fs = left(g["files"])
                if len(fs) > 1:
                    new[k].append(dict(g, files=fs, waste=sum(f["size"] for f in fs) - max(f["size"] for f in fs)))
        new["duplicates_waste"] = sum(g["waste"] for g in new["duplicates"])
        new["junk_size"] = sum(f["size"] for f in new["junk"])
        self.result = new
