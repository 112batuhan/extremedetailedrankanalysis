"""Pattern analysis of .osu files: what each map version actually tests.

Everything is measured in real time and real distance:
  * time  = milliseconds between notes after the rate mod (DT/NC x1.5, HT x0.75),
            from the hit objects and every timing/SV point. BPM and snap
            divisors are never used: they are often misleading.
  * space = cursor distance in circle diameters after HR/EZ/CS, from the end
            of the previous object (slider end) to the next one.

Each transition between two objects is labelled:
  tapping run  short real gap, and close spacing or a spaced stream (further
               apart but keeping direction). Runs are split by length: long
               streams (longer = heavier) and short bursts; in between counts
               partly as each.
  aim move     everything else with real movement. The angle at the middle
               note separates jump aim (sharp, back-and-forth) from flow aim
               (wide, continuing); spaced streams count as flow.
  finger ctrl  fast tapping (gap <= finger_ms, inside a stretch where most
               taps are fast) where the real gap changes by more than 30% from
               one note to the next. Any mod (no-mod and DT alike).
  tech         unusual slider work only: slider velocity well above the map's
               own median, complex curves and repeats, sliders ending inside
               fast rhythm, and slider-velocity changes. Ordinary sliders add 0.

A map is judged by its hardest stretches, not by averages: it is cut into
WINDOW_MS windows and each category's load is put on a common scale (its 90th
percentile window over all maps = 1). Profile "peak": how hard each type's own
hardest stretch is (mean of its top windows), as shares; "share": the share of
each type in the map's hardest quarter of windows. AR and CS are map-level values
after mods. The HD split (low AR / jump / flow) is applied per score.
"""
import math
import re
from functools import lru_cache

import numpy as np

from api import CACHE, ROOT

FILES = CACHE / "osufiles"
# Every threshold in one place; calibrate.py tunes them against osu!'s
# player-voted beatmap tags (fit on half the tagged maps, scored on the rest).
PARAMS = {
    "run_ms": 105,          # max real gap (ms) inside a tapping run (~1/4 at 143 BPM)
    "run_spacing": 1.6,     # spacing (diameters) that always counts as tapping
    "spaced_max": 4.0,      # spaced streams: up to this spacing ...
    "spaced_angle": 110,    # ... if the movement keeps its direction (degrees, 180 = straight on)
    "spaced_flow": 0.6,     # flow-aim weight of a spaced-stream note
    "long_run": 24,         # notes: long stream from here
    "burst_max": 16,        # notes: burst up to here (in between = both)
    "long_len_pow": 0.5,    # longer streams weigh more: (notes / long_run) ** this
    "sustain_s": 15,        # seconds each side: how much of the surrounding stretch is streaming
    "sustain_lo": 0.15, "sustain_hi": 0.45,  # streaming share of that stretch: burst below, long stream (stamina) above
    "finger_ms": 120,       # fast tapping for finger control
    "finger_change": 1.3,   # a real-gap change of at least this ratio counts
    "sharp": 100, "wide": 135,  # degrees: below = jump, above = flow, between = split
    "sv_change_w": 1.5,     # tech load of a slider-velocity change
    "profile": "peak",      # "peak": each type's own hardest stretch; "share": share in the map's hardest windows
}
# values tuned by calibrate.py against the player-voted tags, if present
try:
    import json as _json
    PARAMS.update(_json.loads((ROOT / "data" / "mapclass_params.json").read_text(encoding="utf-8"))["params"])
except (OSError, ValueError, KeyError):
    pass
BURST_MIN = 5
WINDOW_MS = 5000
CATS = ["jump", "flow", "long_stream", "burst", "finger", "tech"]


def rules():
    """Stamp of the current rules, so cached profiles rebuild when they change."""
    return "v3:" + ",".join(f"{k}={v}" for k, v in sorted(PARAMS.items()))
DT, HT, HR, EZ = 64, 256, 16, 2


# ------------------------------------------------------------------ parsing
def _sections(text):
    sec, out = None, {}
    for ln in text.splitlines():
        ln = ln.strip()
        if not ln or ln.startswith("//"):
            continue
        m = re.match(r"^\[(\w+)\]$", ln)
        if m:
            sec = m.group(1); out[sec] = []; continue
        if sec:
            out[sec].append(ln)
    return out


def parse(text):
    S = _sections(text)
    diff = {}
    for ln in S.get("Difficulty", []):
        k, _, v = ln.partition(":")
        try:
            diff[k.strip()] = float(v)
        except ValueError:
            pass
    cs = diff.get("CircleSize", 4); od = diff.get("OverallDifficulty", 8)
    ar = diff.get("ApproachRate", od); smult = diff.get("SliderMultiplier", 1.4)
    red, green = [], []   # (time, beatLength) / (time, sv)
    for ln in S.get("TimingPoints", []):
        p = ln.split(",")
        if len(p) < 2:
            continue
        t, bl = float(p[0]), float(p[1])
        unin = p[6].strip() == "1" if len(p) > 6 else True
        if unin and bl > 0:
            red.append((t, bl))
        elif bl < 0:
            green.append((t, min(10.0, max(0.1, -100.0 / bl))))
    red.sort(); green.sort()
    objs = []
    for ln in S.get("HitObjects", []):
        p = ln.split(",")
        if len(p) < 4:
            continue
        x, y, t, typ = float(p[0]), float(p[1]), float(p[2]), int(p[3])
        if typ & 8 or typ & 128:          # spinner / hold note
            objs.append(("spin", x, y, t, t, x, y, 0, 0)); continue
        if typ & 2 and len(p) >= 8:
            pts = [(x, y)]
            for q in p[5].split("|")[1:]:
                a, _, b = q.partition(":")
                try:
                    pts.append((float(a), float(b)))
                except ValueError:
                    pass
            slides = int(float(p[6])); length = float(p[7])
            objs.append(("slider", x, y, t, None, pts, slides, length, p[5][:1]))
        else:
            objs.append(("circle", x, y, t, t, x, y, 0, 0))
    return {"cs": cs, "ar": ar, "od": od, "smult": smult, "red": red, "green": green, "objs": objs}


def _at(points, t, default):
    """Value of the last point at or before t (points sorted by time)."""
    v = default
    for pt, val in points:
        if pt <= t + 1:
            v = val
        else:
            break
    return v


def _walk(pts, length):
    """Position after travelling `length` px along the control polyline."""
    if len(pts) < 2:
        return pts[0]
    left = length
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        d = math.hypot(x1 - x0, y1 - y0)
        if d >= left and d > 0:
            f = left / d
            return (x0 + (x1 - x0) * f, y0 + (y1 - y0) * f)
        left -= d
    return pts[-1]


def ar_ms(ar):
    return 1200 + 600 * (5 - ar) / 5 if ar < 5 else 1200 - 750 * (ar - 5) / 5


def ms_ar(ms):
    return 5 - (ms - 1200) / 120 if ms > 1200 else 5 + (1200 - ms) / 150


# ------------------------------------------------------------------ analysis
def objects(B, dm):
    """Objects in real time and HR/EZ-adjusted space for one map version."""
    rate = 1.5 if dm & DT else 0.75 if dm & HT else 1.0
    flip = bool(dm & HR)
    out = []
    first_red = B["red"][0][1] if B["red"] else 500.0
    for o in B["objs"]:
        kind, x, y, t = o[0], o[1], o[2], o[3]
        if kind == "slider":
            pts, slides, length, ctype = o[5], o[6], o[7], o[8]
            bl = _at(B["red"], t, first_red)
            sv = _at([g for g in B["green"] if g[0] >= _last_red_time(B["red"], t)], t, 1.0)
            dur = length / (B["smult"] * 100 * sv) * bl * slides
            ex, ey = _walk(pts, length) if slides % 2 == 1 else (x, y)
            vel = length / max(dur / slides, 1)           # px per ms, unscaled
            cplx = (len(pts) - 1) + (2 if ctype == "B" and len(pts) > 3 else 0) + (slides - 1) * 2
            end = t + dur
        else:
            ex, ey, end, vel, cplx = o[5], o[6], o[4], 0.0, 0
        if flip:
            y, ey = 384 - y, 384 - ey
        out.append({"k": kind, "x": x, "y": y, "t": t / rate, "ex": ex, "ey": ey, "et": end / rate,
                    "vel": vel * rate, "cplx": cplx})
    return out, rate


def _last_red_time(red, t):
    lt = -1e18
    for rt, _ in red:
        if rt <= t + 1:
            lt = rt
        else:
            break
    return lt


def eff_stats(B, dm):
    cs, ar, od = B["cs"], B["ar"], B["od"]
    if dm & HR:
        cs, ar, od = min(10, cs * 1.3), min(10, ar * 1.4), min(10, od * 1.4)
    if dm & EZ:
        cs, ar, od = cs / 2, ar / 2, od / 2
    rate = 1.5 if dm & DT else 0.75 if dm & HT else 1.0
    return cs, ms_ar(ar_ms(ar) / rate), ar_ms(ar) / rate


def transitions(obj, cs):
    """Per object (from the 2nd on): category loads at its time."""
    diam = 2 * (54.4 - 4.48 * cs)
    rows = []
    prev = None
    for i, o in enumerate(obj):
        if o["k"] == "spin":
            prev = None; continue
        if prev is None:
            prev = (i, o); continue
        pi, p = prev
        gap = o["t"] - p["t"]                          # tap to tap
        move_t = max(o["t"] - p["et"], 25)             # end of previous to this hit
        dist = math.hypot(o["x"] - p["ex"], o["y"] - p["ey"]) / diam
        ang = None
        if pi >= 1 and obj[pi - 1]["k"] != "spin":
            q = obj[pi - 1]
            v1 = (p["x"] - q["ex"], p["y"] - q["ey"]); v2 = (o["x"] - p["ex"], o["y"] - p["ey"])
            n1, n2 = math.hypot(*v1), math.hypot(*v2)
            if n1 > 1 and n2 > 1:
                c = max(-1, min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / (n1 * n2)))
                ang = 180 - math.degrees(math.acos(c))  # 180 = straight on, 0 = full reversal
        rows.append({"t": o["t"], "gap": gap, "dist": dist, "vel": dist * diam / move_t, "ang": ang,
                     "slider": o["k"] == "slider", "svel": o["vel"], "cplx": o["cplx"],
                     "slen_t": o["et"] - o["t"]})
        prev = (i, o)
    return rows


def loads(rows, dt, sv_times=()):
    """Category load per transition (before scaling). Thresholds: PARAMS."""
    P = PARAMS
    n = len(rows)
    svs = [r["svel"] for r in rows if r["slider"] and r["svel"] > 0]
    svmed = float(np.median(svs)) if svs else 1.0
    svchg = [False] * n
    j = 0
    for k, r in enumerate(rows):                       # an SV change since the previous hit
        lo = rows[k - 1]["t"] if k else -1e18
        while j < len(sv_times) and sv_times[j] <= r["t"]:
            if sv_times[j] > lo:
                svchg[k] = True
            j += 1
    # tapping: a short real gap, and either close spacing or a spaced stream
    # (further apart but the movement keeps its direction; DT 1/2 jumps reverse)
    tap = [r["gap"] <= P["run_ms"] and (r["dist"] <= P["run_spacing"] or
           (r["dist"] <= P["spaced_max"] and r["ang"] is not None and r["ang"] >= P["spaced_angle"]))
           for r in rows]
    # run lengths: consecutive tapping transitions; a run of k transitions = k+1 notes
    runlen = [0] * n
    i = 0
    while i < n:
        if not tap[i]:
            i += 1; continue
        j = i
        while j < n and tap[j]:
            j += 1
        for k in range(i, j):
            runlen[k] = j - i + 1
        i = j
    LR, BM = P["long_run"], P["burst_max"]
    # sustain: share of the surrounding +-sustain_s seconds spent streaming (runs of
    # BURST_MIN+ notes). Stamina is sustained streaming, broken into runs or not.
    ts = np.array([r["t"] for r in rows], float)
    sdur = np.array([r["gap"] if runlen[k] >= BURST_MIN else 0.0 for k, r in enumerate(rows)])
    cum = np.r_[0.0, np.cumsum(sdur)]
    hw = P["sustain_s"] * 1000.0
    lo_i = np.searchsorted(ts, ts - hw); hi_i = np.searchsorted(ts, ts + hw, side="right")
    span = np.minimum(ts + hw, ts[-1] if n else 0) - np.maximum(ts - hw, ts[0] if n else 0)
    sustain = (cum[hi_i] - cum[lo_i]) / np.maximum(span, 2000.0)
    slo, shi = P["sustain_lo"], P["sustain_hi"]
    out = []
    for k, r in enumerate(rows):
        L = dict.fromkeys(CATS, 0.0)
        speed = 1000.0 / max(r["gap"], 30)            # taps per second
        if tap[k]:
            notes = runlen[k]
            if notes < BURST_MIN:
                L["burst"] += speed * 0.5             # doubles / triples
            else:
                # long-stream share: from the run's own length or from sustained streaming
                f_len = 1.0 if notes >= LR else max(0.0, (notes - BM) / max(LR - BM, 1))
                f_sus = min(1.0, max(0.0, (sustain[k] - slo) / max(shi - slo, 1e-6)))
                f = max(f_len, f_sus)
                boost = (notes / LR) ** P["long_len_pow"] if notes >= LR else 1.0
                L["long_stream"] += speed * f * boost; L["burst"] += speed * (1 - f)
            if r["dist"] > 0.9:                       # spaced stream = flow aim too
                L["flow"] += r["vel"] * P["spaced_flow"]
        elif r["dist"] > 0.9 and r["gap"] < 600:
            v = r["vel"]
            a = r["ang"]
            if a is None:
                L["jump"] += v * 0.5; L["flow"] += v * 0.5
            elif a <= P["sharp"]:
                L["jump"] += v
            elif a >= P["wide"]:
                L["flow"] += v
            else:
                f = (a - P["sharp"]) / (P["wide"] - P["sharp"])
                L["flow"] += v * f; L["jump"] += v * (1 - f)
        # finger control (any mod): fast tapping whose real gap keeps changing,
        # inside a stretch that is mostly fast tapping (not one snap change in a jump map)
        if k > 0 and 0 < r["gap"] <= P["finger_ms"] and rows[k - 1]["gap"] > 0 and r["dist"] <= 2.5:
            ctx = rows[max(0, k - 4):k + 5]
            if sum(c["gap"] <= 1.5 * P["finger_ms"] for c in ctx) >= 0.75 * len(ctx):
                ch = abs(math.log(r["gap"] / max(rows[k - 1]["gap"], 1)))
                if ch > math.log(P["finger_change"]):
                    L["finger"] += speed * min(1.0, ch / math.log(2))
        # tech: only what is unusual about the sliders
        if r["slider"]:
            L["tech"] += max(0.0, r["svel"] / svmed - 1.4) * 3      # much faster than the map's own sliders
            L["tech"] += max(0, r["cplx"] - 3) * 0.4                 # many anchors / repeats
            if k + 1 < n and r["slen_t"] > 0 and rows[k + 1]["gap"] - r["slen_t"] < 90:
                L["tech"] += 1.0                                     # slider end straight into the next hit
        if svchg[k]:
            L["tech"] += P["sv_change_w"]
        out.append(L)
    return out, runlen


@lru_cache(maxsize=None)
def _parsed(osu_id):
    p = FILES / f"{osu_id}.osu"
    if not p.exists():
        return None
    try:
        return parse(p.read_text(encoding="utf-8", errors="replace"))
    except Exception:
        return None


@lru_cache(maxsize=None)
def _prepared(osu_id, dm):
    """Everything about a map version that no threshold changes: objects in
    real time/space, transitions, SV-change times. Cached for calibration."""
    B = _parsed(osu_id)
    if not B or len(B["objs"]) < 20:
        return None
    obj, rate = objects(B, dm)
    cs, ar, preempt = eff_stats(B, dm)
    rows = transitions(obj, cs)
    if len(rows) < 20:
        return None
    g = B["green"]
    sv_times = [t / rate for (t, v), (_, pv) in zip(g[1:], g) if abs(v - pv) > 0.05]
    return B, obj, rate, cs, ar, rows, sv_times


def raw_profile(osu_id, dm):
    """Window loads + diagnostics for one map version (unscaled)."""
    prep = _prepared(osu_id, dm)
    if prep is None:
        return None
    B, obj, rate, cs, ar, rows, sv_times = prep
    L, runlen = loads(rows, bool(dm & DT), sv_times)
    t0 = rows[0]["t"]
    nw = int((rows[-1]["t"] - t0) // WINDOW_MS) + 1
    W = np.zeros((nw, len(CATS)))
    for r, l in zip(rows, L):
        wi = int((r["t"] - t0) // WINDOW_MS)
        W[wi] += [l[c] for c in CATS]
    runs = []
    k = 0
    while k < len(runlen):
        if runlen[k]:
            runs.append((runlen[k], float(np.median([rows[j]["gap"] for j in range(k, k + runlen[k] - 1)]))))
            k += runlen[k] - 1
        else:
            k += 1
    sv = [g[1] for g in B["green"]]
    drain_min = max((rows[-1]["t"] - t0) / 60000, 0.3)
    diag = {"cs": round(cs, 2), "ar": round(ar, 2), "rate": rate,
            "longest_run": max([n for n, _ in runs], default=0),
            "long_streams": sum(1 for n, _ in runs if n >= PARAMS["long_run"]),
            "bursts": sum(1 for n, _ in runs if BURST_MIN <= n <= PARAMS["burst_max"]),
            "stream_ms": round(float(np.median([g for n, g in runs if n >= BURST_MIN])), 1) if any(n >= BURST_MIN for n, _ in runs) else None,
            "sv_changes_per_min": round(sum(1 for a, b in zip(sv, sv[1:]) if abs(a - b) > 0.05) / drain_min, 1),
            "slider_share": round(sum(1 for o in obj if o["k"] == "slider") / max(len(obj), 1), 2),
            "max_aim_vel": round(float(np.percentile([r["vel"] for r in rows if r["dist"] > 0.9] or [0], 95)), 2)}
    return W, diag


def build_scales(raws):
    """Per category: 90th percentile of non-zero window loads over all maps."""
    allw = np.vstack([W for W, _ in raws if W is not None and len(W)])
    sc = []
    for j in range(len(CATS)):
        v = allw[:, j][allw[:, j] > 0]
        sc.append(float(np.percentile(v, 90)) if len(v) else 1.0)
    return np.array(sc)


def profile(W, scales):
    """Category shares of a map version (PARAMS["profile"] picks the method)."""
    N = W / scales
    tot = N.sum(1)
    if tot.max() <= 0:
        return dict.fromkeys(CATS, 0.0), 0.0
    k = max(1, int(math.ceil(len(tot) * 0.25)))
    top = np.argsort(-tot)[:k]
    if PARAMS["profile"] == "peak":
        kp = max(2, int(math.ceil(len(tot) * 0.1)))
        s = np.sort(N, 0)[-kp:].mean(0)     # each type's own hardest stretch
    else:
        s = N[top].sum(0)
    share = s / max(s.sum(), 1e-9)
    return {c: round(float(v), 3) for c, v in zip(CATS, share)}, round(float(tot[top].mean()), 3)
