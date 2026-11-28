# Turkish osu! skill analysis

Difficulty-aware skill ratings for the osu! top-300 Turkish players, built from
their o!TR tournament scores (ScoreV2, last 3 years), for balancing a 2v2
capped tournament.

## Pipeline

| script | what it does |
|---|---|
| `api.py` | rate-limited, disk-cached o!TR + osu! clients (1 request / 1.5 s each; o!TR key limit is 60/min) |
| `fetch_players.py` | osu! API: top 300 of the TR performance ranking -> `data/players.json` |
| `fetch_otr.py` | o!TR: player profile -> `/players/{id}/stats` (its `rating.adjustments` list every rated match with its matchId, last 3 y) -> match details -> tournament pools (SR per mod) |
| `fetch_extra.py` | o!TR beatmap stats for every played map, osu! API fallback for matches o!TR has no scores for |
| `analyze.py` | the skill model (below) |
| `build.py` | fit + bootstrap + cross-validation -> `dashboard/data.json` (view `dashboard/index.html` via a local server) |
| `exp_cv.py` | cross-validated comparison of model variants |

All responses are cached under `data/cache/`, so re-running costs no API calls.
To grow the search (more players, longer window) change `fetch_players.py` /
`DATE_MIN` and re-run; only new requests are made.

`reference/` holds the o!TR OpenAPI schema and the example dashboard you gave.

## The rating model

### 1. Put every score on one scale
For each ScoreV2 score: `share = score / (1,000,000 × mod multiplier)` (HD 1.06,
HR 1.10, DT 1.20, FL 1.12, EZ 0.5). A logit of the share was also tried; the
plain share predicted held-out games better (62.3% vs 61.9%), because games are
decided by raw score sums. Each map's own slope (below) already captures easy
maps squeezing everyone toward the top.

### 2. One model for every score
For player *p* on map version *m* (beatmap + difficulty mods: HR, DT, EZ, HT, FL):

    share = a_m + b_m · θ_p(t) + noise,     θ_p(t) = θ_p + δ_p · t

* `θ_p`: the player's skill **now** (mean 0, sd 1 over the TR top 300).
* `δ_p`: a per-player yearly trend (shrunk towards 0), so old matches are read
  as "the player was weaker/stronger then" instead of dragging today's estimate.
* `a_m`: map easiness, i.e. what an average player scores there.
* `b_m`: map discrimination, i.e. how much a skill gap changes the score there.
  On a brutal map a small skill gap means a huge score gap. On a farm map it
  barely shows.

Because each map has its own `a` and `b`, a 650k on a hard 7.6* DT map can beat
a 900k on an easy 5.5* NM map. The model learns how hard each map really
played, not just its star rating.

### 3. Small samples: shrinkage
Most tournament maps were played by only a handful of the players we fetched.
Fitting `a_m, b_m` from 4 scores would be noise, so each map's parameters get a
prior centred on what a typical map of its star rating looks like:

    a_m ~ Normal(A0 + A1·SR + A2·SR², τa²)      b_m ~ Normal(B0 + B1·SR, τb²)

The spread `τ` is learned from the data (empirical Bayes via EM, which counts
each estimate's own uncertainty; plain moment matching collapsed every τ toward
zero). For the two map spreads, minimums of 0.10 (easiness) and 0.045
(discrimination) were chosen by cross-validation, because letting them shrink
further lowered held-out accuracy.
A map with 3 scores is treated as "a typical map of its SR". A map with 300
scores gets its own curve. Between those, the data and the SR prior are
blended by how much information there is.

### 4. o!TR beatmap stats
`/beatmaps/{id}/stats` returns a sample of worldwide scores on that map, each
tagged with the scorer's o!TR rating. These enter as extra observations with
skill = g(o!TR rating), at weight 0.35 each (anonymous players, and rating is
only a proxy for skill), up to 150 per map. That is often 10–50× more scores
per map than our own matches, so it pins `a_m, b_m` down far better. It never
decides a player's θ directly.

### 5. Opponents connect everything
Turkish players rarely play each other on the same map, so every opponent is
rated as well. An opponent's skill follows their o!TR rating *right before
each match* (pre-match only, no look-ahead), which ties different tournaments
together. Turkish players' o!TR ratings are **not** used. Their skill comes from
their scores plus the pp prior.

### 6. Player priors and players with no data
Each TR player's θ has a prior `Normal(c0 + c1·ln(pp) + c2·acc, τT²)`, fitted
on the players who do have plenty of match data. A player with 5 maps is
pulled strongly toward what their pp predicts. A player with 400 maps is
almost entirely data-driven. A player with **no o!TR record** gets exactly that
prior, i.e. an estimate interpolated from similar-pp players, with a
correspondingly wide uncertainty.

### 7. Recency and robustness
Each score is weighted `0.5^(age in years)` (1-year half-life). Residuals use
Huber weights, so a disconnect or one throw does not dominate. Scores below 1%
of max are dropped as no-plays.

### 8. Fitting
Alternating closed-form weighted ridge regressions: maps given players, then
players given maps, then re-estimate the priors, repeated until stable. The
uncertainty of θ is its posterior SD; robustness is checked with bootstrap
refits that resample whole matches.

## Validation

5-fold cross-validation by match: fit without a fold, predict which side won
each held-out game (sum of expected shares). 6,137 games:

| | accuracy |
|---|---|
| this model | 62.5% |
| same with logit share | 62.7% (within noise; plain share kept so team sums are exact) |
| same without trend | 62.3% |
| o!TR rating before the match | 62.3% |

(With all 272k worldwide map samples in. Before they were added, the plain share
led the logit 62.3% vs 61.9%.)

`exp_cv.py` reruns this for any model variant.

## Cap formulas (dashboard)

The dashboard has an overview page (`index.html`: ratings, map predictor, rate any
player, charts, validation, method) and one page per formula (`skillpp.html`,
`rank.html`, `hybrid.html`, `skill.html`), each with only the settings that formula
uses. All pages share `app.css` and `app.js`; the team cap, pool level and mappool
carry over between pages (browser storage).

**Recommended: Skill-pp** (`formula_lab.py` derives and tests it)

    value = 7600 · ln(skill_pp / 2720),   capped at  cap − value(#150,000)
    skill_pp = pp of a typical player with that skill (exp((skill − c0 − c2·acc) / c1));
               outside the TR top 300 it is the player's own pp

Expected score is linear in skill on every map, and typical skill is linear in
ln(pp), so this value is linear in expected score: equal value sums give equal
expected team scores on any pool, with no K to tune. On the OTR26 finals pool,
with the cap meaning held at two #7,083 players:

| formula | Raiko's best team | other top-20 stars | all measured TR pairs |
|---|---|---|---|
| rank formula, best K (100) | 59% | ±6.1% (worst ±17%) | ±6.9% |
| rank formula fed skill-equivalent rank (K=200) | 63% | ±3.1% | ±1.1% |
| **Skill-pp (straight line in expected score)** | **59%** | **±0%** | **±0.2%** |

The ceiling only binds above ~23,700 skill-pp (today Raikouhou alone: 25,554
skill-pp, value 17,025 → 16,270 at cap 20,000). At a 20,000 cap his team wins
~56–60% of maps depending on the pool, and **no formula can do better**: even with
a #150,000 partner his skill exceeds two cap-level players. He fits uncapped from
a cap of ~20,750 (51% at 22,000). Alternative lever: multiply his match scores by
~0.89–0.94 (pool-dependent; the dashboard shows the exact value).

**pp floor** (dashboard switch, on by default): `skill_pp = max(skill_pp, own pp)`
for measured players, and own pp for players without o!TR matches. Scores can
then only raise a value, never lower it. 41 of 91 measured players are floored.
Their best legal teams win a median 46% of maps (furthest-off ~34–40%) against
two cap players on the OTR26 finals pool at cap 20,000; star drift goes ±0.3% → ±1.4%.

**Edge bend c** (dashboard slider, default 0):
`value = cap/2 + (7600/c)·((skill_pp/pp_eq)^c − 1)`, `pp_eq = 2720·e^(cap/15200)`.
c = 0 is the log formula. The equal cap team stays at cap/2 for every c, so
only the edges move. c < 0 lets stars take stronger partners, c > 0 forces
weaker ones. Cap 20,000, 6.28★ pool:

| c | Raiko's partner | Raiko's team | kr__'s team | star drift |
|---|---|---|---|---|
| −1 | #55,900 | 75% | 61% | ±5.5% |
| −0.5 | #90,700 | 67% | 56% | ±3.6% |
| 0 | #150,000 (limit) | 56% | 50% | ±1.4% |
| +0.5 | #150,000 (limit) | 56% | 38% | ±5.6% |

Other formulas:

* **Rank**: `26911 − 1890·ln(rank+K) − 1890·K/(rank+K)` (the existing formula).
* **Skill**: `α + β·E[share]`, the straight-line fit of the rank formula to
  typical skill at this K, applied to the measured skill.
* **Hybrid**: `Rank value + λ·β·(E[share | measured skill] − E[share | typical for rank])`.
  The bonus is given only to players with o!TR matches. Everyone else, including
  partners outside the top 300, keeps the plain rank value.

A 2v2 ScoreV2 map is won by the higher *sum* of scores, so a cap is fair when
value is a straight line in expected score. The dashboard measures each
formula by pairing each of the top 20 measured stars with the strongest
partner the cap allows, against two equal cap-level players, and computing
the map win rate.

## Map predictor (live)

`python serve.py` serves the dashboard at http://localhost:8765 with a live
**Map predictor**: paste any beatmap ID or link, pick mods, and every player
gets an expected score on it. Each map is labelled by where its curve comes from:

| label | meaning |
|---|---|
| from fetched matches | played in the o!TR matches we fetched: the map's own fitted curve |
| from o!TR scores | not in our matches, but o!TR has worldwide tournament scores on it with these mods |
| **star rating only** | **not on o!TR (or no o!TR scores with these mods): estimated from star rating alone**, flagged with a warning |

Maps outside the 4–9★ range the model was fitted on get an extra "rough
guess" note. Freemod (FM/TB) is modelled as HD. "Mappool" in the settings bar
makes the cap fairness, star table and team checker use the pool instead of a
star level. `pools/otr26_finals.txt` is an example pool (OTR26 finals maps).

The server reads `model/model.json`, a snapshot written by `build.py` (or
`python analyze.py --export`), so it needs no raw API cache.

## Hosting (Docker / Railway)

The API keys live only on the server (environment variables) and never reach
the browser. Live lookups run one at a time through the 1-request-per-1.5-s
throttles, so the o!TR/osu! limits hold however many people use the link.
Each visitor gets up to `LOOKUPS_PER_IP` lookups per 10 minutes (default 40).

```
docker build -t tr-skill .
docker run -p 8765:8765 -e OTR_API_KEY=... -e OSU_CLIENT_ID=... -e OSU_CLIENT_SECRET=... tr-skill
```

Railway: create a service from this folder (`railway up`, or a GitHub repo),
which builds the `Dockerfile` (`railway.json`). In **Variables** set
`OTR_API_KEY`, `OSU_CLIENT_ID`, `OSU_CLIENT_SECRET`; Railway sets `PORT`.
Then **Settings → Networking → Generate Domain** for the public link.
`.env*`, `data/` and the fetch scripts are excluded by `.dockerignore`,
`.railwayignore` and `.gitignore`.

After refreshing the data (`fetch_*.py`, then `build.py`), redeploy so the
new `model/model.json` and `dashboard/data.json` ship.

## Rate any player (live)

`/api/player?u=<username|id|profile link>` (the "Rate any player" box) rates any
osu! player on the same scale: the pp/accuracy estimate, updated with their
last `MAX_MATCHES` (default 40) o!TR ScoreV2 matches from the last 3 years,
with the map curves held fixed (no re-fit). Scores on maps outside the fitted
set use the star-rating curve. Players without matches get the pp estimate,
and pp outside 7,000–20,000 is flagged as extrapolated. Rated players can be
used by name in "Check a team". Cross-check: Raikouhou 4.78 (full model 4.88),
Shinkiro 2.61 (2.86); the gap comes from the 40-match cap and no trend term.
