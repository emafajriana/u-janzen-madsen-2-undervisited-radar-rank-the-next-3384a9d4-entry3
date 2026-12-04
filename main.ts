// Undervisited Radar — rank the next Roblox breakout.
//
// Reads one snapshot of Roblox game records and writes a ranked shortlist
// of the games under 25,000 total visits most likely to pass 100,000
// visits within the following 30 days. Each eligible game gets a log-odds
// score assembled from terms measured on the public practice snapshots:
// growth slope, recent rate, the multiplier still needed to reach 100k,
// momentum, favorites share and session length. Games scoring >= 0 are
// listed best-first, at most 10. A snapshot whose platform-wide drift is
// flat (a no-breakout week) is answered with an empty list.
//
// Node 22, standard library only, offline, deterministic.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Game = {
  id: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  days_since_release: number;
  daily_visits: number[];
};

// Step function: the value of the first edge strictly above v, else the
// last value.
function bucket(v: number, edges: number[], vals: number[]): number {
  for (let i = 0; i < edges.length; i++) {
    if (v < edges[i]) return vals[i];
  }
  return vals[vals.length - 1];
}

// Least-squares slope of log(visits + 1) over the window.
function logSlope(d: number[]): number {
  const n = d.length;
  if (n < 2) return 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i++) {
    sx += i;
    sy += Math.log(d[i] + 1);
  }
  const mx = sx / n;
  const my = sy / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - mx) * (Math.log(d[i] + 1) - my);
    den += (i - mx) * (i - mx);
  }
  return den !== 0 ? num / den : 0;
}

// Mean of the last k entries (dividing by k even on a short tail).
function lastMean(d: number[], k: number): number {
  const take = d.slice(Math.max(0, d.length - k));
  let s = 0;
  for (const v of take) s += v;
  return s / k;
}

// Platform drift: total daily visits in the second half of the window
// over the first half, summed across every game in the snapshot. At or
// below 1.07 the week is a no-breakout week (practice: 0.98–1.06, while
// breakout weeks run 1.09–1.70).
function platformDrift(games: Game[]): number {
  let ln = Infinity;
  for (const g of games) ln = Math.min(ln, g.daily_visits.length);
  if (ln < 2) return 1;
  const h = Math.floor(ln / 2);
  let first = 0;
  let second = 0;
  for (const g of games) {
    const d = g.daily_visits;
    for (let i = 0; i < h; i++) first += d[i];
    for (let i = d.length - h; i < d.length; i++) second += d[i];
  }
  return first > 0 ? second / first : 1;
}

// Audience quality: favorites share of visits plus average session
// length. In practice a favorites share under 3% breaks out 1 time in
// 58, a share of 9% or more about a third of the time; sessions of
// 12+ minutes help, under 8 minutes hurt.
function quality(fav: number, sess: number): number {
  return (
    bucket(fav, [0.03, 0.05, 0.07, 0.09], [-2.1, -0.5, 0.25, 0.7, 0.9]) +
    bucket(sess, [8, 12, 16, 20], [-1.0, -0.65, 0.35, 0.5, 0.2])
  );
}

// The grower score, shared by the steady tier, the mid-age tier and the
// routed mid-slope tier. Terms: quality, an age term (growers of 80+
// days are rejected outright), the last-7-day rate (600–1,000/day is
// the sweet spot), the whole-window slope, the first-half slope, the
// multiplier still needed to reach 100k (3–5x is the sweet spot; the
// 8–15x band is penalized a steep −0.6), and a momentum term for the
// last 3 days against the 3 before them.
//
// Peak-sustained rescue (+3.2): a big near-target grower (rate ≥ 1,000,
// multiplier < 3x) whose last-3-day rate still runs at ≥ 70% of its
// best day, with momentum 1.2–2.2 and favorites ≥ 4%. Of the 58 such
// growers in practice, the ones failing the sustained test went 0-for-54;
// the 4 passing it produced 2 breakouts and 2 near-misses above 80k.
function growerScore(
  g: Game,
  d: number[],
  slope: number,
  firstSlope: number,
  r7: number,
  r3: number,
  base: number,
): number {
  const fav = g.visits > 0 ? Math.min(g.favorites / g.visits, 0.15) : 0;
  const sess = g.avg_session_min;
  const age = g.days_since_release;
  const need = (100000 - g.visits) / 30;
  const mult7 = r7 > 0 ? need / r7 : 99;
  const mom3 =
    d.length >= 6 ? r3 / Math.max(lastMean(d.slice(0, d.length - 3), 3), 1) : 1;
  let mx = 0;
  for (const v of d) if (v > mx) mx = v;
  const r3mx = mx !== 0 ? r3 / mx : 0;
  const peak =
    r7 >= 1000 && mult7 < 3 && r3mx >= 0.7 && mom3 >= 1.2 && mom3 < 2.2 && fav >= 0.04;
  let s = base + quality(fav, sess);
  if (age >= 80) return -10;
  s += age >= 45 ? -1.4 : 0.4;
  s += bucket(r7, [300, 600, 1000], [-0.55, -0.08, 0.8, -1.1]);
  s += bucket(slope, [0.12, 0.18], [-0.65, -0.1, 0.55]);
  s += bucket(firstSlope, [0.05, 0.12], [-0.8, 0, 0.5]);
  s += bucket(mult7, [3, 5, 8, 15], [-0.9, 0.7, 0.15, -0.6, -1.0]);
  s += mom3 >= 1.2 && mom3 <= 2.2 ? 0.3 : -0.3;
  if (peak) s += 3.2;
  return s;
}

// Score one game by the first tier that claims it.
function scoreGame(g: Game): number {
  const d = g.daily_visits;
  const n = d.length;
  const r3 = lastMean(d, 3);
  const r7 = lastMean(d, 7);
  const nzList = d.filter((v) => v > 0);
  const nz = nzList.length;
  const sAll = logSlope(d);
  const s7 = logSlope(d.slice(Math.max(0, n - 7)));
  const sFirst = logSlope(n >= 7 ? d.slice(0, 7) : d.slice(0, Math.max(2, Math.floor(n / 2))));
  const accel = s7 - sFirst;
  let mx = 0;
  for (const v of d) if (v > mx) mx = v;
  const mxIdx = d.indexOf(mx);
  const age = g.days_since_release;
  const fav = g.visits > 0 ? Math.min(g.favorites / g.visits, 0.15) : 0;
  const sess = g.avg_session_min;

  // Hard rejects: a fading spike (best day old and > 2.5x the recent
  // average — 0 of 251 in practice) and a late surge (slope arrived
  // only in the last week — 0 of 88).
  if (mx / Math.max(r7, 1) > 2.5 && mxIdx < n - 3) return -10;
  if (accel > 0.15 && nz === n) return -10;

  // Steady growers: every day nonzero, slope above the gate, real rate.
  if (nz === n && n >= 7 && sAll > 0.08 && r7 > 100) {
    return growerScore(g, d, sAll, sFirst, r7, r3, 0);
  }
  // Mid-age growers: 7–13 nonzero days in a 14-day window, slope taken
  // over the nonzero days, same score with a −0.5 base.
  if (nz >= 7 && nz <= 13 && n === 14) {
    const sNz = logSlope(nzList);
    if (sNz > 0.08 && r7 > 100) {
      const sFirstNz =
        nzList.length >= 4 ? logSlope(nzList.slice(0, Math.floor(nzList.length / 2))) : sNz;
      return growerScore(g, d, sNz, sFirstNz, r7, r3, -0.5);
    }
  }
  // New launches: age ≤ 6 with at most 6 nonzero days and a last-3-day
  // rate above 150. A launch already above 1,500/day is rejected (0 of
  // 23). A single strong first day earns +0.5. Proven-launch bonus
  // (+0.6): at least 3 observed days, a sustained 600–1,500/day and a
  // favorites share ≥ 7% broke out in 4 of 12 practice cases against a
  // launch base rate of 18 of 366.
  if (age <= 6 && nz <= 6 && r3 > 150) {
    if (r3 > 1500) return -10;
    let s = -1.5 + quality(fav, sess);
    s += bucket(r3, [400, 800, 1200], [-0.3, 0, 0.2, -0.2]);
    if (nz === 1) s += 0.5;
    if (nz >= 3 && r3 >= 600 && r3 < 1500 && fav >= 0.07) s += 0.6;
    return s;
  }
  // Flat high-rate: flat slope, rate above 500/day, favorites ≥ 6% —
  // a low filler tier at half quality weight.
  if (nz === n && Math.abs(sAll) <= 0.05 && r7 > 500 && fav >= 0.06) {
    return -1 + quality(fav, sess) * 0.5;
  }
  // Mid growers: slope 0.03–0.08, rate above 200/day, younger than 45
  // days. One shape is routed into the full grower score instead: a
  // slow-slope grower whose last 3 days sustain ≥ 70% of its best day
  // at a rate of 600+/day with momentum 1.2–2.2 and favorites ≥ 4%
  // (its whole-window slope can sit a hair under the steady gate while
  // the peak-sustained rescue applies).
  if (nz === n && sAll > 0.03 && sAll <= 0.08 && r7 > 200 && age < 45) {
    const mom3 =
      d.length >= 6 ? r3 / Math.max(lastMean(d.slice(0, d.length - 3), 3), 1) : 1;
    const r3mx = mx !== 0 ? r3 / mx : 0;
    if (r7 >= 600 && r3mx >= 0.7 && mom3 >= 1.2 && mom3 < 2.2 && fav >= 0.04) {
      return growerScore(g, d, sAll, sFirst, r7, r3, 0);
    }
    return -1.5 + quality(fav, sess) * 0.5 + bucket(r7, [600, 1000], [-0.3, 0, 0.4, -0.5]);
  }
  return -5;
}

// Rank one snapshot: an empty list on a no-breakout week, otherwise
// every eligible game scoring >= 0, best first (ties by descending
// id), at most 10.
function rankSnapshot(games: Game[]): string[] {
  if (games.length === 0) return [];
  if (platformDrift(games) <= 1.07) return [];
  const scored: Array<[string, number]> = [];
  for (const g of games) {
    if (g.visits < 25000) scored.push([g.id, scoreGame(g)]);
  }
  const picked = scored
    .filter((x) => x[1] >= 0)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0));
  return picked.slice(0, 10).map((x) => x[0]);
}

function answerFor(text: string): string {
  const snap = JSON.parse(text) as { games?: Game[] };
  const ranked = rankSnapshot(Array.isArray(snap.games) ? snap.games : []);
  return JSON.stringify({ ranked });
}

// Process every <id>.in in inDir, writing <id>.out to outDir.
function runDir(inDir: string, outDir: string): void {
  mkdirSync(outDir, { recursive: true });
  for (const name of readdirSync(inDir)) {
    if (!name.endsWith(".in")) continue;
    const text = readFileSync(join(inDir, name), "utf8");
    writeFileSync(join(outDir, name.slice(0, -3) + ".out"), answerFor(text) + "\n");
  }
}

function main(): void {
  // The dev driver presents each case through the environment.
  const envIn = process.env.MAKEFUN_INPUT_DIR;
  const envOut = process.env.MAKEFUN_OUTPUT_DIR;
  if (envIn && envOut && existsSync(envIn)) {
    runDir(envIn, envOut);
    return;
  }
  if (existsSync("/input")) {
    runDir("/input", "/output");
    return;
  }
  const relIn = join(process.cwd(), "input");
  if (existsSync(relIn)) {
    runDir(relIn, join(process.cwd(), "output"));
    return;
  }
  const text = readFileSync(0, "utf8");
  process.stdout.write(answerFor(text) + "\n");
}

main();
