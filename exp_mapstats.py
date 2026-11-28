"""Does o!TR beatmap-stats data help? 5-fold CV by match, with vs without the
worldwide samples: (1) error of predicted share on held-out scores, split by
how often the map appears in the training folds; (2) game-winner accuracy."""
import math
from collections import defaultdict
import numpy as np
import analyze as A

players, tgt, pinfo, mapinfo, obs, st, matches, _ = A.load()
rng = np.random.default_rng(7)
ml = sorted({o[4] for o in obs}); fold = {m: rng.integers(5) for m in ml}
res = {"with": defaultdict(list), "without": defaultdict(list)}
for k in range(5):
    w = np.array([0.0 if fold[o[4]] == k else 1.0 for o in obs])
    train_cnt = defaultdict(int)
    for o, wi in zip(obs, w):
        if wi: train_cnt[o[1]] += 1
    for name, so in (("with", st), ("without", [])):
        F = A.fit(players, tgt, pinfo, mapinfo, obs, so, iters=40, boot_w=w)
        ki = {kk: i for i, kk in enumerate(F["keys"])}
        for o, wi in zip(obs, w):
            if wi: continue
            if o[0] not in tgt: continue          # judge on Turkish players' scores
            i, j = F["pidx"][o[0]], ki[o[1]]
            tg = -A.years_ago(o[6])
            pred = F["a"][j] + F["b"][j] * (F["theta"][i] + F["delta"][i] * tg)
            n = train_cnt[o[1]]
            b = "0 (map unseen)" if n == 0 else "1-4" if n < 5 else "5-19" if n < 20 else "20+"
            res[name][b].append(pred - o[7]); res[name]["all"].append(pred - o[7])
for b in ["0 (map unseen)", "1-4", "5-19", "20+", "all"]:
    e1, e0 = np.array(res["with"][b]), np.array(res["without"][b])
    print(f"{b:15s} n={len(e1):5d}  error with stats {np.sqrt(np.mean(e1**2))*100:5.2f} pts  without {np.sqrt(np.mean(e0**2))*100:5.2f} pts   bias with {np.mean(e1)*100:+.2f} without {np.mean(e0)*100:+.2f}")
