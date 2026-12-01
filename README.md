# Turkish osu! skill analysis

Difficulty-aware skill ratings for the osu! top-1000 Turkish players, built from
their o!TR tournament scores (ScoreV2, last 3 years), for balancing a 2v2
capped tournament.

## Pipeline

| script | what it does |
|---|---|
| `api.py` | rate-limited, disk-cached o!TR + osu! clients (1 request / 1.5 s each; o!TR key limit is 60/min) |
| `fetch_players.py` | osu! API: top 1000 (`TOP_N`) of the TR performance ranking -> `data/players.json` |
| `fetch_badges.py` | osu! API: profile badges of the top 150 (`TOP_N`) -> `data/badges.json`, and `bd` (tournament badge count) into the dashboard data files |
| `fetch_otr.py` | o!TR: player profile -> `/players/{id}/stats` (its `rating.adjustments` list every rated match with its matchId, last 3 y) -> match details -> tournament pools (SR per mod) |
| `fetch_extra.py` | o!TR beatmap stats for every played map, osu! API fallback for matches o!TR has no scores for |
| `analyze.py` | the skill model (below) |
| `build.py` | fit + bootstrap + cross-validation, once per dataset -> `dashboard/data.json` + `model/model.json` (all matches), `dashboard/data-recent.json` + `model/model-recent.json` (last 12 months), and `dashboard/data-fixed.json` + `model/model-fixed.json` (fixed rosters, 2025+). The "Data" switch in the dashboard's top bar picks one |
| `exp_cv.py` | cross-validated comparison of model variants |

Datasets are defined in `DATASETS` in `analyze.py`. `fixed` keeps only tournaments where every team member plays every map (at most 10% of players had more teammates than the lobby holds) from 2025 on, because rotating rosters let players play only the maps that suit them.
`recent` keeps only the last 12 months, with a 6-month half-life instead of 1 year, so it follows current form.
To choose the half-life, I fit on everything up to a cut-off, then predicted every later score, for cut-offs 60, 120 and 180 days back.

| Recency bias within the 12 months | Error on later scores (TR) |
|---|---|
| 3-month half-life | 157.9k |
| 6-month half-life | 155.6k |
| 12-month half-life | 155.2k |
| 24-month half-life | 155.1k |
| All matches, 12-month half-life (for comparison) | 154.2k |

A stronger recency bias doesn't predict upcoming scores better. 6 months costs about 0.3%, and 3 months starts to hurt.

`recent6` keeps the last 6 months with a 3-month half-life. `recent3` keeps the last 3 months with no recency weighting. Both settings were chosen by hand. Same forecast test, scored only on the later scores every window could predict:

| Dataset | TR players with match data | Error on later scores (TR) |
|---|---|---|
| All matches | 156 | 148.2k |
| Last 12 months | 108 | 148.2k |
| Last 6 months | 77 | 150.1k (+1.3%) |
| Last 3 months | 43 | 153.3k (+3.4%) |

Shorter windows have too little data to beat the longer ones. In the last 3 months no skill passes the half-to-half check, so that dataset shows no style tags. Its noise estimate (sigma 0.075, against 0.137 for all matches) is also too low: with few scores per map, the map curves absorb part of the noise, so its team win percentages come out more extreme than they should.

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

* `θ_p`: the player's skill **now** (mean 0, sd 1 over the TR top 300, `ANCHOR_N` in analyze.py, kept fixed when more players are added).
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
Each TR player's θ has a prior `Normal(c0 + c1·pp/1000 + c2·acc, τT²)` (straight in pp; `PRIOR_SHAPE` in analyze.py), fitted
on the players who do have plenty of match data. A player with 5 maps is
pulled strongly toward what their pp predicts. A player with 400 maps is
almost entirely data-driven. A player with **no o!TR record** gets exactly that
prior, i.e. an estimate interpolated from similar-pp players, with a
correspondingly wide uncertainty.

### 7. Recency and robustness
Each score is weighted `0.5^(age in years / half-life)`: 1 year, or 6 months in the `recent` dataset. Residuals use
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

## Skill profiles (map types and player styles)

`mapclass.py` reads each `.osu` file (`fetch_osufiles.py`) in real time and real
distance after mods: ms between notes after DT/HT, never BPM or snap; spacing
in circle diameters after HR. It scores each map version's hardest stretches for
jump aim, flow aim, long streams, short bursts, finger control and tech.
`skills.py` adds precision (CS), high AR (DT, AR > 10.3), low AR (no-mod) and the
three HD types (low AR, jump, flow) from the player's own mods. The fit adds one
adjustment per skill and player on top of overall skill.

Three checks:

- **Voted tags** (`fetch_tags.py`, `calibrate.py`): osu!'s player-voted tags on
  ranked/loved maps (2,004 maps, 1,497 usable). Thresholds were tuned on half the
  beatmap sets and scored on the other half: mean AUC 0.728 → 0.749 on the
  held-out half (jump 0.86, flow 0.61, long streams 0.71, bursts 0.81, finger
  0.72, tech 0.78). Voters tag "stamina" on sustained streaming, not one long
  run, so a long stream is streaming kept up across ±15 s, or a run of 24+ notes.
  Settings: `data/mapclass_params.json`. finger_ms is 160, not the tags' 220,
  because 160 gave the lowest held-out score error below.
- **Player evidence** (`exp_skills.py`, all matches): held-out score error for
  TR players 164.2k → 158.2k (−3.6%) with skills. The gain is for specialists.
  Split TR players into thirds by how uneven their skill profile is: all-rounders
  −0.3%, middle −0.9%, specialists −4.6%; Raikouhou −8.3%, kr__ −9.1%.
- **Game winners** (`exp_cv.py`): 64.3% with skills, 62.0% without (all
  matches); 61.1% vs 60.0% (fixed rosters).

All 12 skills move expected scores. The model estimates how much players really
differ on each skill and pulls every estimate toward zero when they don't, so a
skill that is mostly noise can't produce confident player numbers. (An earlier
extra check split matches into halves and hid skills that didn't agree across
them. It repeated that shrinkage more crudely and was removed; `exp_skills.py`
still reports it.) Low AR cuts held-out error on low-AR scores by 7.2% for TR
players; high AR by 0.4%.

- **Maps column** (skill profile): how many map versions the player played that
  clearly test each skill (feature 1+ sd above a typical score, `SKILL_MAP_X`
  in `build.py`). Under 5 is marked as thin evidence.
- **Style tags and rows:** solid when the player's own estimate is 90%+ sure.
  Outlined/lighter ("leaning") at 75%+ sure of the direction (0.674 standard
  errors from zero). Faded below that.

Everything slow runs in parallel (`par.py`; `WORKERS`, default all cores but 8).

## Cap formulas (dashboard)

The dashboard has an overview page (`index.html`: ratings, map predictor, rate any
player, charts, validation, method) and one page per formula (`skillpp.html`,
`ppcurve.html`, `rank.html`, `hybrid.html`, `skill.html`), each with only the settings that formula
uses. All pages share `app.css` and `app.js`; the team cap, pool level and mappool
carry over between pages (browser storage).

`method.html` ("How it works" in the nav) is the step-by-step write-up for
organisers and committees: data sources and what each is used for, map curves,
map-based skills, skill-pp, the pp floor, value, ceiling, map win chance,
drift and the team draft. It has its own small script (not `app.js`) that
recomputes every number and worked example from the selected data file, at
fixed reference settings (median pool level, floor #150,000, c = 0, pp floor on,
caps 20,000 / 30,000).

**Recommended: Skill-pp** (`formula_lab.py` derives and tests it)

    value = 0.75 · skill_pp + 2400,   capped at  cap − value(#150,000)
    skill_pp = pp of a typical player with that skill (1000 · (skill − c0 − c2·acc) / c1);
               outside the TR top 1000 it is the player's own pp

Expected score is linear in skill on every map, and across the TR top 1000
typical skill is linear in pp (the model's pp prior, see section 6), so this
value is linear in expected score: equal value sums give equal expected team
scores on any pool, with no K to tune. The constants keep a 20,000 cap at two
~10,100pp (~#7,500) players. (Until the analysis covered the top 1000, the prior
was linear in ln(pp) and the formula was `7600 · ln(skill_pp / 2720)`; with
4.8k–20k pp the straight-in-pp prior predicts held-out players clearly better,
weighted RMSE 0.74 vs 0.83.)

On the OTR26 finals pool at cap 20,000:

| formula | Raiko's best team | other top-20 stars | all measured TR pairs |
|---|---|---|---|
| rank formula, best K (50) | 73% | ±5.8% (worst ±19%) | ±6.7% |
| rank formula fed skill-equivalent rank (K=0) | 73% | ±0.6% (worst ±4%) | ±0.4% |
| **Skill-pp (straight line in expected score)** | **74%** | ceiling-bound stars only | **±0%** |

The ceiling binds above ~15,800 skill-pp at cap 20,000: today Raikouhou (22,460
skill-pp), kr__, spray-, Shinkiro and LyeRR. Even with a #150,000 partner
(4,481pp) their skill exceeds two cap-level players, so **no formula can even
out their teams**: Raikouhou's wins ~74–78% of maps depending on the pool, the
other four 51–56%. Raikouhou fits uncapped from a cap of ~25,000. Alternative
lever: multiply his match scores by ~0.70–0.74 (pool-dependent; the dashboard
shows the exact value). How strong a #150,000 partner is comes from the pp
prior extrapolated just below the data (#1000 is 4,866pp), and the measured
low-pp players are tournament regulars, so weak partners may be rated a little
too strong; that would make these star teams look stronger than they are.

**pp floor** (dashboard switch, on by default): `skill_pp = max(skill_pp, own pp)`
for measured players, and own pp for players without o!TR matches. Scores can
then only raise a value, never lower it. 80 of 156 measured players are floored.
On a 5.92★ pool at cap 20,000 the stars' drift goes ±2.3% (off) → ±3.0% (on).

**Edge bend c** (dashboard slider, default 0), with e = 1 + c:
`value = cap/2 + (0.75·pp_eq/e)·((skill_pp/pp_eq)^e − 1)`, `pp_eq = (cap/2 − 2400)/0.75`.
c = 0 is the straight formula and c = −1 the old ln form. The equal cap team
stays at cap/2 for every c, so only the edges move. c < 0 lets stars take
stronger partners, c > 0 forces weaker ones. Stars' drift on a 5.92★ pool at
cap 20,000: ±3.0% at c = 0, ±4.7% at c = −0.5, ±6.5% at c = −1.

Other formulas:

* **Rank**: `26911 − 1890·ln(rank+K) − 1890·K/(rank+K)` (the existing formula).
* **pp curve**: own pp only, one smooth formula
  `value = pp − (1 − m)·w·ln(1 + exp((pp − t)/w))`: about own pp below the turn t, slope m
  well above it; the width w is an exponential scale (the turn starts near t − 2.2·w).
  t, w and m are typed in or set by dragging handles on the curve; there is no floor
  setting (the weakest teammate needed is whoever fills the cap next to the top-pp player).
  Defaults for teams of two (t = 13,550, w = 500, m = 0.08) were fitted to: 10,000pp worth
  exactly 10,000; Raikouhou's partner #60k–80k (gets ~#69k); spray-'s #40k–60k (~#50k).
  Shinkiro's #40k–60k target can't be met from pp alone (11,654pp; he gets ~#19k). For a
  given t and w, `m = 1 − (T − (cap − (N−1)·Q)) / (w·ln(1 + exp((T − t)/w)))` lets the top
  player (T pp) reach partners of Q pp. Teams of three keep t = 11,000, w = 500, m = 0.81.
* **BWS** (`ppbws.html`, `ppbws3.html`): the pp curve fed BWS pp. BWS rank =
  `rank^(0.9937^(badges²))`; BWS pp = `pp + f(BWS rank) − f(rank)`, so players without
  badges cost the same as on the pp curve. f (`model.bws_pp`, `fetch_badges.bws_curve`) is a
  cubic in ln rank fitted on the TR top 1000 plus the global top 50, each rank decade weighted
  equally: RMSE ~97pp, ≤ ~130pp off from #13 down (the straight `pp_rank` line is 1,000–3,000pp
  low in the global top 60). Badges come from `fetch_badges.py` (osu! profiles of the TR top
  150 by pp → `data/badges.json`, `bd` in the data files); only tournament badges count
  (mapping, pooling and contribution badges are left out, `api.tourney_badges`). At the pp
  curve defaults: Raikouhou (9 badges, BWS #12, 24,375 BWS pp) gets ~#84k, spray- ~#50k,
  Shinkiro (4 badges) ~#38k.
* **Skill**: `α + β·E[share]`, the straight-line fit of the rank formula to
  typical skill at this K, applied to the measured skill.
* **Hybrid**: `Rank value + λ·β·(E[share | measured skill] − E[share | typical for rank])`.
  The bonus is given only to players with o!TR matches. Everyone else, including
  partners outside the top 1000, keeps the plain rank value.

A 2v2 ScoreV2 map is won by the higher *sum* of scores, so a cap is fair when
value is a straight line in expected score. The dashboard measures each
formula by pairing each of the top 20 measured stars with the strongest
partner the cap allows, against two equal cap-level players, and computing
the map win rate.

## Teams of three (dashboard)

Each formula page has a teams-of-three sibling (`skillpp3.html`, `rank3.html`,
`hybrid3.html`, `skill3.html`; **Team size** in the settings bar switches). The
value formulas are unchanged. What changes:

* the cap has its own setting (default 30,000, the same 10,000 per player);
* the equal cap team is three players at cap/3 each, and the skill-pp formula's
  edge bend is anchored there;
* the skill-pp ceiling is `cap − 2 × value(#150,000)`.

Five ways to spend the cap, each against three equal cap players (teammates are
typical players for their global rank, the floor is #150,000):

| shape | members |
|---|---|
| star + 2 equal | the cap left after the star, split evenly (both at the floor for the strongest stars) |
| star + high + low | one floor teammate, the other as strong as the cap allows |
| 3 equal | cap/3 each: the reference team |
| 2 equal high + 1 low | two equal strong players and one floor teammate |
| high, mid, low | even value steps: cap/3 in the middle, low halfway to the floor |

Drift is the average |map win − 50%| of the four cap-filling shapes; the star
shapes are first averaged over the top 20 measured stars. A matrix plays every
shape against every other, and the team checker takes three players.

All three players play every map, and a map is won by the higher sum of three
scores (noise √6·σ). Because the skill-pp value is a straight line in expected
score, equal value sums still mean equal expected team scores with three players.

**Are there enough players for this cap?** (every formula page, 2- and 3-player,
each team size with its own settings) Drafts Turkish players into teams, one team
each. Step one counts the teams that can land within a tolerance below the cap
(default 5%): the strongest player left takes the cheapest teammate (2v2) or two
teammates (3v3) that reach the window, again and again. Step two keeps the teams
wanted (default 16) and swaps in unused players, weakest team first, to lift each
as close to the cap as it goes. Sign-ups are 200 random lists drawn from either the
players with o!TR matches or the whole TR top 1000. The page shows the count for
the whole pool and for the sign-up lists, the highest cap that still gives the
target, a cap sweep with each cap's drift, and one typical draft with each team's
map win against the rest of the field. Players outside the TR top 1000 are not in
the data, so the cheapest teammate is about TR #1000. That depresses the counts
at low caps and keeps stars like Raikouhou out when no two players on a list are
cheap enough.

**Floor rank** (settings bar on every formula page, shared by all of them and by
both team sizes; default #150,000, from #20,000 to #500,000): the weakest global
rank a team may register. It sets the skill-pp ceiling (`cap − (N−1) × value(floor)`),
which partners are legal, and the weakest teammate in the 3-player shapes. A
lower floor rank (a stronger floor) leaves stars less room: at a 20,000 cap,
Raikouhou's best 2-player team goes from 77% of maps (#150,000) to 85% (#40,000)
and 70% (#400,000). The Skill formula's straight-line fit stays on ranks
#50–#150,000, so moving the floor does not rescale its values. If a floor player
is worth more than a third of the cap, no team of three can register and the
page says so. Floors beyond the TR top 1000 (4,866pp) rest on the extrapolated
pp prior, so the weakest floors are the least certain.

When a third of the cap is worth more than the #1 player (a high K on the rank or
hybrid formula), the cap no longer binds; the page says so and the fairest-K
search skips those K.

## Drafted teams, 3v3 (`draft3.html`)

A second tournament format, with no cap and no player values: 48 players qualify
on an individual qualifier. Seeds 1–16 are pot 1 and captain a team, 17–32 are
pot 2, 33–48 are pot 3. Captains draft in two snake rounds: 16 → 1 from pot 2,
then 1 → 16 from pot 3. A team is three players and all three play every map.

The page runs the draft 200 times per setting and averages the runs. Two
settings add randomness:

| setting | what it does |
|---|---|
| Sign-ups | everyone in the pool (players with o!TR matches, or the TR top 1000) by default; lower it to draw a random list per draft |
| Qualifier luck | a sign-up's qualifier result is their expected score on the pool plus noise: luck × the model's score noise (σ = 0.137) averaged over a 6-map qualifier. 0% seeds by skill alone; 100% is about ±56k per map |
| Skill-pp floor | off by default; on, a measured player who scores below what their pp predicts is counted at the typical skill for their pp (the cap pages' floor, applied to skill), in the qualifier, the picks and map wins alike |

Captains take the strongest player left in the pot by expected score on the pool.
Each team's number is its average map win against the other 15 teams in its
draft. The page shows the average drift from 50%, map win by captain seed (with
the same sign-ups under a skill-only qualifier as a dashed reference), which pot
each sign-up lands in by strength rank, one simulated draft, and every player's
qualify and pot odds.

## Map predictor (live)

`python serve.py` serves the dashboard at http://localhost:8765 (`PORT` env to
change it; the local preview uses 8766 because Anki's AnkiConnect also takes 8765) with a live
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

## Map library

`dashboard/maps.html` lists every map version played in the fetched matches,
one row per map and mods as played (NM and HD are separate rows because HD
changes what a map tests). Each row carries the skills the classifier labels it
with (feature at least +1 sd above a typical score, same features as the model),
its pattern mix and the osu! community tags. The page reads
`/api/maps?q=&skills=jump,burst&tags=streams&mods=HD,HDHR&sr_min=6&sr_max=7&sort=sr&dir=asc&offset=0&limit=50`:
`q` matches name or ID, `skills` and `tags` must all match, `mods` matches any,
and `sort` also accepts a skill name. The catalog is `model/maps.json`, written
by `build.py` (all-matches dataset) or on its own with `python maplist.py`
(cache only, no API calls).
