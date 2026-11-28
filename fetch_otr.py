"""Steps 2-3: o!TR match history for the top-N TR players, last 3 years,
osu! standard. Cached + resumable.

  A. /players/{osu}?keyType=osu            -> o!TR id (404 = not on o!TR)
  B. /players/{osu}/stats?dateMin=...      -> rating.adjustments: one entry per
                                              rated match, with its matchId
  C. /matches/{id}                         -> games, scores, beatmaps, rosters
  D. /tournaments/{id}                     -> pooled beatmaps with SR per mod
"""
import json
from datetime import datetime, timedelta, timezone

from api import OTR, ROOT

DATE_MIN = (datetime.now(timezone.utc) - timedelta(days=3 * 365)).strftime("%Y-%m-%d")
DATA = ROOT / "data"
otr = OTR()
players = json.loads((DATA / "players.json").read_text(encoding="utf-8"))


def log(*a):
    print(*a, flush=True)


match_ids, per_player = [], {}
for i, p in enumerate(players):
    prof = otr.get(f"/players/{p['osu_id']}", {"keyType": "osu"})
    p["otr_id"] = prof["id"] if prof else None
    if not prof:
        continue
    st = otr.get(f"/players/{p['osu_id']}/stats",
                 {"keyType": "osu", "ruleset": 0, "dateMin": DATE_MIN}) or {}
    adj = ((st.get("rating") or {}).get("adjustments")) or []
    mids = [a["matchId"] for a in adj if a.get("matchId")]
    per_player[p["osu_id"]] = mids
    p["otr_rating"] = (st.get("rating") or {}).get("rating")
    p["otr_matches_3y"] = len(mids)
    match_ids += mids
    if i % 25 == 0:
        log(f"A/B {i}/{len(players)} calls={otr.calls}")
match_ids = sorted(set(match_ids))
(DATA / "players.json").write_text(json.dumps(players, indent=1), encoding="utf-8")
(DATA / "match_ids.json").write_text(json.dumps(match_ids), encoding="utf-8")
log(f"A/B done: {sum(1 for p in players if p['otr_id'])} on o!TR, "
    f"{sum(1 for v in per_player.values() if v)} with matches, {len(match_ids)} unique matches, calls={otr.calls}")

tour_ids = set()
for i, mid in enumerate(match_ids):
    m = otr.get(f"/matches/{mid}")
    if m:
        tour_ids.add(m["tournamentId"])
    if i % 100 == 0:
        log(f"C {i}/{len(match_ids)} calls={otr.calls}")
log(f"C done calls={otr.calls}")

for i, tid in enumerate(sorted(tour_ids)):
    otr.get(f"/tournaments/{tid}")
    if i % 50 == 0:
        log(f"D {i}/{len(tour_ids)} calls={otr.calls}")
log(f"D done: {len(tour_ids)} tournaments, calls={otr.calls}")
