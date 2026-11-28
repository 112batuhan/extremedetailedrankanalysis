"""Step 3b: o!TR beatmap stats for every map in the relevant matches, and an
osu! API fallback for games where o!TR has no scores. Cached + resumable."""
import json

from api import OTR, Osu, ROOT

DATA = ROOT / "data"
otr, osu = OTR(), Osu()
match_ids = json.loads((DATA / "match_ids.json").read_text())


def log(*a):
    print(*a, flush=True)


beatmaps, missing = set(), []
for mid in match_ids:
    m = otr.get(f"/matches/{mid}")
    if not m:
        continue
    empty = False
    for g in m["games"]:
        if g["ruleset"] != 0 or g["scoringType"] != 3:
            continue
        if g.get("beatmapId"):
            beatmaps.add(g["beatmapId"])
        # o!TR keeps rejected games (warmups etc.) without scores; only a
        # verified game with no scores is real missing data
        if not g.get("scores") and g.get("verificationStatus") in (2, 4):
            empty = True
    if empty:
        missing.append(m["osuId"])
log(f"{len(beatmaps)} beatmaps, {len(missing)} matches need osu! fallback")

for i, mo in enumerate(missing):
    after, events = None, []
    while True:
        d = osu.get(f"/matches/{mo}", {"after": after, "limit": 100} if after else {"limit": 100})
        if not d:
            break
        ev = d.get("events", [])
        events += ev
        if not ev or ev[-1]["id"] >= d.get("latest_event_id", 0):
            break
        after = ev[-1]["id"]
    if i % 10 == 0:
        log(f"osu {i}/{len(missing)} calls={osu.calls}")

for i, b in enumerate(sorted(beatmaps)):
    otr.get(f"/beatmaps/{b}/stats")
    if i % 50 == 0:
        log(f"stats {i}/{len(beatmaps)} calls={otr.calls}")
(DATA / "osu_fallback_ids.json").write_text(json.dumps(missing))
log("done", otr.calls, osu.calls)
