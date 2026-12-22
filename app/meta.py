"""Movie and series information: title, year, poster, description and rating.

The title and year come from the file name; details come from TMDB (with a free API key set under
Administration) or, without a key, from Wikipedia. Results and posters are cached on disk.
"""

import hashlib
import json
import os
import re
import threading
import time
import urllib.parse
import urllib.request

from .store import JsonFile

UA = "Stratum home server (https://github.com/OfficialTiltedDEV/stratum)"
TAGS = re.compile(
    r"\b(2160p|1080p|720p|576p|480p|4k|uhd|hdr10\+?|hdr|dv|dolby ?vision|blu ?ray|bdrip|brrip|bdremux|remux|"
    r"web ?dl|webrip|web|hdtv|dvdrip|dvd|x26[45]|h ?26[45]|hevc|avc|xvid|divx|aac\d?|ac3|eac3|dts(?: ?hd)?|"
    r"truehd|atmos|ddp?\d?|10bit|8bit|repack|proper|extended|unrated|remastered|imax|internal|multi|"
    r"subs?|nordic|norwegian|swedish|danish|amzn|nf|dsnp|hmax|atvp|yts|rarbg)\b", re.I)
YEAR = re.compile(r"(?:^|[\s(\[])((?:19[2-9]|20[0-4])\d)(?:$|[\s)\]])")
GENERIC = {"movie", "film", "video", "main", "feature", "title", "title t00", "sample"}
EPISODE = re.compile(r"\bS(\d{1,2})\s?E(\d{1,3})\b|\b(\d{1,2})x(\d{2})\b", re.I)


def parse_name(path):
    """'Movies/Batman.Begins.2005.REPACK.1080p.mkv' -> ('movie', 'Batman Begins', 2005, None)."""
    stem = os.path.splitext(os.path.basename(path))[0]
    s = re.sub(r"[._]+", " ", stem)
    s = re.sub(r"\s+", " ", s).strip()
    kind, episode = "movie", None
    m = EPISODE.search(s)
    if m:
        kind = "tv"
        episode = f"S{int(m.group(1) or m.group(3)):02d}E{int(m.group(2) or m.group(4)):02d}"
        title_part = s[:m.start()]
    else:
        title_part = s
    year = None
    years = [y for y in YEAR.finditer(title_part) if y.start(1) > 0]
    if years:  # the last year is the release year ("Blade Runner 2049 (2017)")
        y = years[-1]
        year = int(y.group(1))
        title_part = title_part[:y.start(1)]
    t = TAGS.search(title_part)
    if t and t.start() > 0:
        title_part = title_part[:t.start()]
    title = re.sub(r"[\[\](){}\-–]+$", "", title_part).strip(" -–[](){}")
    title = re.sub(r"\s+", " ", title)
    if len(title) < 2 or title.lower() in GENERIC:  # e.g. "movie.mkv" in a folder named after the film
        parent = os.path.basename(os.path.dirname(path))
        if parent and parent.lower() not in ("movies", "tv", "films", "media", "videos"):
            return parse_name(parent + ".x")
    return kind, title, year, episode


def _get(url, headers=None, timeout=15):
    req = urllib.request.Request(url, headers=dict({"User-Agent": UA, "Accept": "application/json"}, **(headers or {})))
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


class Meta:
    def __init__(self, store, library, paused=lambda: False):
        self.store = store
        self.library = library
        self.paused = paused
        self.lock = threading.Lock()
        self.file = JsonFile(os.path.join(store.dir, "meta.json"), dict)
        self.posters = os.path.join(store.cache_dir, "posters")
        os.makedirs(self.posters, exist_ok=True)
        self.memo = {}  # query -> result, so 20 episodes of a show cost one lookup
        self.wake = threading.Event()

    # -------------------------------------------------------------- settings
    def settings(self):
        m = self.store.config.data.get("meta") or {}
        return {"enabled": m.get("enabled", True), "tmdb_key": m.get("tmdb_key", ""),
                "language": m.get("language", "en-US")}

    def save_settings(self, enabled, tmdb_key, language):
        key = (tmdb_key or "").strip()
        if key and not re.match(r"^[A-Za-z0-9._-]{20,400}$", key):
            raise ValueError("That doesn't look like a TMDB API key or read access token")
        lang = (language or "en-US").strip()
        if not re.match(r"^[a-z]{2}(-[A-Z]{2})?$", lang):
            raise ValueError("Language looks like en-US or nb-NO")
        with self.store.lock:
            self.store.config.data["meta"] = {"enabled": bool(enabled), "tmdb_key": key, "language": lang}
            self.store.config.save()
        self.memo.clear()
        self.retry_all()

    def public_settings(self):
        s = self.settings()
        return {"enabled": s["enabled"], "has_tmdb_key": bool(s["tmdb_key"]), "language": s["language"]}

    # --------------------------------------------------------------- lookups
    def _tmdb(self, kind, title, year):
        s = self.settings()
        key, lang = s["tmdb_key"], s["language"]
        headers, auth = {}, {}
        if key.startswith("eyJ"):
            headers["Authorization"] = "Bearer " + key  # v4 read access token
        else:
            auth["api_key"] = key
        q = {"query": title, "language": lang, "include_adult": "false", **auth}
        if year:
            q["year" if kind == "movie" else "first_air_date_year"] = str(year)
        url = f"https://api.themoviedb.org/3/search/{'movie' if kind == 'movie' else 'tv'}?" + urllib.parse.urlencode(q)
        res = json.loads(_get(url, headers)).get("results") or []
        if not res and year:  # the year in a file name is sometimes off by one
            q.pop("year", None)
            q.pop("first_air_date_year", None)
            url = url.split("?")[0] + "?" + urllib.parse.urlencode(q)
            res = json.loads(_get(url, headers)).get("results") or []
        if not res:
            return None
        r = res[0]
        date = r.get("release_date") or r.get("first_air_date") or ""
        return {"title": r.get("title") or r.get("name"), "year": int(date[:4]) if date[:4].isdigit() else year,
                "overview": r.get("overview") or "", "rating": round(r["vote_average"], 1) if r.get("vote_average") else None,
                "poster_url": f"https://image.tmdb.org/t/p/w342{r['poster_path']}" if r.get("poster_path") else None,
                "source": "TMDB", "link": f"https://www.themoviedb.org/{'movie' if kind == 'movie' else 'tv'}/{r['id']}"}

    def _wikipedia(self, kind, title, year):
        what = "film" if kind == "movie" else "television series"
        q = f'{title} {year or ""} {what}'.strip()
        url = "https://en.wikipedia.org/w/api.php?" + urllib.parse.urlencode(
            {"action": "query", "list": "search", "srsearch": q, "srlimit": "3", "format": "json"})
        hits = json.loads(_get(url)).get("query", {}).get("search", [])
        for h in hits:
            page = urllib.parse.quote(h["title"].replace(" ", "_"), safe="")
            summ = json.loads(_get(f"https://en.wikipedia.org/api/rest_v1/page/summary/{page}"))
            desc = (summ.get("description") or "").lower()
            if "film" not in desc and "series" not in desc and "television" not in desc:
                continue
            m = re.search(r"\b(19[2-9]\d|20[0-4]\d)\b", desc)
            img = (summ.get("thumbnail") or {}).get("source")
            if img:  # ask for a poster-sized image
                img = re.sub(r"/(\d+)px-", "/342px-", img)
            return {"title": re.sub(r"\s*\((\d{4} )?(film|TV series|television series|miniseries)\)$", "", summ.get("title", title)),
                    "year": int(m.group(1)) if m else year, "overview": summ.get("extract") or "", "rating": None,
                    "poster_url": img, "source": "Wikipedia",
                    "link": (summ.get("content_urls") or {}).get("desktop", {}).get("page")}
        return None

    def lookup(self, kind, title, year):
        memo_key = f"{kind}|{title.lower()}|{year}"
        if memo_key in self.memo:
            return self.memo[memo_key]
        s = self.settings()
        res = self._tmdb(kind, title, year) if s["tmdb_key"] else None
        if not res:
            res = self._wikipedia(kind, title, year)
        if res and res.get("poster_url"):
            name = hashlib.sha1(res["poster_url"].encode()).hexdigest() + ".jpg"
            dest = os.path.join(self.posters, name)
            if not os.path.exists(dest):
                data = _get(res["poster_url"], {"Accept": "image/*"}, timeout=20)
                if len(data) > 1000:
                    with open(dest + ".tmp", "wb") as f:
                        f.write(data)
                    os.replace(dest + ".tmp", dest)
            res["poster"] = name if os.path.exists(dest) else None
        self.memo[memo_key] = res
        return res

    # ------------------------------------------------------------ the index
    @staticmethod
    def key(share, path):
        return f"{share}\n{path}"

    def get(self, share, path):
        with self.lock:
            return self.file.data.get(self.key(share, path))

    def all(self):
        with self.lock:
            return dict(self.file.data)

    def poster_path(self, share, path):
        m = self.get(share, path)
        if m and m.get("poster"):
            p = os.path.join(self.posters, m["poster"])
            if os.path.exists(p):
                return p
        return None

    def fix(self, share, path, title, year, kind=None):
        """Look up again with a corrected title and year."""
        k0, t0, y0, ep = parse_name(path)
        kind = kind if kind in ("movie", "tv") else k0
        res = self.lookup(kind, title.strip(), int(year) if year else None)
        self._save(share, path, kind, title.strip(), year, ep, res, manual=True)
        return self.get(share, path)

    def remove(self, share, path):
        """No poster or movie info for this video: show its own picture and don't look it up again."""
        kind, title, year, ep = parse_name(path)
        old = self.get(share, path) or {}
        with self.lock:
            self.file.data[self.key(share, path)] = {
                "kind": old.get("kind") or kind, "query": old.get("query") or title, "query_year": old.get("query_year") or year,
                "episode": old.get("episode") or ep, "t": int(time.time()), "manual": True, "status": "removed"}
            self.file.save()
        return self.get(share, path)

    def _save(self, share, path, kind, title, year, episode, res, manual=False, error=None):
        entry = {"kind": kind, "query": title, "query_year": year, "episode": episode, "t": int(time.time()),
                 "manual": manual, "status": "ok" if res else ("error" if error else "none")}
        if error:
            entry["error"] = str(error)[:200]
        if res:
            entry.update({k: res.get(k) for k in ("title", "year", "overview", "rating", "poster", "source", "link")})
        with self.lock:
            self.file.data[self.key(share, path)] = entry
            self.file.save()

    def retry_all(self):
        with self.lock:
            for v in self.file.data.values():
                if v.get("status") != "ok" and not v.get("manual"):
                    v["t"] = 0
            self.file.save()
        self.wake.set()

    def pending(self):
        now = time.time()
        with self.lock:
            data = self.file.data
            out = []
            for it in self.library.get("video", self.store.all_shares()):
                e = data.get(self.key(it["share"], it["path"]))
                if not e or (e["status"] == "error" and now - e["t"] > 3600) or (e["status"] == "none" and e["t"] == 0):
                    out.append(it)
            return out

    def run(self):
        time.sleep(40)
        while True:
            if self.settings()["enabled"] and not self.paused():
                for it in self.pending()[:40]:
                    kind, title, year, ep = parse_name(it["path"])
                    try:
                        res = self.lookup(kind, title, year) if title else None
                        self._save(it["share"], it["path"], kind, title, year, ep, res)
                    except Exception as e:  # offline, rate-limited...
                        self._save(it["share"], it["path"], kind, title, year, ep, None, error=e)
                    time.sleep(1.2)  # be polite to the free services
            self.wake.wait(300)
            self.wake.clear()
