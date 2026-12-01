"""Profile badges for the top Turkish players, and the rank -> pp curve, for the BWS page
(seed = rank ^ (0.9937 ^ (badges²))).
Only the top TOP_N (default 150) by pp are fetched; everyone else counts as 0 badges.
Writes data/badges.json {osu_id: [all badge descriptions]} and adds to every dashboard/data*.json:
  players[].bd     tournament badge count (mapping, pooling and other contribution badges are
                   left out, see api.tourney_badges)
  model.bws_pp     the rank -> pp curve BWS pp is read from (bws_curve below)
so no rebuild is needed (build.py adds both too)."""
import json
import math
import os

import numpy as np

from api import Osu, ROOT, tourney_badges

TOP_N = int(os.environ.get("TOP_N", 150))


def bws_curve(osu=None):
    """pp at global rank r, as a cubic in ln r: pp = c0 + c1·x + c2·x² + c3·x³, x = ln r.
    Fitted on the TR snapshot (data/players.json) plus the global top 50 (osu! performance
    ranking, page 1), so it covers BWS ranks up to #1. Each decade of rank (1–9, 10–99, …)
    carries equal weight, so the 50 top players count as much as the thousands of TR players.
    The dashboard-wide pp_rank fit (a straight line in ln r) stays as it is; this curve is only
    used for the BWS rank -> pp step."""
    osu = osu or Osu()
    tr = json.loads((ROOT / "data" / "players.json").read_text(encoding="utf-8"))
    top = (osu.get("/rankings/osu/performance", {"cursor[page]": 1}) or {}).get("ranking", [])
    pts = [(p["global_rank"], p["pp"]) for p in tr if p.get("global_rank")]
    pts += [(e["global_rank"], e["pp"]) for e in top if e.get("global_rank")]
    r = np.array([p[0] for p in pts], float)
    y = np.array([p[1] for p in pts], float)
    x = np.log(r)
    dec = np.floor(np.log10(r))
    w = np.array([1 / np.sum(dec == d) for d in dec])
    c = np.polyfit(x, y, 3, w=np.sqrt(w))[::-1]       # ascending: c0, c1, c2, c3
    # the curve must fall with rank everywhere it is used (slope < 0 on ln r in [0, ln 1e6])
    xs = np.linspace(0, math.log(1e6), 400)
    assert np.all(c[1] + 2 * c[2] * xs + 3 * c[3] * xs ** 2 < 0), "BWS pp curve is not monotone"
    res = y - np.polyval(c[::-1], x)
    return {"c": [round(float(v), 4) for v in c], "n": len(pts), "n_top": len(top),
            "rank_range": [int(r.min()), int(r.max())], "rmse": round(float(np.sqrt(np.mean(res ** 2))), 1)}


def main():
    players = json.loads((ROOT / "data" / "players.json").read_text(encoding="utf-8"))[:TOP_N]
    osu = Osu()
    out = {}
    for i, p in enumerate(players):
        u = osu.get(f"/users/{p['osu_id']}/osu", {"key": "id"}) or {}
        out[str(p["osu_id"])] = [b.get("description", "") for b in u.get("badges") or []]
        if out[str(p["osu_id"])]:
            print(f"{i+1:4} {p['username']:20} {len(out[str(p['osu_id'])])}")
    (ROOT / "data" / "badges.json").write_text(json.dumps(out, indent=1, ensure_ascii=False), encoding="utf-8")
    print(len(out), "profiles,", sum(1 for v in out.values() if tourney_badges(v)), "with tournament badges")
    curve = bws_curve(osu)
    print("BWS pp curve", curve, "calls", osu.calls)

    for f in sorted((ROOT / "dashboard").glob("data*.json")):
        d = json.loads(f.read_text(encoding="utf-8"))
        for p in d["players"]:
            b = out.get(str(p.get("id")))
            if b is not None:
                p["bd"] = len(tourney_badges(b))
            else:
                p.pop("bd", None)
        d.setdefault("counts", {})["badges_top"] = TOP_N
        d["model"]["bws_pp"] = curve
        f.write_text(json.dumps(d, separators=(",", ":")), encoding="utf-8")
        print("patched", f.name)


if __name__ == "__main__":
    main()
