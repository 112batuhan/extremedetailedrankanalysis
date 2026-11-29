"""Local dashboard server with a live map predictor.

    python serve.py            -> http://localhost:8765

Serves dashboard/ and one API route:
    GET /api/map?id=<beatmap id or URL>&mods=<NM|HD|HR|DT|EZ|FL|HT|FM, combinable: HDHR>
    GET /api/maps?q=&skills=&tags=&mods=&sr_min=&sr_max=&sort=&dir=&offset=&limit=
searches the map catalog (model/maps.json, from maplist.py); see find_maps().
/api/map returns the map's expected-score curve (share = a + b * skill) and where it
came from:
    played  - played in the fetched o!TR matches: the map's own fitted curve
    samples - on o!TR with worldwide scores for these mods: curve fitted to them
    sr_only - not on o!TR (or no scores with these mods): typical curve for its
              star rating only
API keys come from .env locally or from environment variables when hosted
(e.g. Railway) and never reach the browser. Live lookups run one at a time
through the same rate-limited, cached clients as the fetch scripts (1 request
per 1.5 s per API), with a per-visitor cap of LOOKUPS_PER_IP per 10 minutes.
"""
import json
import math
import os
import re
import sys
import threading
import time
from collections import defaultdict, deque
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import analyze as A
import mapclass as MC
import skills as SK
from api import OTR, Osu, ROOT

PORT = int(os.environ.get("PORT", 8765))
HOST = os.environ.get("HOST", "127.0.0.1")
MOD_BITS = {"NF": 1, "EZ": 2, "HD": 8, "HR": 16, "DT": 64, "NC": 576, "HT": 256, "FL": 1024}
LOOKUPS_PER_IP = int(os.environ.get("LOOKUPS_PER_IP", 40))  # per 10 minutes
MAX_WAITING = 20  # live lookups queued at once before answering "busy"

# The fitted models, one per dataset (analyze.DATASETS), exported by build.py.
# A lookup picks one with ?data=; use_dataset() swaps the module-level model
# below, which is safe because live lookups run one at a time under api_lock.
MODELS = {}
for _ds in A.DATASETS:
    _snap_p = ROOT / "model" / ("model.json" if _ds == "all" else f"model-{_ds}.json")
    _data_p = ROOT / "dashboard" / ("data.json" if _ds == "all" else f"data-{_ds}.json")
    if _snap_p.exists() and _data_p.exists():
        MODELS[_ds] = (json.loads(_snap_p.read_text(encoding="utf-8")),
                       json.loads(_data_p.read_text(encoding="utf-8"))["model"])
SNAP = F = DM = None
g0 = g1 = SIG2 = 0.0
DS = "all"


def use_dataset(ds):
    global SNAP, F, DM, g0, g1, SIG2, DS
    DS = ds if ds in MODELS else "all"
    SNAP, DM = MODELS[DS]
    F = {"cA": SNAP["cA"], "cB": SNAP["cB"], "tau": SNAP["tau"], "sigma": SNAP["sigma"]}
    g0, g1 = SNAP["g"]
    SIG2 = SNAP["sigma"] ** 2


use_dataset("all")
otr, osu = OTR(), Osu()
api_lock = threading.Lock()   # one live lookup at a time keeps the throttles exact
state_lock = threading.Lock()
waiting = 0
hits = defaultdict(deque)
MAX_MATCHES = int(os.environ.get("MAX_MATCHES", 40))  # most recent matches used per player
for _ds, (_s, _) in MODELS.items():
    print(f"model {_ds} ready: {len(_s['maps'])} fitted map versions, sigma={_s['sigma']:.3f}", flush=True)


# Map catalog (maplist.py): every played map version with the skills the classifier labels it as testing.
_cat_p = ROOT / "model" / "maps.json"
CATALOG = json.loads(_cat_p.read_text(encoding="utf-8")) if _cat_p.exists() else {"skills": {"names": [], "labels": []}, "maps": []}
for _m in CATALOG["maps"]:   # search text, built once
    _m["_q"] = f"{_m['title'] or ''} {_m['id']}".lower()
    _m["_t"] = " ".join(_m["tags"]).lower()
print(f"map catalog: {len(CATALOG['maps'])} map versions", flush=True)
SORTS = {"n": lambda m: m["n"], "sr": lambda m: m["sr"], "title": lambda m: (m["title"] or "~").lower(),
         "last": lambda m: m["last"], "len": lambda m: m["len"] or 0, "bpm": lambda m: m["bpm"] or 0,
         "players": lambda m: m["players"]}


def _list(q, k):
    return [v.strip() for v in ",".join(q.get(k) or []).split(",") if v.strip()]


def _num(q, k):
    try:
        return float((q.get(k) or [""])[0])
    except ValueError:
        return None


def find_maps(q):
    """Filter the catalog. Every filter narrows (AND), except mods, where any listed mod set matches.
    q: name or beatmap ID (substring)    skills: classifier labels, e.g. jump,hd_flow (all must apply)
    tags: osu! community tags, substring per tag (all must match)    mods: e.g. HD,HDHR (exact, any)
    sr_min / sr_max: star rating with those mods    sort: n|sr|title|last|len|bpm|players|<skill>
    dir: asc|desc    offset, limit (<= 200). Facets count the filtered set."""
    names = CATALOG["skills"]["names"]
    text = (q.get("q") or [""])[0].strip().lower()
    want_sk = [names.index(k) for k in _list(q, "skills") if k in names]
    want_tags = [t.lower() for t in _list(q, "tags")]
    want_mods = {m.upper().replace("+", "") for m in _list(q, "mods")}
    lo, hi = _num(q, "sr_min"), _num(q, "sr_max")
    out = []
    for m in CATALOG["maps"]:
        if text and not all(w in m["_q"] for w in text.split()):
            continue
        if want_mods and m["mods"] not in want_mods:
            continue
        if lo is not None and m["sr"] < lo or hi is not None and m["sr"] > hi:
            continue
        if want_sk and not all(names[k] in m["skills"] for k in want_sk):
            continue
        if want_tags and not all(t in m["_t"] for t in want_tags):
            continue
        out.append(m)
    sort = (q.get("sort") or ["n"])[0]
    desc = (q.get("dir") or ["desc"])[0] != "asc"
    if sort in names:
        k = names.index(sort)
        key = lambda m: m["x"][k] if m["x"] else (-99 if desc else 99)
    else:
        key = SORTS.get(sort, SORTS["n"])
    out.sort(key=key, reverse=desc)
    fac_sk, fac_mods, fac_tags = defaultdict(int), defaultdict(int), defaultdict(int)
    for m in out:
        for k in m["skills"]:
            fac_sk[k] += 1
        fac_mods[m["mods"]] += 1
        for t in m["tags"]:
            fac_tags[t] += 1
    off = max(0, int(_num(q, "offset") or 0))
    lim = min(200, max(1, int(_num(q, "limit") or 50)))
    return {"total": len(out), "offset": off, "limit": lim, "skills": CATALOG["skills"],
            "facets": {"skills": dict(fac_sk), "mods": dict(sorted(fac_mods.items(), key=lambda kv: -kv[1])),
                       "tags": sorted(fac_tags.items(), key=lambda kv: -kv[1])[:60]},
            "maps": [{k: v for k, v in m.items() if not k.startswith("_")} for m in out[off:off + lim]]}


def parse_id(s):
    s = (s or "").strip()
    m = re.search(r"#osu/(\d+)", s) or re.search(r"/(?:b|beatmaps)/(\d+)", s) or re.fullmatch(r"(\d+)", s)
    return int(m.group(1)) if m else None


def parse_mods(s):
    s = (s or "NM").upper().replace("+", "")
    freemod = s.startswith("FM") or s.startswith("TB")
    if freemod:
        s = "HD"  # freemod: modelled as HD, the most common pick
    bits = 0
    for i in range(0, len(s), 2):
        bits |= MOD_BITS.get(s[i:i + 2], 0)
    return bits, freemod


def prior(sr):
    cA, cB = F["cA"], F["cB"]
    return cA[0] + cA[1] * sr + cA[2] * sr * sr, cB[0] + cB[1] * sr


def fit_from_samples(sr, samples):
    """2x2 Bayesian fit of (a, b) from o!TR worldwide samples, same as the model."""
    a0, b0 = prior(sr)
    ta, tb = F["tau"]["a"], F["tau"]["b"]
    S0 = S1 = S2 = Y0 = Y1 = 0.0
    for z, rating in samples:
        th = g0 + g1 * rating
        w = SNAP["stats_weight"] / (SIG2 + b0 * b0 * F["tau"]["O"])
        S0 += w; S1 += w * th; S2 += w * th * th; Y0 += w * z; Y1 += w * th * z
    A11, A12, A22 = S0 + 1 / ta, S1, S2 + 1 / tb
    r1, r2 = Y0 + a0 / ta, Y1 + b0 / tb
    det = A11 * A22 - A12 ** 2
    return (A22 * r1 - A12 * r2) / det, (A11 * r2 - A12 * r1) / det


def map_skills(bid, mods_s):
    """What this map version tests (mapclass patterns from the .osu file, in
    real time), as standardised skill features x plus readable tags. The .osu
    file is downloaded once (same throttle as other osu! calls) and cached."""
    sk = (DM or {}).get("skills")
    if not sk:
        return {}
    mods, _ = parse_mods(mods_s)
    dm = A.diffmods(mods)
    f = MC.FILES / f"{bid}.osu"
    if not f.exists() and not os.environ.get("OFFLINE"):
        import requests
        osu.t.wait()
        try:
            r = requests.get(f"https://osu.ppy.sh/osu/{bid}", timeout=30,
                             headers={"User-Agent": "tr-skill-index/1.0 (beatmap pattern analysis)"})
            if r.ok and b"[HitObjects]" in r.content:
                f.parent.mkdir(parents=True, exist_ok=True); f.write_bytes(r.content)
                MC._parsed.cache_clear(); MC._prepared.cache_clear()
        except Exception:
            pass
    raw = MC.raw_profile(bid, dm)
    if not raw:
        return {"skills_note": "No beatmap file, so no skill profile for this map."}
    W, d = raw
    pat, _ = MC.profile(W, __import__("numpy").array(sk["pattern_scales"]))
    feats = SK.raw_features({"p": pat, "d": d}, dm, mods)
    x = [round((v - m) / s, 3) for v, m, s in zip(feats, sk["mu"], sk["sd"])]
    order = sorted(range(len(x)), key=lambda k: -x[k])
    tags = [sk["labels"][k] for k in order[:3] if x[k] >= 0.8]
    return {"x": x, "tags": tags, "pattern": pat,
            "diag": {k: d[k] for k in ("ar", "cs", "longest_run", "long_streams", "bursts", "stream_ms", "sv_changes_per_min")}}


def predict_map(bid, mods_s):
    out = _predict_map(bid, mods_s)
    if "error" not in out:
        try:
            out.update(map_skills(bid, mods_s))
        except Exception as e:  # a profile is a bonus, never a reason to fail the lookup
            out["skills_note"] = f"Skill profile failed: {e}"
    if "sr" in out and out.get("status") != "played" and not 4.0 <= out["sr"] <= 9.0:
        out["label"] += " Its star rating is outside the 4–9★ range the model was fitted on, so treat this as a rough guess."
    return out


def _predict_map(bid, mods_s):
    mods, freemod = parse_mods(mods_s)
    dm = A.diffmods(mods)
    bm = osu.get(f"/beatmaps/{bid}")
    if not bm:
        return {"error": f"Beatmap {bid} was not found on osu!."}
    if bm.get("mode") != "osu":
        return {"error": f"Beatmap {bid} is a {bm.get('mode')} map; only osu! standard is modelled."}
    attr = osu.post(f"/beatmaps/{bid}/attributes", {"mods": dm, "ruleset": "osu"}) or {}
    sr = (attr.get("attributes") or {}).get("star_rating") or bm.get("difficulty_rating")
    bs = bm.get("beatmapset") or {}
    out = {"id": bid, "mods": mods_s.upper(), "freemod": freemod, "mult": A.mult(mods), "sr": round(sr, 2),
           "title": f"{bs.get('artist', '?')} - {bs.get('title', '?')} [{bm.get('version', '?')}]",
           "len": bm.get("hit_length"), "bpm": bm.get("bpm")}
    fitted = SNAP["maps"].get(f"{bid}:{dm}")
    if fitted:
        a, b, n = fitted
        out.update(status="played", a=a, b=b, n=n,
                   label=f"Played in the fetched o!TR matches ({n} scores): the map's own curve.")
        return out
    st = otr.get(f"/beatmaps/{bid}/stats", {"keyType": "osu"})
    if not st:
        a, b = prior(sr)
        out.update(status="sr_only", a=a, b=b, n=0,
                   label="Not on o!TR: estimated from star rating only.")
        return out
    samples = []
    for p in ((st.get("scoreSample") or {}).get("points")) or []:
        if A.diffmods(p["mods"]) != dm or p.get("rating") is None:
            continue
        share = p["score"] / (1e6 * A.mult(p["mods"]))
        if share >= 0.01:
            samples.append((min(share, 1.05), p["rating"]))
    if not samples:
        a, b = prior(sr)
        out.update(status="sr_only", a=a, b=b, n=0,
                   label="On o!TR but with no scores using these mods: estimated from star rating only.")
        return out
    a, b = fit_from_samples(sr, samples)
    out.update(status="samples", a=a, b=b, n=len(samples),
               label=f"Not in the fetched matches; fitted to {len(samples)} o!TR worldwide scores with these mods.")
    return out


def rate_player(ref):
    """Skill for any osu! player: pp/accuracy prior, updated with their o!TR
    ScoreV2 scores (map curves held fixed). Same scale as the dashboard."""
    ref = ref.strip().lstrip("@")
    m = re.search(r"/users/(\d+)", ref)
    key = (m.group(1), "id") if m else ((ref, "id") if ref.isdigit() else (ref, "username"))
    u = osu.get(f"/users/{key[0]}/osu", {"key": key[1]})
    if not u:
        return {"error": f"No osu! player called {ref}."}
    st = u.get("statistics") or {}
    pp, acc = st.get("pp") or 0, st.get("hit_accuracy") or 0
    if pp < 100:
        return {"error": f"{u['username']} has no osu! standard pp to work from."}
    cT = DM["cT"]
    px = pp / 1000 if DM.get("prior_form") == "pp" else math.log(pp)
    prior_th = cT[0] + cT[1] * px + cT[2] * acc
    tau2 = DM["tauT"] ** 2
    out = {"u": u["username"], "id": u["id"], "country": u.get("country_code"), "pp": round(pp, 1), "acc": round(acc, 2),
           "gr": st.get("global_rank"), "prior": round(prior_th, 3)}
    lo, hi = DM.get("pp_range") or (7000, 21000)
    warn = [] if lo <= pp <= hi else [f"{pp:,.0f}pp is outside the {lo:,.0f}–{hi:,.0f}pp range the pp formula was fitted on, so the pp-based part is extrapolated."]
    date_min = time.strftime("%Y-%m-%d", time.gmtime(time.time() - 3 * 365.25 * 86400))
    window = A.DATASETS[DS]["window"]
    prof = otr.get(f"/players/{u['id']}", {"keyType": "osu"})
    sw = sb = 0.0; n = n_curve = 0; mids = []
    if prof:
        # same 3-year request for every dataset (one cache entry); the dataset's
        # own date + roster filter is applied per match below
        pst = otr.get(f"/players/{u['id']}/stats", {"keyType": "osu", "ruleset": 0, "dateMin": date_min}) or {}
        adj = ((pst.get("rating") or {}).get("adjustments")) or []
        adj = sorted([a for a in adj if a.get("matchId")], key=lambda a: a["timestamp"], reverse=True)
        for a in adj:  # newest first, the most recent MAX_MATCHES matches in the dataset
            if len(mids) >= MAX_MATCHES:
                break
            mt = otr.get(f"/matches/{a['matchId']}")
            if not mt or not A.match_ok(mt, otr, DS):
                continue
            mids.append(a["matchId"])
            for g in mt["games"]:
                if g["ruleset"] != 0 or g["scoringType"] != 3 or g.get("verificationStatus") not in (2, 4):
                    continue
                bm = g.get("beatmap") or {}
                for sc in g.get("scores", []):
                    if sc["playerId"] != prof["id"] or sc.get("verificationStatus") not in (2, 4):
                        continue
                    mods = sc["mods"] | (g["mods"] or 0)
                    share = sc["score"] / (1e6 * A.mult(mods))
                    if share < 0.01:
                        continue
                    dm = A.diffmods(mods)
                    fitted = SNAP["maps"].get(f"{bm.get('osuId')}:{dm}")
                    if fitted:
                        a, b = fitted[0], fitted[1]; n_curve += 1
                    else:
                        a, b = prior(A.sr_guess(bm.get("sr") or 6, dm))
                    w = (A.age_w(g.get("startTime") or mt["startTime"], A.DATASETS[DS]["half_life"]) if A.DATASETS[DS].get("half_life") else 1.0) / SIG2
                    r = min(share, 1.05) - a
                    # Huber-style damping of throws, as in the main model
                    k = 1.5 * math.sqrt(SIG2)
                    if abs(r - b * prior_th) > k:
                        w *= k / abs(r - b * prior_th)
                    sw += w * b * b; sb += w * b * r; n += 1
    th = (sb + prior_th / tau2) / (sw + 1 / tau2)
    sd = 1 / math.sqrt(sw + 1 / tau2)
    out.update(th=round(th, 3), sd=round(sd, 3), n=n, m=len(mids), n_curve=n_curve, on_otr=bool(prof),
               measured=n > 0, warn=warn,
               dataset=DS, source=("measured" if n else (f"on o!TR, no ScoreV2 matches in this dataset ({window})" if prof else "not on o!TR")))
    if n:
        out["label"] = (f"Measured from {n} ScoreV2 scores in {len(mids)} o!TR matches ({window if DS == 'all' else A.DATASETS[DS]['label'].lower()}"
                        f"{', most recent ' + str(MAX_MATCHES) if len(mids) >= MAX_MATCHES else ''}), "
                        f"starting from the pp estimate {prior_th:.2f}. {n - n_curve} scores were on maps outside the fitted set and used the star-rating curve.")
    else:
        out["label"] = ("Not on o!TR" if not prof else f"No o!TR ScoreV2 matches in this dataset ({window})") +                        ": estimated from pp and accuracy only, like similar players."
    return out


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(ROOT / "dashboard"), **k)

    def log_message(self, fmt, *args):
        # args[0] is the request line for normal logs but an HTTPStatus for
        # send_error(); never let logging crash the request (that drops the
        # connection and the browser shows a network error)
        try:
            msg = fmt % args
        except Exception:
            msg = fmt
        if "/api/" in msg or fmt.startswith("code"):
            sys.stderr.write("  " + msg + "\n")

    def end_headers(self):
        # always revalidate, so a redeploy is picked up immediately
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def _json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = urlparse(self.path)
        if u.path == "/api/health":
            return self._json({"ok": True})
        if u.path == "/api/maps":   # catalog search: in memory, no API calls, so no lookup cap
            return self._json(find_maps(parse_qs(u.query)))
        if u.path == "/api/example":
            lines = (ROOT / "pools" / "otr26_finals.txt").read_text(encoding="utf-8").splitlines()
            pool = []
            for ln in lines:
                ln = ln.split("#")[0].strip()
                if ln:
                    slot, ref = ln.split()[:2]
                    pool.append({"slot": slot, "mods": re.sub(r"\d+$", "", slot), "id": parse_id(ref)})
            return self._json(pool)
        if u.path in ("/api/map", "/api/player"):
            q = parse_qs(u.query)
            ds = (q.get("data") or ["all"])[0]
            if u.path == "/api/map":
                bid = parse_id((q.get("id") or [""])[0])
                if not bid:
                    return self._json({"error": "Paste a beatmap ID or a beatmap link (…#osu/1234567)."}, 400)
                job = lambda: (use_dataset(ds), predict_map(bid, (q.get("mods") or ["NM"])[0]))[1]
            else:
                who = (q.get("u") or [""])[0].strip()
                if not who or len(who) > 80:
                    return self._json({"error": "Type an osu! username, user ID or profile link."}, 400)
                job = lambda: (use_dataset(ds), rate_player(who))[1]
            ip = (self.headers.get("X-Forwarded-For") or self.client_address[0]).split(",")[0].strip()
            global waiting
            with state_lock:
                h, now = hits[ip], time.time()
                while h and now - h[0] > 600:
                    h.popleft()
                if len(h) >= LOOKUPS_PER_IP:
                    return self._json({"error": "Too many lookups from you in 10 minutes. Try again shortly."}, 429)
                if waiting >= MAX_WAITING:
                    return self._json({"error": "The server is busy. Try again in a minute."}, 503)
                h.append(now); waiting += 1
            try:
                with api_lock:
                    return self._json(job())
            except Exception as e:  # keep the page usable
                return self._json({"error": f"Lookup failed: {e}"}, 500)
            finally:
                with state_lock:
                    waiting -= 1
        return super().do_GET()


if __name__ == "__main__":
    print(f"open http://localhost:{PORT}", flush=True)
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
