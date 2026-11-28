"""Formula lab: fit cap-value formulas to the skill model and test fairness.
Mirrors the dashboard maths (2v2, ScoreV2, per-map normal approximation)."""
import json, math, re
import numpy as np
from scipy.stats import norm
from scipy.optimize import minimize_scalar, minimize

ROOT = __import__("pathlib").Path(__file__).resolve().parent
D = json.loads((ROOT / "dashboard/data.json").read_text(encoding="utf-8"))
SNAP = json.loads((ROOT / "model/model.json").read_text(encoding="utf-8"))
M = D["model"]; SIG = M["sigma"]
P = D["players"]
LIMIT = 150000

# ---- pool: OTR26 finals maps (all fitted from matches)
DIFF = {"NM": 0, "HD": 0, "HR": 16, "DT": 64, "FM": 0}
pool = []
for ln in (ROOT / "pools/otr26_finals.txt").read_text(encoding="utf-8").splitlines():
    ln = ln.split("#")[0].strip()
    if not ln: continue
    slot, bid = ln.split()[:2]; mods = re.sub(r"\d+$", "", slot)
    a, b, n = SNAP["maps"][f"{bid}:{DIFF[mods]}"]
    pool.append((a, b))
PA = np.array([m[0] for m in pool]); PB = np.array([m[1] for m in pool])

def share(th):  # mean expected share over the pool
    return float(np.mean(np.clip(PA + PB * th, 0.005, 1.02)))
def mapwin(A, B):
    mA = sum(np.clip(PA + PB * t, 0.005, 1.02) for t in A); mB = sum(np.clip(PA + PB * t, 0.005, 1.02) for t in B)
    return float(np.mean(norm.cdf((mA - mB) / (math.sqrt(len(A) + len(B)) * SIG))))
ppAt = lambda r: max(800.0, M["pp_rank"][0] + M["pp_rank"][1] * math.log(r))
_px = (lambda pp: pp / 1000) if M.get("prior_form") == "pp" else math.log
_ipx = (lambda x: max(100.0, x * 1000)) if M.get("prior_form") == "pp" else math.exp
thTyp = lambda r: M["cT"][0] + M["cT"][1] * _px(ppAt(r)) + M["cT"][2] * M["acc_mean"]
def skill_rank(th):  # rank of a typical player with this skill (inverse of thTyp)
    pp = _ipx((th - M["cT"][0] - M["cT"][2] * M["acc_mean"]) / M["cT"][1])
    return math.exp((pp - M["pp_rank"][0]) / M["pp_rank"][1])
def vrank(r, K, A=26911, B=1890):
    return A - B * math.log(r + K) - B * K / (r + K)

meas = sorted([p for p in P if p["n"] > 0], key=lambda p: -p["th"])
raiko = meas[0]
print("Raiko skill", raiko["th"], "skill-rank", skill_rank(raiko["th"]), " kr__ skill-rank", skill_rank(meas[1]["th"]))

# ---- 1) the hard limit: Raiko + weakest legal partner vs two equal cap players.
# Under the plain rank formula (K=300) the equal cap player is #r_eq; Raiko's team
# can never be weaker than Raiko + #150,000, whatever the formula.
for K in (300,):
    for cap in (18000, 19000, 20000, 21000, 22000, 23000, 24000):
        lo, hi = 0.0, math.log(5e7)
        for _ in range(80):
            mid = (lo + hi) / 2
            if vrank(math.exp(mid), K) > cap / 2: lo = mid
            else: hi = mid
        req = math.exp(lo); eq = [thTyp(req)] * 2
        w = mapwin([raiko["th"], thTyp(LIMIT)], eq)
        print(f"cap {cap}: equal cap players #{req:,.0f}; Raiko + #150,000 wins {w*100:.0f}% of maps (the least possible edge)")


# ---- 2) candidate formulas. Each maps a player to a value; outsiders (not in
# the top 300) are typical for their rank. A ceiling keeps the strongest player
# registrable: value <= cap - value(#LIMIT).
CAP = 20000
R_EQ = 7083   # cap 20,000 under the current formula (K=300): two #7,083 players
def make(kind, K, ceiling=True):
    def typ_th(r): return thTyp(r)
    if kind == "rank":
        f_typ = lambda r: vrank(r, K)
        f_p = lambda p: vrank(p["gr"], K)
    elif kind == "skillrank":   # your formula, fed the skill-equivalent rank
        f_typ = lambda r: vrank(r, K)
        f_p = lambda p: vrank(skill_rank(p["th"]), K)
    elif kind == "linear":      # straight line in expected score (fair by construction)
        rs = np.exp(np.linspace(math.log(50), math.log(LIMIT), 61))
        x = np.array([share(thTyp(r)) for r in rs]); y = np.array([vrank(r, K) for r in rs])
        beta, alpha = np.polyfit(x, y, 1)
        f_typ = lambda r: alpha + beta * share(thTyp(r))
        f_p = lambda p: alpha + beta * share(p["th"])
    cap = 2 * f_typ(R_EQ)   # same cap meaning for every formula: two #R_EQ players
    vmax = cap - f_typ(LIMIT)
    g = (lambda p: min(f_p(p), vmax)) if ceiling else f_p
    return g, f_typ, cap

def rank_for(v, f_typ):
    lo, hi = 0.0, math.log(5e7)
    if v >= f_typ(1): return 1.0
    for _ in range(70):
        mid = (lo + hi) / 2
        if f_typ(math.exp(mid)) > v: lo = mid
        else: hi = mid
    return math.exp(lo)

def evaluate(kind, K, ceiling=True):
    val, f_typ, cap = make(kind, K, ceiling)
    req = R_EQ; eq = [thTyp(req)] * 2
    # (a) each top-20 star + best legal partner vs two equal cap players
    stars = []
    for p in meas[:20]:
        vp = cap - val(p)
        if vp < f_typ(LIMIT) - 1e-6: stars.append((p["u"], None)); continue
        rp = rank_for(vp, f_typ); stars.append((p["u"], mapwin([p["th"], thTyp(rp)], eq)))
    others = [abs(w - .5) for u, w in stars[1:] if w is not None]
    # (b) every pair of measured TR players vs two typical players with the same value sum
    pair_dev = []
    for i in range(len(meas)):
        for j in range(i + 1, len(meas)):
            s = val(meas[i]) + val(meas[j]); r2 = rank_for(s / 2, f_typ)
            pair_dev.append(abs(mapwin([meas[i]["th"], meas[j]["th"]], [thTyp(r2)] * 2) - .5))
    return {"raiko": stars[0][1], "stars_dev": float(np.mean(others)), "stars_max": float(np.max(others)),
            "blocked": sum(w is None for _, w in stars), "pairs_dev": float(np.mean(pair_dev)), "pairs_p90": float(np.percentile(pair_dev, 90)), "eq": req}

Ks = [0, 50, 100, 200, 300, 500, 750, 1000, 1500, 2000, 3000]
for kind in ("rank", "skillrank", "linear"):
    best = None
    for K in Ks:
        e = evaluate(kind, K)
        if best is None or e["pairs_dev"] < best[1]["pairs_dev"]: best = (K, e)
    K, e = best
    print(f"{kind:9s} best K={K:5d}: Raiko {('%.0f%%' % (e['raiko']*100)) if e['raiko'] else 'out'} | other stars ±{e['stars_dev']*100:.1f}% (worst ±{e['stars_max']*100:.1f}%) | all TR pairs ±{e['pairs_dev']*100:.1f}% (90th pct ±{e['pairs_p90']*100:.1f}%) | blocked {e['blocked']} | cap-level player #{e['eq']:,.0f}")


# ---- 3) closed form: value = A + B ln(skill_pp), capped at cap - value(#LIMIT)
acc_m = M["acc_mean"]
skill_pp = lambda th: _ipx((th - M["cT"][0] - M["cT"][2] * acc_m) / M["cT"][1])
rs = np.exp(np.linspace(math.log(50), math.log(LIMIT), 200))
Bf, Af = np.polyfit([math.log(ppAt(r)) for r in rs], [vrank(r, 300) for r in rs], 1)
A_, B_ = round(Af, -1), round(Bf, -1)
val_pp = lambda pp: A_ + B_ * math.log(pp)
cap_pp = 2 * val_pp(ppAt(R_EQ)); vmax = cap_pp - val_pp(ppAt(LIMIT))
print(f"\nSkill-pp formula: value = {A_:.0f} + {B_:.0f} * ln(skill_pp)   cap {cap_pp:,.0f} (two #{R_EQ:,} players, {ppAt(R_EQ):,.0f}pp each)")
print(f"  partner floor #{LIMIT:,} = {ppAt(LIMIT):,.0f}pp -> value {val_pp(ppAt(LIMIT)):,.0f}; ceiling = {vmax:,.0f} (= {math.exp((vmax - A_) / B_):,.0f} skill-pp)")
for p in meas[:12]:
    v = val_pp(skill_pp(p["th"]))
    print(f"  {p['u']:14s} {p['pp']:>8,.0f}pp  skill-pp {skill_pp(p['th']):>8,.0f}  value {min(v, vmax):>7,.0f}{'  (ceiling, uncapped ' + format(v, ',.0f') + ')' if v > vmax else ''}")

# robustness: does the line stay fair on easier / harder pools?
def fair_on(level):
    global PA, PB
    keep = (PA.copy(), PB.copy())
    srs = np.array([-.6, -.3, 0, .3, .6]) + level
    PA = M["cA"][0] + M["cA"][1] * srs + M["cA"][2] * srs ** 2; PB = M["cB"][0] + M["cB"][1] * srs
    devs = []
    for i in range(1, 21):
        for j in range(i + 1, len(meas)):
            s = val_pp(skill_pp(meas[i]["th"])) + val_pp(skill_pp(meas[j]["th"]))
            pp_eq = math.exp((s / 2 - A_) / B_)
            th_eq = M["cT"][0] + M["cT"][1] * _px(pp_eq) + M["cT"][2] * acc_m
            devs.append(abs(mapwin([meas[i]["th"], meas[j]["th"]], [th_eq, th_eq]) - .5))
    PA, PB = keep
    return np.mean(devs), np.max(devs)
for lv in (5.5, 6.3, 7.0, 7.5):
    m_, x_ = fair_on(lv); print(f"  pool {lv}★: TR pairs vs equal-value pairs ±{m_*100:.2f}% (worst ±{x_*100:.1f}%)")


# ---- 4) clean constants, the cap that fits Raiko uncapped, and the handicap option
# value = 0.75 * skill_pp + 2400: straight in pp because the pp prior is straight in pp
# (the older 7600 * ln(skill_pp / 2720) matched the earlier ln(pp) prior)
A2, B2 = 0.75, 2400
V = lambda pp: A2 * pp + B2
inv = lambda v: (v - B2) / A2                               # value -> pp
th_of_pp = lambda pp: M["cT"][0] + M["cT"][1] * _px(pp) + M["cT"][2] * acc_m
pp_rank = lambda pp: math.exp((pp - M["pp_rank"][0]) / M["pp_rank"][1])
rk = meas[0]; vr = V(skill_pp(rk["th"])); vfloor = V(ppAt(LIMIT))
print(f"\nclean: Raiko {vr:,.0f}; partner floor #150,000 {vfloor:,.0f}; fits uncapped from cap {vr + vfloor:,.0f}")
for cap in (19000, 20000, 20500, 21000, 21500, 22000):
    eq_pp = inv(cap / 2); eq = [th_of_pp(eq_pp)] * 2
    v_r = min(vr, cap - vfloor); part_pp = inv(cap - v_r)
    w = mapwin([rk["th"], th_of_pp(part_pp)], eq)
    print(f"  cap {cap:,}: cap players {eq_pp:,.0f}pp (~#{pp_rank(eq_pp):,.0f}); Raiko value {v_r:,.0f}{' (ceiling)' if v_r < vr else ''}, partner {part_pp:,.0f}pp (~#{pp_rank(part_pp):,.0f}) -> {w*100:.0f}%")
# handicap: multiply Raiko's scores by m at cap 20,000 with the ceiling partner
cap = 20000; eq = [th_of_pp(inv(cap / 2))] * 2; part = th_of_pp(inv(cap - min(vr, cap - vfloor)))
def win_m(m):
    mA = np.clip(PA + PB * rk["th"], .005, 1.02) * m + np.clip(PA + PB * part, .005, 1.02)
    mB = 2 * np.clip(PA + PB * eq[0], .005, 1.02)
    return float(np.mean(norm.cdf((mA - mB) / (2 * SIG))))
lo, hi = 0.5, 1.0
for _ in range(40):
    mid = (lo + hi) / 2
    if win_m(mid) > .5: hi = mid
    else: lo = mid
print(f"  handicap at cap 20,000: Raiko's scores x {hi:.3f} makes his team 50% (x1.00 = {win_m(1)*100:.0f}%)")
