"""Step 1: top N Turkish players (osu! standard, performance ranking).
N defaults to 1000; set TOP_N to change it. The ranking is always fetched
fresh so all pages come from one consistent snapshot."""
import json
import os

from api import Osu, ROOT

TOP_N = int(os.environ.get("TOP_N", 1000))
osu = Osu()
players, seen = [], set()
for page in range(1, (TOP_N + 49) // 50 + 2):
    d = osu.get("/rankings/osu/performance", {"country": "TR", "cursor[page]": page}, use_cache=False)
    for r in (d or {}).get("ranking", []):
        u = r["user"]
        if u["id"] in seen:  # someone moved between pages while we paged
            continue
        seen.add(u["id"])
        players.append({
            "osu_id": u["id"], "username": u["username"],
            "pp": r["pp"], "global_rank": r["global_rank"],
            "accuracy": r["hit_accuracy"], "play_count": r["play_count"],
            "avatar": u.get("avatar_url"),
        })
    if len(players) >= TOP_N:
        break
players.sort(key=lambda p: -p["pp"])
players = players[:TOP_N]
for i, p in enumerate(players):
    p["country_rank"] = i + 1
(ROOT / "data" / "players.json").write_text(json.dumps(players, indent=1), encoding="utf-8")
print(len(players), players[0], players[-1], "calls", osu.calls)
