"""Sanity check of the map grouping (mapclass.py): the most typical played
maps for each pattern category, and the OTR26 finals pool with its tags."""
import re

import numpy as np

import analyze as A
import mapclass as C
import skills as SK
from api import ROOT


def title(oid):
    t = (C.FILES / f"{oid}.osu").read_text(encoding="utf-8", errors="replace")
    g = lambda k: (re.search(rf"^{k}:(.*)$", t, re.M) or [None, "?"])[1].strip()
    return f"{g('Artist')} - {g('Title')} [{g('Version')}]"


def mods_name(dm):
    return "DT" if dm & 64 else "HR" if dm & 16 else "EZ" if dm & 2 else "HT" if dm & 256 else "NM"


def main():
    players, tgt, pinfo, mapinfo, obs, st, matches, _ = A.load()
    prof, scales = SK.map_profiles(mapinfo)
    cnt = {}
    for o in obs:
        mi = mapinfo[o[1]]; cnt[(mi["osu"], mi["dm"])] = cnt.get((mi["osu"], mi["dm"]), 0) + 1
    played = {v: p for v, p in prof.items() if cnt.get(v, 0) >= 8}
    print(f"{len(prof)} profiled map versions, {len(played)} with >= 8 scores\n")
    for c in C.CATS:
        top = sorted(played.items(), key=lambda kv: -kv[1]["p"][c])[:8]
        print(f"--- {c}")
        for (oid, dm), p in top:
            d = p["d"]
            print(f"  {p['p'][c]:.2f} {mods_name(dm)} {title(oid)[:62]:62s} run{d['longest_run']:>3} gap{d['stream_ms']} AR{d['ar']:.1f} sv/m{d['sv_changes_per_min']}")
    print("\n--- OTR26 finals pool")
    DIFF = {"NM": 0, "HD": 0, "HR": 16, "DT": 64, "FM": 0, "TB": 0}
    for ln in (ROOT / "pools" / "otr26_finals.txt").read_text(encoding="utf-8").splitlines():
        ln = ln.split("#")[0].split()
        if len(ln) < 2:
            continue
        slot, oid = ln[0], int(ln[1]); dm = DIFF.get(re.sub(r"\d+$", "", slot), 0)
        raw = C.raw_profile(oid, dm)
        if not raw:
            print(f"  {slot:4s} {oid} (no file)"); continue
        p, inten = C.profile(raw[0], scales)
        top = sorted(p.items(), key=lambda kv: -kv[1])[:3]
        print(f"  {slot:4s} {title(oid)[:58]:58s} " + "  ".join(f"{k} {v:.2f}" for k, v in top) + f"  | AR{raw[1]['ar']:.1f} run{raw[1]['longest_run']}")


if __name__ == "__main__":
    main()
