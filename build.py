"""Step 5: fit, bootstrap, cross-validate, and write dashboard/data.json for the
dashboard page (the cap-formula maths runs live in the page).
Run with OFFLINE=1 to read only the cache.
"""
import json
import math
from collections import defaultdict

import numpy as np

import analyze as A
import exp_cv
from api import ROOT

OUT = ROOT / "dashboard"
OUT.mkdir(exist_ok=True)
rng = np.random.default_rng(7)

players, tgt, pinfo, mapinfo, obs, stats_obs, matches, n_stats_maps = A.load()
print(f"{len(obs)} scores, {len(mapinfo)} map versions, {len(stats_obs)} worldwide samples ({n_stats_maps} maps)")
F = A.fit(players, tgt, pinfo, mapinfo, obs, stats_obs, verbose=True)
pidx = F["pidx"]
cA, cB, cT = F["cA"], F["cB"], F["cT"]

# ------------------------------------------------------------ bootstrap over matches
match_list = sorted({o[4] for o in obs})
mpos = {m: i for i, m in enumerate(match_list)}
m_of = np.array([mpos[o[4]] for o in obs])
boot = []
for bi in range(40):
    wm = rng.poisson(1.0, len(match_list)).astype(float)
    boot.append(A.fit(players, tgt, pinfo, mapinfo, obs, stats_obs, iters=40, boot_w=wm[m_of])["theta"])
boot = np.array(boot)
print("bootstrap done")

# ------------------------------------------------------------ cross-validation
cv = exp_cv.run({"model": {}, "logit_link": {"link": "logit"}, "no_trend": {"trend": False}})
print("cv", cv)

# ------------------------------------------------------------ players
acc_mean = float(np.mean([p["accuracy"] for p in players]))
per = defaultdict(lambda: {"n": 0, "maps": set(), "matches": set(), "tours": set(), "last": ""})
for o in obs:
    if o[0] in tgt:
        d = per[o[0]]
        d["n"] += 1; d["maps"].add(o[1]); d["matches"].add(o[4]); d["tours"].add(matches[o[4]]["tour"])
        d["last"] = max(d["last"], o[6][:10])
rows = []
for p in players:
    oid = p.get("otr_id")
    prior = float(cT[0] + cT[1] * A.prior_x(p["pp"], F["prior_shape"]) + cT[2] * p["accuracy"])
    d = per.get(oid)
    if d and oid in pidx:
        i = pidx[oid]
        theta = float(F["theta"][i])
        sd = float(max(F["theta_sd"][i], np.std(boot[:, i])))
        trend = float(F["delta"][i])
    else:
        theta, sd, trend = prior, math.sqrt(F["tau"]["T"]), 0.0
    rows.append({
        "u": p["username"], "id": p["osu_id"], "cr": p["country_rank"], "gr": p["global_rank"],
        "pp": round(p["pp"], 1), "acc": round(p["accuracy"], 2),
        "th": round(theta, 3), "sd": round(sd, 3), "tr": round(trend, 3), "prior": round(prior, 3),
        "n": d["n"] if d else 0, "maps": len(d["maps"]) if d else 0, "m": len(d["matches"]) if d else 0,
        "tours": sorted(d["tours"])[:12] if d else [], "last": d["last"] if d else None,
        "otr": bool(oid), "rating": round(p["otr_rating"]) if p.get("otr_rating") else None,
    })

# ------------------------------------------------------------ shared-map head to head (TR vs TR)
by_game = defaultdict(dict)
for o in obs:
    if o[0] in tgt:
        by_game[o[5]][o[0]] = o[7]
h2h = defaultdict(lambda: [0, 0])
for g, d in by_game.items():
    ps = sorted(d)
    for x in range(len(ps)):
        for y in range(x + 1, len(ps)):
            a, b = ps[x], ps[y]
            h2h[(a, b)][1] += 1
            h2h[(a, b)][0] += d[a] > d[b]
name = {p: tgt[p]["username"] for p in tgt}

# ------------------------------------------------------------ each TR player's scores (drill-down)
scores = defaultdict(list)
for o in obs:
    if o[0] in tgt:
        mi = mapinfo[o[1]]
        scores[name[o[0]]].append([o[6][:10], round(mi["sr"], 2), round(o[7], 3), matches[o[4]]["tour"][:40]])
scores = {k: sorted(v)[-80:] for k, v in scores.items()}

# ------------------------------------------------------------ pool level and pp-vs-rank
srs_recent = [mapinfo[o[1]]["sr"] for o in obs if o[0] in tgt and o[3] > 0.5]
r = np.array([p["global_rank"] for p in players]); pp = np.array([p["pp"] for p in players])
ppc = np.linalg.lstsq(np.c_[np.ones(len(r)), np.log(r)], pp, rcond=None)[0]

out = {
    "generated": A.NOW.strftime("%Y-%m-%d"),
    "counts": {"scores": len(obs), "scores_tr": sum(1 for o in obs if o[0] in tgt), "map_versions": len(mapinfo),
               "matches": len(match_list), "tournaments": len({m["tid"] for m in matches.values()}),
               "stats_samples": len(stats_obs), "stats_maps": n_stats_maps,
               "measured": sum(1 for x in rows if x["n"] > 0), "on_otr": sum(x["otr"] for x in rows),
               "opponents": len(F["pids"]) - len(tgt)},
    "model": {"cA": cA.tolist(), "cB": cB.tolist(), "sigma": F["sigma"], "cT": cT.tolist(),
              "tauT": math.sqrt(F["tau"]["T"]), "acc_mean": acc_mean, "prior_form": F["prior_shape"],
              "pp_range": [float(pp.min()), float(pp.max())], "pp_rank": ppc.tolist()},
    "pool": {"median": float(np.median(srs_recent)), "p25": float(np.percentile(srs_recent, 25)),
             "p75": float(np.percentile(srs_recent, 75))},
    "cv": cv,
    "players": rows,
    "h2h": [[name[a], name[b], int(w), n] for (a, b), (w, n) in h2h.items() if n >= 5],
    "scores": scores,
}
(OUT / "data.json").write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
print("snapshot", A.export_snapshot(F, mapinfo, obs))
print("wrote", OUT / "data.json", round((OUT / "data.json").stat().st_size / 1024), "KB")
