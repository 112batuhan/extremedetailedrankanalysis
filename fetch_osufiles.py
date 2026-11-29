"""Step 3d: the .osu beatmap file for every map in the fetched matches, for
pattern analysis (mapclass.py). Plain files from osu.ppy.sh/osu/{id}, cached
under data/cache/osufiles/ and resumable.

Pace: osu! asks for < 1 request/s per client in total. While fetch_attrs.py
is still running (its log has no "done" line yet) this waits 3.5 s between
files so the two together stay under that; afterwards 1.5 s."""
import time

import requests

import analyze as A
from api import ROOT, CACHE

OUT = CACHE / "osufiles"
OUT.mkdir(parents=True, exist_ok=True)
ATTR_LOG = ROOT / "data" / "fetch_attrs.log"


def log(*a):
    print(*a, flush=True)


def interval():
    try:
        return 1.5 if "done" in ATTR_LOG.read_text(encoding="utf-8") else 3.5
    except OSError:
        return 1.5


A.use("all")
_, _, _, mapinfo, obs, *_ = A.load()
# order: the reference pool first, then the most-played maps (most useful for
# checking the grouping early), then the rest
cnt = {}
for o in obs:
    oid = mapinfo[o[1]].get("osu")
    if oid:
        cnt[oid] = cnt.get(oid, 0) + 1
pool = []
for ln in (ROOT / "pools" / "otr26_finals.txt").read_text(encoding="utf-8").splitlines():
    ln = ln.split("#")[0].split()
    if len(ln) >= 2 and ln[1].isdigit():
        pool.append(int(ln[1]))
ids = list(dict.fromkeys(pool + sorted(cnt, key=lambda i: -cnt[i])))
todo = [i for i in ids if not (OUT / f"{i}.osu").exists()]
log(f"{len(ids)} beatmaps, {len(todo)} to download")
s = requests.Session()
s.headers["User-Agent"] = "tr-skill-index/1.0 (beatmap pattern analysis)"
last, fails = 0.0, []
for n, bid in enumerate(todo):
    for attempt in range(4):
        wait = interval() - (time.monotonic() - last)
        if wait > 0:
            time.sleep(wait)
        last = time.monotonic()
        try:
            r = s.get(f"https://osu.ppy.sh/osu/{bid}", timeout=60)
        except requests.RequestException:
            time.sleep(10 * (attempt + 1)); continue
        if r.status_code == 429:
            time.sleep(float(r.headers.get("Retry-After", 60)) + 2); continue
        if r.status_code >= 500:
            time.sleep(10 * (attempt + 1)); continue
        if r.ok and b"[HitObjects]" in r.content:
            (OUT / f"{bid}.osu").write_bytes(r.content)
        else:
            fails.append((bid, r.status_code))
        break
    if n % 100 == 0:
        log(f"osu files {n}/{len(todo)} (interval {interval()}s) fails={len(fails)}")
log("done", len(todo), "fails:", fails[:20], len(fails))
