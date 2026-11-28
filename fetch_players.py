"""Step 1: top 300 Turkish players (osu! standard, performance ranking)."""
import json
from api import Osu, ROOT

osu = Osu()
players = []
for page in range(1, 7):
    d = osu.get("/rankings/osu/performance", {"country": "TR", "cursor[page]": page})
    for r in d["ranking"]:
        u = r["user"]
        players.append({
            "osu_id": u["id"], "username": u["username"],
            "pp": r["pp"], "global_rank": r["global_rank"],
            "country_rank": len(players) + 1,
            "accuracy": r["hit_accuracy"], "play_count": r["play_count"],
            "avatar": u.get("avatar_url"),
        })
players = players[:300]
(ROOT / "data" / "players.json").write_text(json.dumps(players, indent=1), encoding="utf-8")
print(len(players), players[0], players[-1], "calls", osu.calls)
