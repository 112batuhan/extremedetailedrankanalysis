"""Step 3e: osu!'s player-voted beatmap tags (e.g. streams/stamina,
tech/finger control) for every map we have a .osu file for. Used by
calibrate.py as an outside check on mapclass.py. One /beatmapsets/{id} call
per set (the multi-beatmap endpoint leaves tags out); cached + resumable.
Only ranked/loved/qualified maps carry votes; customs have none.
Writes data/beatmap_tags.json: {beatmap_id: {tag name: votes}}."""
import json
import re

import mapclass as C
from api import Osu, ROOT

osu = Osu()


def log(*a):
    print(*a, flush=True)


sets, no_set = {}, []
for f in C.FILES.glob("*.osu"):
    t = f.read_text(encoding="utf-8", errors="replace")
    m = re.search(r"^BeatmapSetID:\s*(\d+)", t, re.M)
    if m and int(m.group(1)) > 0:
        sets.setdefault(int(m.group(1)), []).append(int(f.stem))
    else:
        no_set.append(int(f.stem))
for bid in no_set:  # old files without a set id: ask the API once
    b = osu.get(f"/beatmaps/{bid}")
    if b and b.get("beatmapset_id"):
        sets.setdefault(b["beatmapset_id"], []).append(bid)
tagnames = {x["id"]: x["name"] for x in osu.get("/tags")["tags"]}
log(f"{len(sets)} beatmap sets")
out = {}
for i, (sid, bids) in enumerate(sorted(sets.items())):
    bs = osu.get(f"/beatmapsets/{sid}") or {}
    for b in bs.get("beatmaps") or []:
        if b["id"] in bids and b.get("top_tag_ids"):
            out[b["id"]] = {tagnames.get(x["tag_id"], str(x["tag_id"])): x["count"] for x in b["top_tag_ids"]}
    if i % 100 == 0:
        log(f"sets {i}/{len(sets)} tagged maps so far {len(out)} calls={osu.calls}")
(ROOT / "data" / "beatmap_tags.json").write_text(json.dumps(out, indent=0), encoding="utf-8")
log("done", len(out), "tagged maps; calls", osu.calls)
