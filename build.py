"""Step 5: fit, bootstrap, cross-validate, and write the dashboard data (the
cap-formula maths runs live in the page). One run per dataset (analyze.DATASETS):
    all   -> dashboard/data.json        + model/model.json
    fixed -> dashboard/data-fixed.json  + model/model-fixed.json
The dashboard's "Data" switch in the top bar picks between them.
Run with OFFLINE=1 to read only the cache; `python build.py fixed` builds one.
"""
import json
import math
from collections import defaultdict

import numpy as np

import analyze as A
import exp_cv
import par
import skills as SK
from api import ROOT

OUT = ROOT / "dashboard"
OUT.mkdir(exist_ok=True)


def data_name(ds):
    return "data.json" if ds == "all" else f"data-{ds}.json"


STAB_MIN_PLAYERS, STAB_MIN_R = 15, 0.4


def skill_stability(sk0, sk1, X, obs, hv, pidx, tgt):
    """Per skill: correlation across TR players of the adjustment estimated on
    two halves of their matches (players with 8+ scores on maps that test it
    in each half). None when fewer than STAB_MIN_PLAYERS such players."""
    op = np.array([pidx[o[0]] for o in obs])
    out = []
    for k in range(X.shape[1]):
        hit = np.abs(X[:, k]) > 0.5
        c0 = np.bincount(op[hit & (hv == 0)], minlength=len(pidx))
        c1 = np.bincount(op[hit & (hv == 1)], minlength=len(pidx))
        ok = [pidx[p] for p in tgt if p in pidx and c0[pidx[p]] >= 8 and c1[pidx[p]] >= 8]
        out.append(round(float(np.corrcoef(sk0[ok, k], sk1[ok, k])[0, 1]), 3) if len(ok) >= STAB_MIN_PLAYERS else None)
    return out


def build(ds):
    A.use(ds)
    cfg = A.DATASETS[ds]
    out_path = OUT / data_name(ds)
    print(f"=== dataset {ds}: {cfg['label']}")
    rng = np.random.default_rng(7)

    players, tgt, pinfo, mapinfo, obs, stats_obs, matches, n_stats_maps = A.load()
    print(f"{len(obs)} scores, {len(mapinfo)} map versions, {len(stats_obs)} worldwide samples ({n_stats_maps} maps)")
    # skill profile features (skills.py / mapclass.py); maps without a .osu file add nothing
    prof, pscales = SK.map_profiles(mapinfo)
    X, xmu, xsd = SK.features(obs, mapinfo, prof)
    print(f"skill profiles: {len(prof)} map versions, {np.mean(np.abs(X).sum(1) > 0):.0%} of scores covered")
    F = A.fit(players, tgt, pinfo, mapinfo, obs, stats_obs, verbose=True, skill_x=X)
    pidx = F["pidx"]
    cA, cB, cT = F["cA"], F["cB"], F["cT"]

    # ------------------------------------------------------------ bootstrap over matches
    match_list = sorted({o[4] for o in obs})
    mpos = {m: i for i, m in enumerate(match_list)}
    m_of = np.array([mpos[o[4]] for o in obs])
    jobs = []
    for bi in range(40):
        wm = rng.poisson(1.0, len(match_list)).astype(float)
        jobs.append(({"iters": 40, "boot_w": wm[m_of], "skill_x": X}, ["theta"]))
    # plus two fits on random halves of the matches: is each skill a stable trait?
    hrng = np.random.default_rng(11)
    hv = np.array([{m: hrng.integers(2) for m in match_list}[o[4]] for o in obs])
    jobs += [({"iters": 40, "boot_w": (hv == h).astype(float), "skill_x": X}, ["sk"]) for h in (0, 1)]
    res = par.fits((players, tgt, pinfo, mapinfo, obs, stats_obs), jobs, ds)
    boot = np.array([r["theta"] for r in res[:-2]])
    print("bootstrap done")
    stab = skill_stability(res[-2]["sk"], res[-1]["sk"], X, obs, hv, pidx, tgt)
    print("skill stability across halves:", dict(zip(SK.SKILLS, stab)))

    # ------------------------------------------------------------ cross-validation
    cv = exp_cv.run({"model": {"skill_x": X}, "no_skills": {}, "logit_link": {"link": "logit", "skill_x": X},
                     "no_trend": {"trend": False, "skill_x": X}}, ds=ds)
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
            sk, sks = F["sk"][i], F["sk_sd"][i]
        else:
            theta, sd, trend = prior, math.sqrt(F["tau"]["T"]), 0.0
            sk = sks = None
        rows.append({
            "u": p["username"], "id": p["osu_id"], "cr": p["country_rank"], "gr": p["global_rank"],
            "pp": round(p["pp"], 1), "acc": round(p["accuracy"], 2),
            "th": round(theta, 3), "sd": round(sd, 3), "tr": round(trend, 3), "prior": round(prior, 3),
            "n": d["n"] if d else 0, "maps": len(d["maps"]) if d else 0, "m": len(d["matches"]) if d else 0,
            "tours": sorted(d["tours"])[:12] if d else [], "last": d["last"] if d else None,
            "otr": bool(oid), "rating": round(p["otr_rating"]) if p.get("otr_rating") else None,
            # skill adjustments (skill units per 1 sd of each skill feature) and their sd
            "sk": [round(float(v), 4) for v in sk] if sk is not None else None,
            "sks": [round(float(v), 4) for v in sks] if sks is not None else None,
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
        "dataset": {"id": ds, "label": cfg["label"], "window": cfg["window"], "desc": cfg["desc"]},
        "counts": {"scores": len(obs), "scores_tr": sum(1 for o in obs if o[0] in tgt), "map_versions": len(mapinfo),
                   "matches": len(match_list), "tournaments": len({m["tid"] for m in matches.values()}),
                   "stats_samples": len(stats_obs), "stats_maps": n_stats_maps,
                   "measured": sum(1 for x in rows if x["n"] > 0), "on_otr": sum(x["otr"] for x in rows),
                   "opponents": len(F["pids"]) - len(tgt)},
        "model": {"cA": cA.tolist(), "cB": cB.tolist(), "sigma": F["sigma"], "cT": cT.tolist(),
                  "tauT": math.sqrt(F["tau"]["T"]), "acc_mean": acc_mean, "prior_form": F["prior_shape"],
                  "pp_range": [float(pp.min()), float(pp.max())], "pp_rank": ppc.tolist(),
                  "skills": {"names": SK.SKILLS, "labels": [SK.LABELS[k] for k in SK.SKILLS],
                             "mu": xmu.tolist(), "sd": xsd.tolist(), "tau": F["tau_s"].tolist(),
                             "pattern_scales": pscales.tolist(), "maps_profiled": len(prof),
                             "stability": stab, "stable": [s is not None and s >= STAB_MIN_R for s in stab],
                             "stable_rule": f"r >= {STAB_MIN_R} across halves, {STAB_MIN_PLAYERS}+ players"}},
        "pool": {"median": float(np.median(srs_recent)), "p25": float(np.percentile(srs_recent, 25)),
                 "p75": float(np.percentile(srs_recent, 75))},
        "cv": cv,
        "players": rows,
        "h2h": [[name[a], name[b], int(w), n] for (a, b), (w, n) in h2h.items() if n >= 5],
        "scores": scores,
    }
    out_path.write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
    print("snapshot", A.export_snapshot(F, mapinfo, obs))
    print("wrote", out_path, round(out_path.stat().st_size / 1024), "KB")


if __name__ == "__main__":
    import sys
    for ds in (sys.argv[1:] or list(A.DATASETS)):
        build(ds)
