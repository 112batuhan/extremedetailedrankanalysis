"""Step 4: difficulty-aware skill model.

Model (see README.md for the long version)
------------------------------------------
Every ScoreV2 score becomes a share of max: score / (1,000,000 * mod multiplier).
For score i by player p on map-version m (beatmap + difficulty mods) at time t
(years, negative = past):
    share_i = a_m + b_m * (theta_p + delta_p * t) + e_i     (Huber-robust)
  theta_p  skill now (mean 0 / sd 1 over the TR top ANCHOR_N=300); delta_p yearly trend
  a_m, b_m map easiness and discrimination
Shrinkage (empirical Bayes, EM):
  a_m ~ N(A0 + A1*SR + A2*SR^2, tau_a^2)    b_m ~ N(B0 + B1*SR, tau_b^2)
  theta_p (TR)        ~ N(c0 + c1*pp/1000 + c2*acc, tau_T^2) -> also the estimate
                         for players without o!TR data
  theta_q (opponents) ~ N(g0 + g1*rating, tau_O^2), and their skill follows
                         g1 * (o!TR rating before each match - first rating)
  delta_p ~ N(0, tau_d^2)
o!TR beatmap stats (worldwide score + rating samples) enter as down-weighted
observations with skill = g(rating). Scores are weighted 0.5 ** age_years.
Which matches count is set by the dataset (DATASETS / use()): all, or fixed-roster
tournaments since 2025.
"""
import json
import math
import os
from collections import defaultdict
from datetime import datetime, timedelta, timezone

import numpy as np

from api import OTR, ROOT

DATA = ROOT / "data"
OK = {2, 4}
NOW = datetime.now(timezone.utc)
DIFF_BITS = 2 | 16 | 64 | 256 | 1024  # EZ HR DT HT FL
MULT = {1: 1.0, 2: 0.5, 8: 1.06, 16: 1.10, 64: 1.20, 512: 1.20, 256: 0.3, 1024: 1.12, 4096: 0.9}
STATS_WEIGHT = 0.35   # weight of an anonymous worldwide o!TR sample vs one of our scores
STATS_MAX = 150       # at most this many worldwide samples per map
# The skill scale is pinned to the TR top 300 (mean 0, sd 1) however many players
# are analysed, so numbers stay comparable when the player set grows.
ANCHOR_N = 300
# Shape of the pp prior. "pp" = straight in pp; "log" = straight in ln pp (the
# original). With the top 1000 (4.8k-20k pp) "pp" predicts held-out players'
# skill clearly better (weighted RMSE 0.74 vs 0.83) and, unlike a quadratic in
# ln pp, keeps falling below the data, so rank extrapolation stays monotone.
PRIOR_SHAPE = "pp"

# Datasets: which matches count. The dashboard has a "Data" switch for these and
# build.py writes one data file + model snapshot per dataset.
#   all    every cached match (the fetch window: last 3 years)
#   fixed  only tournaments where teams play with fixed rosters (every team
#          member plays every map: 1v1s, duos, a 3v3 with 3-man teams, ...), from
#          2025 on. Where rosters are bigger than the lobby, players are picked
#          only for maps that suit them, which inflates one-skillset players.
#          Fixed roster = at most max_rotation of the tournament's players had
#          more teammates than the lobby holds (o!TR teammateIds vs lobbySize),
#          leaving room for an occasional substitute. On our data tournaments
#          are either <= 7% or >= 65%, so the cut-off is not delicate.
# The filter runs on cached data, so switching costs no API calls.
# days: keep only matches from the last this many days. half_life (years): how
# fast older scores lose weight (0.5 ** (age / half_life)); None = all equal.
DATASETS = {
    "all": {"label": "All matches", "window": "last 3 years", "date_from": None, "max_rotation": None,
            "half_life": 1.0, "desc": "o!TR-verified matches from the last three years"},
    "recent": {"label": "Last 12 months", "window": "last 12 months", "date_from": None, "days": 365,
               "max_rotation": None, "half_life": 0.5,
               "desc": "o!TR-verified matches from the last 12 months only, with recent matches counting more "
                       "(half-life 6 months), so the numbers follow current form"},
    "recent6": {"label": "Last 6 months", "window": "last 6 months", "date_from": None, "days": 182,
                "max_rotation": None, "half_life": 0.25,
                "desc": "o!TR-verified matches from the last 6 months only, with recent matches counting more "
                        "(half-life 3 months)"},
    "recent3": {"label": "Last 3 months", "window": "last 3 months", "date_from": None, "days": 91,
                "max_rotation": None, "half_life": None,
                "desc": "o!TR-verified matches from the last 3 months only, all counted equally (no recency weighting)"},
    "fixed": {"label": "Fixed rosters, 2025+", "window": "since 2025", "date_from": "2025-01-01", "max_rotation": 0.10,
              "half_life": 1.0,
              "desc": "o!TR-verified matches since 2025 from fixed-roster tournaments, where every team member "
                      "plays every map (tournaments with rotating rosters are left out: players there only play "
                      "the maps that suit them)"},
}
DATASET = os.environ.get("DATASET", "all")
_fixed = {}


def use(ds):
    """Select the dataset load() (and everything built on it) uses."""
    global DATASET
    if ds not in DATASETS:
        raise ValueError(f"unknown dataset {ds!r}, pick one of {list(DATASETS)}")
    DATASET = ds


def fixed_roster(t, max_rotation):
    """True if a tournament (from /tournaments/{id}) is played with fixed rosters."""
    key = (t.get("id"), max_rotation)
    if key not in _fixed:
        size = t.get("lobbySize") or 0
        teams = [len(set(p.get("teammateIds") or [])) + 1 for p in t.get("playerTournamentStats") or []]
        _fixed[key] = bool(teams) and size > 0 and sum(n > size for n in teams) <= max_rotation * len(teams)
    return _fixed[key]


def match_ok(m, otr, ds=None):
    """True if an o!TR match (from /matches/{id}) belongs to the dataset."""
    cfg = DATASETS[ds or DATASET]
    if cfg["date_from"] and (m.get("startTime") or "")[:10] < cfg["date_from"]:
        return False
    if cfg.get("days") and (m.get("startTime") or "")[:10] < (NOW - timedelta(days=cfg["days"])).date().isoformat():
        return False
    if cfg["max_rotation"] is not None:
        return fixed_roster(otr.get(f"/tournaments/{m['tournamentId']}") or {}, cfg["max_rotation"])
    return True


def prior_x(pp, shape=PRIOR_SHAPE):
    """The pp term of the TR prior: theta ~ c0 + c1 * prior_x(pp) + c2 * acc."""
    return pp / 1000 if shape == "pp" else math.log(pp)


def mult(mods):
    m = 1.0
    for bit, v in MULT.items():
        if mods & bit and not (bit == 64 and mods & 512):
            m *= v
    return m


def diffmods(mods):
    if mods & 512:
        mods |= 64
    return mods & DIFF_BITS


def age_w(ts, half_life=None):
    """Recency weight; half_life in years (default: the current dataset's; None = no recency weighting)."""
    h = half_life if half_life is not None else DATASETS[DATASET].get("half_life", 1.0)
    if h is None:
        return 1.0
    try:
        t = datetime.fromisoformat(ts.replace("+00", "+00:00"))
    except Exception:
        return 0.5 ** (1 / h)
    return 0.5 ** ((NOW - t).days / 365.25 / h)


def years_ago(ts):
    try:
        t = datetime.fromisoformat(ts.replace("+00", "+00:00"))
    except Exception:
        return 1.0
    return (NOW - t).days / 365.25


def logit(s):
    s = min(max(s, 0.005), 0.995)
    return math.log(s / (1 - s))


def sr_guess(base, dm):
    sr = base
    if dm & 64: sr *= 1.38
    if dm & 256: sr *= 0.75
    if dm & 16: sr *= 1.06
    if dm & 2: sr *= 0.80
    if dm & 1024: sr *= 1.10
    return sr


# ---------------------------------------------------------------- load data
def load():
    otr = OTR()
    players = json.loads((DATA / "players.json").read_text(encoding="utf-8"))
    match_ids = json.loads((DATA / "match_ids.json").read_text())
    tgt = {p["otr_id"]: p for p in players if p.get("otr_id")}

    # SR by (beatmap, mods) from tournament pools
    attr = {}
    tour_ids = set()
    obs = []           # (player_otr, mapkey, z, w, match_id, game_id, ts)
    pinfo = {}         # otr id -> {username, country, osu_id, ratings[]}
    mapinfo = {}       # mapkey -> dict
    matches = {}
    for mid in match_ids:
        m = otr.get(f"/matches/{mid}")
        if not m or not match_ok(m, otr):
            continue
        tour_ids.add(m["tournamentId"])
        matches[mid] = {"name": m["name"], "t": m["startTime"], "tour": m["tournament"]["name"],
                        "tid": m["tournamentId"]}
        for pl in m.get("players", []):
            pinfo.setdefault(pl["id"], {"username": pl["username"], "country": pl.get("country"),
                                        "osu_id": pl["osuId"], "ratings": []})
        rb = {}
        for ra in m.get("ratingAdjustments", []):
            rb[ra["playerId"]] = ra["ratingBefore"]
            if ra["playerId"] in pinfo:
                pinfo[ra["playerId"]]["ratings"].append((ra["timestamp"], ra["ratingBefore"]))
        for g in m["games"]:
            if g["ruleset"] != 0 or g["scoringType"] != 3 or g.get("verificationStatus") not in OK:
                continue
            bm = g.get("beatmap") or {}
            w = age_w(g.get("startTime") or m["startTime"])
            for s in g.get("scores", []):
                if s.get("verificationStatus") not in OK or s["ruleset"] != 0:
                    continue
                mods = s["mods"] | (g["mods"] or 0)
                share = s["score"] / (1e6 * mult(mods))
                if share < 0.01:  # disconnects / no-plays
                    continue
                key = (g["beatmapId"], diffmods(mods))
                if key not in mapinfo:
                    mapinfo[key] = {"bid": g["beatmapId"], "osu": bm.get("osuId"), "dm": key[1],
                                    "sr0": bm.get("sr") or 0, "title": f"{(bm.get('beatmapset') or {}).get('artist','?')} - {(bm.get('beatmapset') or {}).get('title','?')} [{bm.get('diffName','?')}]",
                                    "len": bm.get("drainLength") or 0, "bpm": bm.get("bpm") or 0}
                obs.append((s["playerId"], key, logit(share), w, mid, g["id"], g.get("startTime") or m["startTime"], share,
                            rb.get(s["playerId"]), mods))  # o[9] = the score's full mods (HD split in skills.py)
    for tid in tour_ids:
        t = otr.get(f"/tournaments/{tid}")
        for b in (t or {}).get("pooledBeatmaps", []):
            for a in b.get("attributes") or []:
                attr[(b["id"], a["mods"])] = a["sr"]
    for key, mi in mapinfo.items():
        bid, dm = key
        sr = attr.get((bid, dm)) or attr.get((bid, dm | 8))
        if sr is None:
            sr = attr.get((bid, 0)) or mi["sr0"]
            sr = sr_guess(sr, dm)
        mi["sr"] = sr

    # worldwide samples from o!TR beatmap stats
    stats_obs = []  # (mapkey, z, rating)
    n_stats_maps = 0
    for bid in {k[0] for k in mapinfo}:
        st = otr.get(f"/beatmaps/{bid}/stats") if (otr_cached(bid)) else None
        if not st:
            continue
        pts = ((st.get("scoreSample") or {}).get("points")) or []
        if pts:
            n_stats_maps += 1
        rng = np.random.default_rng(bid)
        if len(pts) > STATS_MAX:
            pts = [pts[i] for i in rng.choice(len(pts), STATS_MAX, replace=False)]
        for p in pts:
            key = (bid, diffmods(p["mods"]))
            if key not in mapinfo:
                continue
            share = p["score"] / (1e6 * mult(p["mods"]))
            if share < 0.01 or p.get("rating") is None:
                continue
            stats_obs.append((key, logit(share), p["rating"]))
    return players, tgt, pinfo, mapinfo, obs, stats_obs, matches, n_stats_maps


def otr_cached(bid):
    from api import _cache_path
    return _cache_path("otr", OTR.base + f"/beatmaps/{bid}/stats", None).exists()


# ---------------------------------------------------------------- fit
def wls(X, y, w, ridge=1e-6):
    W = w[:, None]
    A = X.T @ (X * W) + ridge * np.eye(X.shape[1])
    return np.linalg.solve(A, X.T @ (w * y))


def fit(players, tgt, pinfo, mapinfo, obs, stats_obs, iters=60, boot_w=None, verbose=False, trend=True, opp_rating="earliest", tr_rating_prior=False, tv_rating="opponents", link="linear", robust=True, prior_shape=PRIOR_SHAPE, skill_x=None):
    """skill_x: optional (N x K) skill features per score (skills.features). Each
    player then also gets K skill adjustments s_pk, skill on a score being
    theta + delta*t + x_i . s_p, with s_pk ~ N(0, tau_k^2) (EM, like delta)."""
    pids = sorted({o[0] for o in obs} | set(tgt))
    pidx = {p: i for i, p in enumerate(pids)}
    keys = list(mapinfo)
    kidx = {k: i for i, k in enumerate(keys)}
    P, M = len(pids), len(keys)
    op = np.array([pidx[o[0]] for o in obs])
    om = np.array([kidx[o[1]] for o in obs])
    oz = np.array([o[2] for o in obs])
    if link == "linear":
        oz = np.clip(np.array([o[7] for o in obs]), 0, 1.05)
    ow = np.array([o[3] for o in obs])
    # time of each score in years relative to today (negative = past). Skill at
    # time t is theta + delta * t, so theta itself is the skill *now*.
    otau = -np.array([years_ago(o[6]) for o in obs])
    if boot_w is not None:
        ow = ow * boot_w
    sm = np.array([kidx[s[0]] for s in stats_obs], dtype=int)
    sz = np.array([s[1] for s in stats_obs])
    if link == "linear":
        sz = 1 / (1 + np.exp(-sz))
    sr_ = np.array([s[2] for s in stats_obs])
    SR = np.array([mapinfo[k]["sr"] for k in keys])
    XA = np.c_[np.ones(M), SR, SR ** 2]
    XB = np.c_[np.ones(M), SR]

    is_t = np.array([p in tgt for p in pids])
    is_anc = np.array([p in tgt and tgt[p].get("country_rank", 0) <= ANCHOR_N for p in pids])
    logpp = np.array([math.log(tgt[p]["pp"]) if p in tgt else 0 for p in pids])
    acc = np.array([tgt[p]["accuracy"] if p in tgt else 0 for p in pids])
    # latest o!TR rating for every player we saw in matches
    rating = np.full(P, np.nan)
    for p, i in pidx.items():
        r = (pinfo.get(p) or {}).get("ratings") or []
        if r:
            # "earliest" = rating before the first match we use: no look-ahead
            rating[i] = sorted(r)[0][1] if opp_rating == "earliest" else sorted(r)[-1][1]
    has_r = ~np.isnan(rating)
    rmean = np.nanmean(rating) if has_r.any() else 1500
    rating_f = np.where(has_r, rating, rmean)

    # o!TR rating right before each match, relative to the player's first one:
    # lets an opponent's skill follow their o!TR trajectory (pre-match only).
    orb = np.array([o[8] if o[8] is not None else np.nan for o in obs], dtype=float)
    dr = np.nan_to_num(orb - rating[op], nan=0.0)
    if tv_rating == "opponents":
        dr = np.where(is_t[op], 0.0, dr)
    elif tv_rating == "none":
        dr = np.zeros(len(obs))
    # init
    theta = np.zeros(P)
    delta = np.zeros(P)
    tau_d2 = 0.05
    theta[is_t] = (logpp[is_t] - logpp[is_anc].mean()) / (logpp[is_anc].std() + 1e-9)
    theta[~is_t] = (rating_f[~is_t] - rmean) / 300
    a = np.zeros(M); b = np.ones(M) * 0.8
    sigma2 = 1.0
    tau_a2, tau_b2, tau_T2, tau_O2 = 1.0, 0.1, 0.5, 0.5
    g0, g1 = 0.0, 1 / 300
    if tr_rating_prior:
        FT = np.c_[np.ones(P), logpp, acc, rating_f / 1000]
    else:
        FT = np.c_[np.ones(P), [prior_x(tgt[p]["pp"], prior_shape) if p in tgt else 0 for p in pids], acc]
    cT = np.zeros(FT.shape[1])
    huber = np.ones(len(obs))
    K = 0 if skill_x is None else skill_x.shape[1]
    sk = np.zeros((P, K)); sk_sd = np.zeros((P, K)); tau_s2 = np.full(K, 0.02)
    xs = np.zeros(len(obs)) if not K else None   # x_i . s_p per score
    for it in range(iters):
        # --- priors
        muA = XA @ np.zeros(3) if it == 0 else XA @ cA
        muB = np.full(M, 0.8) if it == 0 else XB @ cB
        th_anon = g0 + g1 * sr_
        # --- map step: 2x2 ridge per map
        w = ow * huber / sigma2
        if K:
            xs = np.einsum("ij,ij->i", skill_x, sk[op])
        t = theta[op] + delta[op] * otau + g1 * dr + xs
        S0 = np.bincount(om, w, M); S1 = np.bincount(om, w * t, M); S2 = np.bincount(om, w * t * t, M)
        Y0 = np.bincount(om, w * oz, M); Y1 = np.bincount(om, w * t * oz, M)
        if len(sm):
            ws = np.full(len(sm), STATS_WEIGHT) / (sigma2 + (b[sm] ** 2) * tau_O2)
            S0 += np.bincount(sm, ws, M); S1 += np.bincount(sm, ws * th_anon, M)
            S2 += np.bincount(sm, ws * th_anon ** 2, M)
            Y0 += np.bincount(sm, ws * sz, M); Y1 += np.bincount(sm, ws * th_anon * sz, M)
        A11 = S0 + 1 / tau_a2; A12 = S1; A22 = S2 + 1 / tau_b2
        r1 = Y0 + muA / tau_a2; r2 = Y1 + muB / tau_b2
        det = A11 * A22 - A12 ** 2
        a = (A22 * r1 - A12 * r2) / det
        b = (A11 * r2 - A12 * r1) / det
        var_a = A22 / det; var_b = A11 / det
        # --- player step
        muT = FT @ cT
        prior_mu = np.where(is_t, muT, g0 + g1 * rating_f)
        prior_v = np.where(is_t, tau_T2, np.where(has_r, tau_O2, 2.0))
        bb = b[om]
        rr = oz - a[om] - bb * g1 * dr
        Pw = np.bincount(op, w * bb * bb, P)
        if K:
            # joint solve per player for [theta, (delta), s_1..s_K]
            cols = [bb] + ([bb * otau] if trend else []) + [bb * skill_x[:, k] for k in range(K)]
            Z = np.stack(cols, 1); D = Z.shape[1]
            Amat = np.zeros((P, D, D)); rhs = np.zeros((P, D))
            for u in range(D):
                rhs[:, u] = np.bincount(op, w * Z[:, u] * rr, P)
                for v in range(u, D):
                    Amat[:, u, v] = Amat[:, v, u] = np.bincount(op, w * Z[:, u] * Z[:, v], P)
            pprec = [1 / prior_v] + ([np.full(P, 1 / tau_d2)] if trend else []) + [np.full(P, 1 / tau_s2[k]) for k in range(K)]
            for u in range(D):
                Amat[:, u, u] += pprec[u]
            rhs[:, 0] += prior_mu / prior_v
            sol = np.linalg.solve(Amat, rhs[:, :, None])[:, :, 0]
            cov = np.linalg.inv(Amat)
            theta = sol[:, 0]; theta_sd = np.sqrt(cov[:, 0, 0])
            o0 = 2 if trend else 1
            if trend:
                delta = sol[:, 1]; vd_raw = cov[:, 1, 1]
            sk = sol[:, o0:]; sk_sd = np.sqrt(np.stack([cov[:, o0 + k, o0 + k] for k in range(K)], 1))
        elif trend:
            x2 = bb * otau
            P11 = Pw + 1 / prior_v
            P12 = np.bincount(op, w * bb * x2, P)
            P22 = np.bincount(op, w * x2 * x2, P) + 1 / tau_d2
            R1 = np.bincount(op, w * bb * rr, P) + prior_mu / prior_v
            R2 = np.bincount(op, w * x2 * rr, P)
            det = P11 * P22 - P12 ** 2
            theta = (P22 * R1 - P12 * R2) / det
            delta = (P11 * R2 - P12 * R1) / det
            theta_sd = np.sqrt(P22 / det)
        else:
            Pr = np.bincount(op, w * bb * rr, P)
            theta = (Pr + prior_mu / prior_v) / (Pw + 1 / prior_v)
            theta_sd = 1 / np.sqrt(Pw + 1 / prior_v)
        # --- identify the scale: TR top ANCHOR_N mean 0, sd 1
        m0, s0 = theta[is_anc].mean(), theta[is_anc].std()
        theta = (theta - m0) / s0; theta_sd = theta_sd / s0; delta = delta / s0
        sk = sk / s0; sk_sd = sk_sd / s0; tau_s2 = tau_s2 / s0 ** 2
        a = a + b * m0; b = b * s0
        g0 = (g0 - m0) / s0; g1 = g1 / s0
        # --- residuals, robust weights, sigma
        if K:
            xs = np.einsum("ij,ij->i", skill_x, sk[op])
        res = oz - a[om] - b[om] * (theta[op] + delta[op] * otau + g1 * dr + xs)
        sigma2 = float(np.sum(ow * huber * res ** 2) / np.sum(ow * huber))
        k = 1.5 * math.sqrt(sigma2)
        huber = np.where(np.abs(res) <= k, 1.0, k / np.abs(res)) if robust else np.ones(len(res))
        # --- hyper-parameters: empirical Bayes via EM. A prior variance is
        # the mean of (posterior mean - prior mean)^2 + posterior variance over
        # the units that have data; leaving out the posterior variance (plain
        # method of moments) collapses every tau towards zero.
        hasm = S0 > 0
        cA = wls(XA[hasm], a[hasm], np.ones(hasm.sum()))
        cB = wls(XB[hasm], b[hasm], np.ones(hasm.sum()))
        ea = a - XA @ cA; eb = b - XB @ cB
        tau_a2 = max(float(np.mean(ea[hasm] ** 2 + var_a[hasm])), 0.01)  # floors chosen by cross-validation
        tau_b2 = max(float(np.mean(eb[hasm] ** 2 + var_b[hasm])), 0.002)
        vth = theta_sd ** 2
        sel = is_t & (Pw > 0)
        if sel.sum() > 10:
            cT = wls(FT[sel], theta[sel], np.ones(sel.sum()))
            et = theta[sel] - FT[sel] @ cT
            tau_T2 = max(float(np.mean(et ** 2 + vth[sel])), 0.01)
        so = (~is_t) & has_r & (Pw > 0)
        if so.sum() > 10:
            g0, g1 = wls(np.c_[np.ones(so.sum()), rating_f[so]], theta[so], np.ones(so.sum()))
            eo = theta[so] - (g0 + g1 * rating_f[so])
            tau_O2 = max(float(np.mean(eo ** 2 + vth[so])), 0.01)
        if trend:
            vd = (vd_raw if K else P11 / det) / s0 ** 2
            sd_ = Pw > 0
            tau_d2 = max(float(np.mean(delta[sd_] ** 2 + vd[sd_])), 0.001)
        if K:
            # only players whose scores actually vary on a skill inform its spread
            for k in range(K):
                inf = np.bincount(op, ow * skill_x[:, k] ** 2, P) > 2.0
                if inf.sum() > 10:
                    tau_s2[k] = max(float(np.mean(sk[inf, k] ** 2 + sk_sd[inf, k] ** 2)), 1e-4)
        if verbose and it % 10 == 0:
            print(f"it{it} sigma={math.sqrt(sigma2):.3f} tau_a={math.sqrt(tau_a2):.3f} tau_b={math.sqrt(tau_b2):.3f} "
                  f"tau_T={math.sqrt(tau_T2):.3f} tau_d={math.sqrt(tau_d2):.3f} tau_O={math.sqrt(tau_O2):.3f} cA={np.round(cA,3)} cB={np.round(cB,3)}")
    return dict(pids=pids, pidx=pidx, keys=keys, theta=theta, theta_sd=theta_sd, delta=delta, tau_d=math.sqrt(tau_d2), a=a, b=b,
                sigma=math.sqrt(sigma2), cA=cA, cB=cB, cT=cT, g=(g0, g1), tau=dict(a=tau_a2, b=tau_b2, T=tau_T2, O=tau_O2),
                info_p=Pw, info_m=S0, sk=sk, sk_sd=sk_sd, tau_s=np.sqrt(tau_s2), skill_x=skill_x, prior_shape=prior_shape, tv_rating=tv_rating, link=link, prior_mu=prior_mu, is_t=is_t, rating=rating, res=res, op=op, om=om)


def export_snapshot(F, mapinfo, obs, path=None):
    """Small JSON with everything serve.py needs (no raw API cache)."""
    path = path or (ROOT / "model" / ("model.json" if DATASET == "all" else f"model-{DATASET}.json"))
    path.parent.mkdir(exist_ok=True)
    cnt = defaultdict(int)
    for o in obs:
        cnt[o[1]] += 1
    maps = {}
    for j, k in enumerate(F["keys"]):
        mi = mapinfo[k]
        if mi.get("osu") and F["info_m"][j] > 0:
            maps[f"{mi['osu']}:{k[1]}"] = [round(float(F["a"][j]), 5), round(float(F["b"][j]), 5), cnt[k]]
    snap = {"cA": F["cA"].tolist(), "cB": F["cB"].tolist(), "sigma": F["sigma"],
            "tau": {k: float(v) for k, v in F["tau"].items()}, "g": [float(x) for x in F["g"]],
            "stats_weight": STATS_WEIGHT, "dataset": DATASET, "maps": maps}
    path.write_text(json.dumps(snap, separators=(",", ":")), encoding="utf-8")
    return path


if __name__ == "__main__" and "--export" in __import__("sys").argv:
    players, tgt, pinfo, mapinfo, obs, stats_obs, matches, nsm = load()
    F = fit(players, tgt, pinfo, mapinfo, obs, stats_obs)
    print("wrote", export_snapshot(F, mapinfo, obs))
elif __name__ == "__main__":
    players, tgt, pinfo, mapinfo, obs, stats_obs, matches, nsm = load()
    print(len(obs), "scores", len(mapinfo), "map versions", len(stats_obs), "worldwide samples from", nsm, "maps")
    F = fit(players, tgt, pinfo, mapinfo, obs, stats_obs, verbose=True)
    order = np.argsort(-F["theta"])
    for i in order[:25]:
        p = F["pids"][i]
        nm = tgt[p]["username"] if p in tgt else pinfo[p]["username"]
        print(f"{nm:20s} {'T' if p in tgt else ' '} {F['theta'][i]:6.2f} ± {F['theta_sd'][i]:.2f}")
