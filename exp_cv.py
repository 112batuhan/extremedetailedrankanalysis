"""Cross-validated game-winner prediction for model variants (cache only)."""
import math, sys, json
from collections import defaultdict
import numpy as np
import analyze as A

def run(variants, folds_n=5, seed=7):
    players, tgt, pinfo, mapinfo, obs, st, matches, _ = A.load()
    rng = np.random.default_rng(seed)
    mlist = sorted({o[4] for o in obs}); folds = {m: rng.integers(folds_n) for m in mlist}
    team, rb = {}, {}
    otr = A.OTR()
    for mid in mlist:
        m = otr.get(f"/matches/{mid}")
        for ra in m.get("ratingAdjustments", []): rb[(mid, ra["playerId"])] = ra["ratingBefore"]
        for g in m["games"]:
            for s in g.get("scores", []): team[(g["id"], s["playerId"])] = (s.get("team") or 0, s["score"])
    games = defaultdict(list)
    for o in obs: games[o[5]].append(o)
    res = {name: [0, 0] for name in variants}; res["otr_before"] = [0, 0]
    for k in range(folds_n):
        w = np.array([0.0 if folds[o[4]] == k else 1.0 for o in obs])
        fits = {name: A.fit(players, tgt, pinfo, mapinfo, obs, st, iters=40, boot_w=w, **kw) for name, kw in variants.items()}
        idx = {name: {kk: i for i, kk in enumerate(F["keys"])} for name, F in fits.items()}
        for gid, sc in games.items():
            if folds[sc[0][4]] != k: continue
            sides = defaultdict(list)
            for o in sc:
                t, raw = team.get((gid, o[0]), (0, 0)); sides[t if t else o[0]].append((o[0], raw, o[1]))
            if len(sides) != 2: continue
            (_, l1), (_, l2) = sides.items()
            if len(l1) != len(l2): continue
            actual = sum(x[1] for x in l1) > sum(x[1] for x in l2)
            r1 = [rb.get((sc[0][4], p)) for p, _, _ in l1]; r2 = [rb.get((sc[0][4], p)) for p, _, _ in l2]
            if None in r1 or None in r2 or sum(r1) == sum(r2): continue
            res["otr_before"][0] += (sum(r1) > sum(r2)) == actual; res["otr_before"][1] += 1
            tg = -A.years_ago(sc[0][6])
            for name, F in fits.items():
                def ps(l):
                    kk = idx[name][l[0][2]]
                    tot = 0
                    for p, _, _ in l:
                        i = F["pidx"][p]
                        sk = F["theta"][i] + F["delta"][i] * tg
                        if F["tv_rating"] != "none" and (F["tv_rating"] == "all" or not F["is_t"][i]):
                            r0, rn = F["rating"][i], rb.get((sc[0][4], p))
                            if rn is not None and not np.isnan(r0):
                                sk += F["g"][1] * (rn - r0)
                        lin = F["a"][kk] + F["b"][kk]*sk
                        tot += lin if F["link"] == "linear" else 1/(1+math.exp(-lin))
                    return tot
                res[name][0] += (ps(l1) > ps(l2)) == actual; res[name][1] += 1
    return {n: (round(a / b, 4), b) for n, (a, b) in res.items()}

if __name__ == "__main__":
    print(run({"model": {}}))
