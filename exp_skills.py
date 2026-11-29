"""Does the skill-profile model earn its keep? (cache only)

1. Held-out score error: matches split into 5 folds; fit without a fold, then
   predict every score in it. Compared with and without skill profiles, for
   TR players and for everyone (weighted by recency, like the fit).
2. Stability: matches split into two random halves; each TR player's skill
   adjustments estimated on each half; correlation across players, per skill.
"""
import numpy as np

import analyze as A
import par
import skills as SK


def predict(F, obs, X, idx):
    kidx = {k: i for i, k in enumerate(F["keys"])}
    out = np.empty(len(idx))
    for n, i in enumerate(idx):
        o = obs[i]; p = F["pidx"][o[0]]; m = kidx[o[1]]
        th = F["theta"][p] + F["delta"][p] * -A.years_ago(o[6])
        if F.get("sk") is not None and X is not None and F["sk"].shape[1]:
            th += float(X[i] @ F["sk"][p])
        out[n] = min(1.02, max(0.005, F["a"][m] + F["b"][m] * th))
    return out


def run(folds_n=5, seed=11):
    players, tgt, pinfo, mapinfo, obs, st, matches, _ = A.load()
    prof, _ = SK.map_profiles(mapinfo)
    X, _, _ = SK.features(obs, mapinfo, prof)
    cover = np.abs(X).sum(1) > 0
    rng = np.random.default_rng(seed)
    mids = sorted({o[4] for o in obs}); fold = {m: rng.integers(folds_n) for m in mids}
    of = np.array([fold[o[4]] for o in obs]); y = np.array([min(o[7], 1.05) for o in obs])
    w = np.array([o[3] for o in obs]); is_tr = np.array([o[0] in tgt for o in obs])
    err = {"base": np.zeros(len(obs)), "skills": np.zeros(len(obs))}
    half = {m: rng.integers(2) for m in mids}; hv = np.array([half[o[4]] for o in obs])
    # all fits at once, in parallel: 5 folds x (base, skills) + two halves
    jobs = []
    for k in range(folds_n):
        bw = (of != k).astype(float)
        jobs += [({"iters": 40, "boot_w": bw}, None), ({"iters": 40, "boot_w": bw, "skill_x": X}, None)]
    jobs += [({"iters": 40, "boot_w": (hv == h).astype(float), "skill_x": X}, None) for h in (0, 1)]
    jobs += [({"iters": 40, "skill_x": X}, None)]          # full fit: who is a specialist
    R = par.fits((players, tgt, pinfo, mapinfo, obs, st), jobs)
    for k in range(folds_n):
        idx = np.where(of == k)[0]
        err["base"][idx] = y[idx] - predict(R[2 * k], obs, None, idx)
        err["skills"][idx] = y[idx] - predict(R[2 * k + 1], obs, X, idx)
    print(f"\nscores with a skill profile: {cover.mean():.0%}")
    for nm, sel in [("TR players", is_tr), ("everyone", np.ones(len(obs), bool)), ("TR, profiled maps", is_tr & cover)]:
        rb = np.sqrt(np.average(err["base"][sel] ** 2, weights=w[sel]))
        rs = np.sqrt(np.average(err["skills"][sel] ** 2, weights=w[sel]))
        print(f"held-out RMSE {nm:18s} base {rb*1e6:7,.0f}  skills {rs*1e6:7,.0f}  ({(rs/rb-1)*100:+.1f}%)  n={sel.sum()}")

    # specialists: how uneven is each TR player's profile? (rms of their skill
    # adjustments, in score points at a typical map, from the full fit)
    Ff = R[-1]
    op_all = np.array([Ff["pidx"][o[0]] for o in obs])
    spread = np.sqrt((Ff["sk"] ** 2).mean(1))
    trp = sorted({Ff["pidx"][p] for p in tgt if p in Ff["pidx"]} & set(op_all[is_tr]))
    cut = np.quantile(spread[trp], [1 / 3, 2 / 3])
    print("\nTR players by how uneven their skill profile is (thirds):")
    for nm, lo, hi in [("all-rounders", -1, cut[0]), ("middle", cut[0], cut[1]), ("specialists", cut[1], 1e9)]:
        grp = {i for i in trp if lo < spread[i] <= hi}
        sel = is_tr & np.isin(op_all, list(grp))
        rb = np.sqrt(np.average(err["base"][sel] ** 2, weights=w[sel]))
        rs = np.sqrt(np.average(err["skills"][sel] ** 2, weights=w[sel]))
        print(f"  {nm:13s} base {rb*1e6:7,.0f}  skills {rs*1e6:7,.0f}  ({(rs/rb-1)*100:+.1f}%)  players {len(grp)}, scores {sel.sum()}")
    name = {Ff["pidx"][p]: tgt[p]["username"] for p in tgt if p in Ff["pidx"]}
    print("  most uneven profiles (held-out error without -> with skills):")
    for i in sorted(trp, key=lambda i: -spread[i])[:12]:
        sel = is_tr & (op_all == i)
        rb = np.sqrt(np.average(err["base"][sel] ** 2, weights=w[sel])); rs = np.sqrt(np.average(err["skills"][sel] ** 2, weights=w[sel]))
        print(f"    {name.get(i, i):16s} {rb*1e6:7,.0f} -> {rs*1e6:7,.0f}  ({(rs/rb-1)*100:+.1f}%)  scores {sel.sum()}")

    # stability across halves
    F0, F1, Ff = R[-3], R[-2], R[-1]
    op = np.array([F0["pidx"][o[0]] for o in obs])
    print("\nstability of TR players' skill adjustments across two halves of their matches:")
    for k, nm in enumerate(SK.SKILLS):
        ok = [F0["pidx"][p] for p in tgt if p in F0["pidx"]
              and np.sum((op == F0["pidx"][p]) & (hv == 0) & (np.abs(X[:, k]) > 0.5)) >= 8
              and np.sum((op == F0["pidx"][p]) & (hv == 1) & (np.abs(X[:, k]) > 0.5)) >= 8]
        if len(ok) < 8:
            print(f"  {nm:12s} too few players with data on both halves ({len(ok)})"); continue
        r = np.corrcoef(F0["sk"][ok, k], F1["sk"][ok, k])[0, 1]
        print(f"  {nm:12s} r = {r:+.2f}  (players {len(ok)})")


if __name__ == "__main__":
    run()
