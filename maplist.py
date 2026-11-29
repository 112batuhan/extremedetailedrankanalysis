"""Map catalog: every map version played in the fetched o!TR matches, with the
skills our classifier labels it as testing (mapclass.py patterns -> skills.py
features, standardised with the model's own means and sds).

    python maplist.py        -> model/maps.json (OFFLINE cache read, no API calls)

build.py writes it too after the "all" dataset. serve.py loads it and answers
    GET /api/maps?q=&skills=jump,flow&tags=&mods=HD,HR&sr_min=&sr_max=&sort=&dir=&offset=&limit=

One entry per (beatmap, mods as played): HD changes what a map tests (the
hd_* skills) without changing its star rating, so NM and HD are separate rows.
"""
import json
import os
from collections import defaultdict

if __name__ == "__main__":
    os.environ.setdefault("OFFLINE", "1")   # before api.py reads it: cache only

import analyze as A
import skills as SK
from api import ROOT, Osu

OUT = ROOT / "model" / "maps.json"
TAGS = ROOT / "data" / "beatmap_tags.json"
MAP_X = 1.0          # a version "tests" a skill when its feature is 1+ sd above a typical score
SHOW = (8, 16, 64, 2, 256, 1024)   # HD HR DT EZ HT FL (NC folds into DT, NF/SD/PF ignored)
NAMES = {8: "HD", 16: "HR", 64: "DT", 2: "EZ", 256: "HT", 1024: "FL"}


def mod_str(mods):
    if mods & 512:
        mods |= 64
    s = "".join(NAMES[b] for b in SHOW if mods & b)
    return s or "NM"


def build_catalog(mapinfo, obs, matches, prof, sk):
    """sk = the "skills" block of a dashboard data file (names, labels, mu, sd)."""
    tags = json.loads(TAGS.read_text(encoding="utf-8")) if TAGS.exists() else {}
    agg = defaultdict(lambda: {"n": 0, "players": set(), "tours": set(), "last": ""})
    for o in obs:
        mi = mapinfo[o[1]]
        if not mi.get("osu"):
            continue
        full = o[9] if len(o) > 9 else mi["dm"]
        a = agg[(mi["osu"], mod_str(full), o[1])]
        a["n"] += 1; a["players"].add(o[0]); a["tours"].add(matches[o[4]]["tour"])
        a["last"] = max(a["last"], (o[6] or "")[:10])
        a["full"] = full
    osu, rows = Osu(), []
    for (osu_id, ms, key), a in agg.items():
        mi = dict(mapinfo[key])
        if mi["title"].startswith("? - ?") or not mi["sr"]:
            bm = osu.get(f"/beatmaps/{osu_id}")   # o!TR had no metadata (OFFLINE: cache only)
            if bm:
                bs = bm.get("beatmapset") or {}
                mi["title"] = f"{bs.get('artist', '?')} - {bs.get('title', '?')} [{bm.get('version', '?')}]"
                mi["sr"] = mi["sr"] or A.sr_guess(bm.get("difficulty_rating") or 0, mi["dm"])
                mi["len"] = mi.get("len") or bm.get("hit_length"); mi["bpm"] = mi.get("bpm") or bm.get("bpm")
        p = prof.get((osu_id, mi["dm"]))
        x, skills = None, []
        if p:
            raw = SK.raw_features(p, mi["dm"], a["full"])
            x = [round((v - m) / s, 2) for v, m, s in zip(raw, sk["mu"], sk["sd"])]
            skills = [sk["names"][k] for k in sorted(range(len(x)), key=lambda k: -x[k]) if x[k] >= MAP_X]
        ct = tags.get(str(osu_id)) or {}
        rows.append({
            "id": osu_id, "mods": ms, "sr": round(mi["sr"] or 0, 2),
            "title": None if mi["title"] in ("? - ? []", "? - ? [?]") else mi["title"],
            "len": mi.get("len") or 0, "bpm": round(mi.get("bpm") or 0, 1),
            "n": a["n"], "players": len(a["players"]), "tours": sorted(a["tours"]), "last": a["last"],
            "skills": skills, "x": x,
            "pattern": p["p"] if p else None,
            "diag": {k: p["d"].get(k) for k in ("ar", "cs", "longest_run", "long_streams", "bursts", "stream_ms")} if p else None,
            "tags": [t for t, _ in sorted(ct.items(), key=lambda kv: -kv[1])],
        })
    rows.sort(key=lambda r: (-r["n"], r["id"]))
    return {"skills": {"names": sk["names"], "labels": sk["labels"], "map_x": MAP_X}, "maps": rows}


def write(cat):
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(cat, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    return OUT


if __name__ == "__main__":
    A.use("all")
    _, _, _, mapinfo, obs, _, matches, _ = A.load()
    prof, _ = SK.map_profiles(mapinfo)
    sk = json.loads((ROOT / "dashboard" / "data.json").read_text(encoding="utf-8"))["model"]["skills"]
    cat = build_catalog(mapinfo, obs, matches, prof, sk)
    p = write(cat)
    print(f"wrote {p}: {len(cat['maps'])} map versions, "
          f"{sum(1 for r in cat['maps'] if r['x'])} with a skill profile")
