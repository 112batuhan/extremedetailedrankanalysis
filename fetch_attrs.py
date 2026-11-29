"""Step 3c: osu! difficulty attributes (aim, speed, slider factor, stream
notes, AR/OD) for every map version (beatmap + difficulty mods) in the
fetched matches. Feeds the skill-profile model. Cached + resumable; the
request matches serve.py's, so live map lookups reuse the same cache."""
import json

import analyze as A
from api import Osu

osu = Osu()


def log(*a):
    print(*a, flush=True)


A.use("all")  # every match: the widest set of map versions
_, _, _, mapinfo, *_ = A.load()
keys = sorted({(mi["osu"], mi["dm"]) for mi in mapinfo.values() if mi.get("osu")})
log(f"{len(keys)} map versions")
for i, (oid, dm) in enumerate(keys):
    osu.post(f"/beatmaps/{oid}/attributes", {"mods": dm, "ruleset": "osu"})
    if i % 100 == 0:
        log(f"attrs {i}/{len(keys)} calls={osu.calls}")
log("done", osu.calls)
