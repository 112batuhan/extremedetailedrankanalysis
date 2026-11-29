"""Tune mapclass.py's thresholds against osu!'s player-voted beatmap tags.

Labels (from data/beatmap_tags.json, the no-mod version of each map):
  a map is a positive for a category when its matching tags got at least
  MIN_VOTES votes; a negative when it has at least MIN_TOTAL votes on skill
  tags but none for that category. Maps with too few votes are left out.
Score: per category, AUC of our share for that category (positives vs
  negatives); the objective is the mean AUC over categories.
Honesty: beatmap sets are split in two by a hash. Thresholds are tuned
  (greedy search over PARAMS: every one-setting change is tried in parallel,
  the best one kept, repeated) on the first half only; the report gives the
  AUC of the defaults and of the tuned values on the untouched half.
  WORKERS processes (default: all cores but 8).
Writes data/mapclass_params.json, which mapclass.py loads at import.
"""
import hashlib
import json
import os
import re
from concurrent.futures import ProcessPoolExecutor

import numpy as np

import mapclass as C
from api import ROOT

TAGS = ROOT / "data" / "beatmap_tags.json"
OUT = ROOT / "data" / "mapclass_params.json"
MIN_VOTES, MIN_TOTAL = 2, 4
WORKERS = int(os.environ.get("WORKERS", max(1, (os.cpu_count() or 4) - 8)))
MAP = {  # our category <- osu! tags
    "jump": ["skillset/jumps", "jumps/sharp", "jumps/linear"],
    "flow": ["streams/flow aim", "streams/spaced streams", "jumps/wide"],
    "long_stream": ["streams/stamina"],
    "burst": ["streams/bursts", "streams/cutstreams"],
    "finger": ["tech/finger control"],
    "tech": ["skillset/tech", "tech/slider tech", "sliders/complex sv", "sliders/complex slidershapes", "tech/aim control"],
}
SKILL_TAGS = {t for v in MAP.values() for t in v} | {"skillset/streams", "skillset/precision", "skillset/reading", "skillset/alt"}
GRID = {
    "run_ms": [100, 105, 115, 125, 135],
    "run_spacing": [1.2, 1.6, 2.0],
    "spaced_max": [3.0, 4.0, 5.0],
    "spaced_angle": [95, 110, 125, 140],
    "spaced_flow": [0.6, 1.0, 1.5, 2.5, 4.0],
    "long_run": [24, 32, 48, 64],
    "burst_max": [8, 12, 16],
    "long_len_pow": [0.0, 0.5, 1.0],
    "sustain_s": [8, 15, 30],
    "sustain_lo": [0.05, 0.15, 0.25],
    "sustain_hi": [0.35, 0.45, 0.6, 0.8],
    "finger_ms": [120, 160, 220, 280, 350],
    "finger_change": [1.2, 1.3, 1.5],
    "sharp": [80, 100, 115],
    "wide": [125, 135, 150],
    "sv_change_w": [1.5, 3.0, 8.0, 14.0, 25.0],
    "profile": ["peak", "share"],
}


def set_of(bid):
    t = (C.FILES / f"{bid}.osu").read_text(encoding="utf-8", errors="replace")
    m = re.search(r"^BeatmapSetID:\s*(\d+)", t, re.M)
    return int(m.group(1)) if m else bid


def labels():
    tags = {int(k): v for k, v in json.loads(TAGS.read_text(encoding="utf-8")).items()}
    lab = {}
    for bid, tv in tags.items():
        if not (C.FILES / f"{bid}.osu").exists():
            continue
        total = sum(v for t, v in tv.items() if t in SKILL_TAGS)
        row = {}
        for c, ts in MAP.items():
            votes = sum(tv.get(t, 0) for t in ts)
            if votes >= MIN_VOTES:
                row[c] = 1
            elif total >= MIN_TOTAL and votes == 0:
                row[c] = 0
        if row:
            lab[bid] = row
    return lab


def auc(pos, neg):
    if not len(pos) or not len(neg):
        return np.nan
    allv = np.r_[pos, neg]; ranks = allv.argsort().argsort() + 1.0
    return (ranks[:len(pos)].sum() - len(pos) * (len(pos) + 1) / 2) / (len(pos) * len(neg))


def evaluate(bids, lab):
    raws = {b: C.raw_profile(b, 0) for b in bids}
    raws = {b: r for b, r in raws.items() if r}
    sc = C.build_scales(list(raws.values()))
    prof = {b: C.profile(W, sc)[0] for b, (W, _) in raws.items()}
    res = {}
    for c in MAP:
        pos = [prof[b][c] for b in prof if lab[b].get(c) == 1]
        neg = [prof[b][c] for b in prof if lab[b].get(c) == 0]
        res[c] = (auc(np.array(pos), np.array(neg)), len(pos), len(neg))
    mean = float(np.nanmean([v[0] for v in res.values()]))
    return mean, res


def show(name, mean, res):
    print(f"{name:26s} mean AUC {mean:.3f} | " + "  ".join(f"{c} {a:.2f} ({p}/{n})" for c, (a, p, n) in res.items()))


_W = {}


def _init(train, lab):
    _W["train"], _W["lab"] = train, lab
    for b in train:                     # warm the parse cache once per worker
        C._prepared(b, 0)


def _try(change):
    C.PARAMS.update(change)
    return change, evaluate(_W["train"], _W["lab"])[0]


def main():
    lab = labels()
    half = {b: int(hashlib.md5(str(set_of(b)).encode()).hexdigest(), 16) % 2 for b in lab}
    train = [b for b in lab if half[b] == 0]; test = [b for b in lab if half[b] == 1]
    print(f"{len(lab)} tagged maps with a .osu file: {len(train)} tuning / {len(test)} held out; {WORKERS} workers")
    defaults = dict(C.PARAMS)
    show("defaults, tuning half", *evaluate(train, lab))
    show("defaults, held-out half", *evaluate(test, lab))
    best, _ = evaluate(train, lab)
    with ProcessPoolExecutor(WORKERS, initializer=_init, initargs=(train, lab)) as ex:
        for step in range(12):
            base = dict(C.PARAMS)
            cands = [{**base, k: v} for k, vals in GRID.items() for v in vals if v != base[k]]
            res = list(ex.map(_try, cands))
            ch, m = max(res, key=lambda r: r[1])
            if m <= best + 0.002:
                break
            k = next(k for k in GRID if ch[k] != base[k])
            C.PARAMS.update(ch); best = m
            print(f"step {step + 1}: {k} -> {ch[k]}  tuning-half mean AUC {best:.3f}", flush=True)
    changed = {k: v for k, v in C.PARAMS.items() if v != defaults[k]}
    print("changed:", changed)
    show("tuned, tuning half", *evaluate(train, lab))
    mt, rt = evaluate(test, lab)
    show("tuned, held-out half", mt, rt)
    OUT.write_text(json.dumps({"params": C.PARAMS, "held_out_auc": {c: v[0] for c, v in rt.items()},
                               "held_out_mean": mt, "n_tagged": len(lab)}, indent=1), encoding="utf-8")
    print("wrote", OUT)


if __name__ == "__main__":
    main()
