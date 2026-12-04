# Undervisited Radar — Rank the Next Roblox Breakout

[![rank](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/emafajriana/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4-entry3/rank.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![reward](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/emafajriana/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4-entry3/reward.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![bounty](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)

Entry for the make.fun bounty
[u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
("Undervisited Radar: Rank the Next Roblox Breakout", $500, Forecasting,
top 15 paid).

The program reads one snapshot of Roblox game records and writes a
ranked shortlist of the games under 25,000 total visits most likely to
pass 100,000 visits within the following 30 days: at most 10 ids,
best first, as `{"ranked":[...]}`. Node 22, standard library only,
offline, deterministic.

## How it runs

For each case the driver presents an input directory and an output
directory (via `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR`, or `/input`
and `/output`); every `<id>.in` there is answered with an `<id>.out`.
With no input directory present, one snapshot is read from stdin and
the answer is written to stdout.

## The model

A log-odds score per eligible game (visits < 25,000), calibrated on the
kit's public practice snapshots (13 cases, 2,326 eligible games with
known outcomes). Each term is a log-odds contribution measured on that
data:

- **Steady growers** (every day nonzero, log-slope > 0.08, last-7-day
  rate > 100/day): slope bucket, first-half slope (already growing in
  week 1), rate sweet spot 600–1,000/day, required multiplier to reach
  100k (3–5x sweet spot), momentum band (last 3 days at 1.2–2.2x the
  3 days before).
- **Mid-age growers** (7–13 nonzero days, slope over the nonzero days
  > 0.08): the same scoring with a −0.5 base.
- **New launches** (age ≤ 6, ≤ 6 nonzero days, last-3-day rate > 150):
  base −1.5 plus quality; a game whose very first day is already
  strong gets +0.5; the proven-launch cell (≥ 3 observed days,
  sustained 600–1,500/day, favorites share ≥ 7%) gets +0.6 — it broke
  out in 4 of 12 practice cases against a launch base rate of 4.9%.
- **Quality** (inside every tier): favorites share (< 3% → −2.1,
  ≥ 9% → +0.9; practice: a share under 3% breaks out 1 time in 58,
  a share of 9%+ about a third of the time) and session length
  (≥ 12 min positive, < 8 min negative).
- **Peak-sustained rescue (+3.2)**: a big near-target grower (rate
  ≥ 1,000/day, required multiplier < 3x) whose last-3-day rate still
  runs at ≥ 70% of its best day, with momentum 1.2–2.2 and favorites
  ≥ 4%. Of the 58 big near-target growers in practice, the ones
  failing the sustained test went 0-for-54; the 4 passing it produced
  2 breakouts and 2 near-misses above 80k. Slow-slope growers
  (0.03–0.08) with this shape are routed into the full grower score.
- **Distance penalty**: a required multiplier of 8–15x scores −0.6
  (that band broke out 11% vs 27% for the 3–5x sweet spot).
- **Hard rejects (−10)**: a fading spike (best day old and > 2.5x the
  recent average — 0 of 251 in practice), a late surge (slope arrived
  only in the last week — 0 of 88), a launch already above
  1,500/day (0 of 23), a steady grower older than 80 days (0 of 78).
- **Flat high-rate** games (flat, > 500/day, favorites ≥ 6%) and
  **mid growers** (slope 0.03–0.08, > 200/day, age < 45) are low
  filler tiers.
- **Week kind**: platform drift — the snapshot's second-half daily
  total over its first-half. At or below 1.07 the week is a
  no-breakout week and the answer is an empty list, the only passing
  answer there (practice: no-breakout weeks 0.98–1.06, breakout
  weeks 1.09–1.70).

The list is every game scoring ≥ 0, best first (ties by descending
id), at most 10.

## Local results

Official checker on all 13 public examples, and `grade-local
--driver process` on the pushed commit: **13/13 pass, 100/100 dev
points.**

| case | score | case | score |
| --- | --- | --- | --- |
| ex1 | 1.0000 | p07 | 0.6379 |
| p01 | 0.7654 | p08 | 0.8643 |
| p02 | 0.6131 | p09 | 0.7952 |
| p03 | 0.7039 | p10 | 1.0000 |
| p04 | 0.6992 | p11 | 1.0000 |
| p05 | 0.6367 | p12 | 1.0000 |
| p06 | 0.5674 | | |

Repeat runs are byte-identical; runtime is ~0.2 s of compute per case
against a 2 s cap. Edge cases: an empty games list, an all-ineligible
snapshot and an all-flat snapshot each answer `{"ranked":[]}`.

## License

MIT — see `LICENSE`.
