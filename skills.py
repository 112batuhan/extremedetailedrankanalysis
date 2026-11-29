"""Skill features of every score: what the map version (and, for HD, the
player's own mods) tested. Map patterns come from mapclass.py (.osu files, real
time and real distance). analyze.fit(skill_x=...) estimates one adjustment per
skill and player on top of the overall skill.

The 12 skills
  jump         jump aim: wide spacing, sharp direction changes
  flow         flow aim: wide spacing, continuing movement, spaced streams
  precision    small circles (effective CS after HR)
  long_stream  sustained streams (>= 24 notes)
  burst        short bursts (5-16 notes), mostly DT
  finger       finger control (any mod): fast tapping with changing real gaps
  high_ar      DT with effective AR above 10.3
  low_ar       no-mod low AR (effective AR below 9, no HD)
  hd_low_ar    HD with low effective AR
  hd_jump      HD on jump-aim maps
  hd_flow      HD on flow-aim maps
  tech         unconventional maps: unusual sliders, SV changes, slider rhythm
Each feature is standardised over all scores (mean 0, sd 1). A map version
without a .osu file yet gets the mean, so it adds nothing.
"""
import json
import os
from concurrent.futures import ProcessPoolExecutor

import numpy as np

import mapclass as C
from api import ROOT

SKILLS = ["jump", "flow", "precision", "long_stream", "burst", "finger",
          "high_ar", "low_ar", "hd_low_ar", "hd_jump", "hd_flow", "tech"]
LABELS = {"jump": "Jump aim", "flow": "Flow aim", "precision": "Precision (small CS)",
          "long_stream": "Long streams", "burst": "Short bursts", "finger": "Finger control",
          "high_ar": "High AR reading (DT)", "low_ar": "Low AR reading (no-mod)",
          "hd_low_ar": "HD low AR", "hd_jump": "HD jump aim", "hd_flow": "HD flow aim",
          "tech": "Unconventional / tech"}
HD = 8
PROFILES = ROOT / "data" / "map_profiles.json"


def _raw(v):
    try:
        return C.raw_profile(*v)
    except Exception:          # a broken .osu file: no profile, the score gets the mean
        return None


def map_profiles(mapinfo, refresh=False):
    """{(osu_id, dm): {"p": category shares, "d": diagnostics}} for every map
    version with a .osu file, plus the category scales. Cached in
    data/map_profiles.json; rebuilt when files were added."""
    vers = sorted({(mi["osu"], mi["dm"]) for mi in mapinfo.values() if mi.get("osu")})
    have = {v for v in vers if (C.FILES / f"{v[0]}.osu").exists()}
    if PROFILES.exists() and not refresh:
        cache = json.loads(PROFILES.read_text(encoding="utf-8"))
        if cache.get("n_files") == len({v[0] for v in have}) and cache.get("rules") == C.rules():
            return {tuple(map(int, k.split(":"))): v for k, v in cache["maps"].items()}, np.array(cache["scales"])
    vs = sorted(have)
    workers = int(os.environ.get("WORKERS", max(1, (os.cpu_count() or 4) - 8)))
    if workers > 1 and len(vs) > 200:      # parse + profile in parallel
        with ProcessPoolExecutor(workers) as ex:
            res = list(ex.map(_raw, vs, chunksize=32))
    else:
        res = [_raw(v) for v in vs]
    raws = {v: r for v, r in zip(vs, res) if r}
    scales = C.build_scales(list(raws.values()))
    out = {}
    for v, (W, d) in raws.items():
        p, inten = C.profile(W, scales)
        out[v] = {"p": p, "d": d, "i": inten}
    PROFILES.write_text(json.dumps({"n_files": len({v[0] for v in have}), "rules": C.rules(), "scales": scales.tolist(),
                                    "maps": {f"{k[0]}:{k[1]}": v for k, v in out.items()}}, separators=(",", ":")),
                        encoding="utf-8")
    return out, scales


def raw_features(prof, dm, mods):
    """Unstandardised skill features for one score (prof may be None)."""
    hd = bool(mods & HD)
    if prof is None:
        return None
    p, d = prof["p"], prof["d"]
    ar, cs = d["ar"], d["cs"]
    dt = bool(dm & C.DT)
    low = max(0.0, 9.0 - ar)
    return [p["jump"], p["flow"], cs,
            p["long_stream"], p["burst"], p["finger"],
            max(0.0, ar - 10.3) if dt else 0.0,
            0.0 if hd else low,
            max(0.0, 9.3 - ar) + 0.3 if hd else 0.0,   # any HD play reads something; lower AR reads more
            p["jump"] if hd else 0.0,
            p["flow"] if hd else 0.0,
            p["tech"]]


def features(obs, mapinfo, profiles):
    """(N x 12 standardised matrix, means, sds) aligned with obs."""
    raw = []
    for o in obs:
        mi = mapinfo[o[1]]
        prof = profiles.get((mi.get("osu"), mi["dm"]))
        raw.append(raw_features(prof, mi["dm"], o[9] if len(o) > 9 else 0))
    have = np.array([r is not None for r in raw])
    R = np.array([r if r is not None else [0.0] * len(SKILLS) for r in raw], float)
    w = np.array([o[3] for o in obs]) * have
    mu = (R * w[:, None]).sum(0) / max(w.sum(), 1e-9)
    sd = np.sqrt(((R - mu) ** 2 * w[:, None]).sum(0) / max(w.sum(), 1e-9)) + 1e-9
    X = np.where(have[:, None], (R - mu) / sd, 0.0)
    return X, mu, sd
