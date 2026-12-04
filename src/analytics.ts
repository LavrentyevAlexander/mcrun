// Training analytics: pure helpers behind the Load, Efficiency, Habits and
// Performance tabs and the shoe-wear warnings. All inputs are Activity-like rows.
import { localDateStr, riegel, runFlags, weekStart } from "./utils";

function parseLocalDate(s: string): Date {
  const [y, m, d] = s.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}

function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

// ── Load: ACWR and monotony from Strava relative effort ─────────────────

type EffortRow = { date: string; relative_effort: number | null };

/** Relative effort summed per date (YYYY-MM-DD). */
export function loadByDate(rows: EffortRow[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    if (!r.relative_effort) continue;
    const d = r.date.slice(0, 10);
    out.set(d, (out.get(d) ?? 0) + r.relative_effort);
  }
  return out;
}

export const ACWR_ACUTE_DAYS = 7;
export const ACWR_CHRONIC_DAYS = 28;
export const ACWR_CAUTION = 1.3;
export const ACWR_HIGH = 1.5;
export const ACWR_LOW = 0.8;

export type AcwrZone = "low" | "optimal" | "caution" | "high";

export function acwrZone(ratio: number): AcwrZone {
  if (ratio > ACWR_HIGH) return "high";
  if (ratio > ACWR_CAUTION) return "caution";
  if (ratio < ACWR_LOW) return "low";
  return "optimal";
}

export interface AcwrPoint { date: string; acute: number; chronic: number; ratio: number | null }

/**
 * Acute:chronic workload ratio per day for `days` days ending `today`: average
 * daily load of the last 7 days over the average of the last 28 (rolling
 * averages, rest days count as 0). Null while the chronic load is 0.
 */
export function acwrSeries(rows: EffortRow[], today: Date, days: number): AcwrPoint[] {
  const load = loadByDate(rows);
  const sum = (end: Date, n: number) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += load.get(localDateStr(addDays(end, -i))) ?? 0;
    return s;
  };
  const out: AcwrPoint[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = addDays(today, -i);
    const acute = sum(d, ACWR_ACUTE_DAYS) / ACWR_ACUTE_DAYS;
    const chronic = sum(d, ACWR_CHRONIC_DAYS) / ACWR_CHRONIC_DAYS;
    out.push({ date: localDateStr(d), acute, chronic, ratio: chronic > 0 ? acute / chronic : null });
  }
  return out;
}

export const MONOTONY_HIGH = 2;

export interface WeekMonotony {
  week: string;
  load: number;
  /** Mean daily load ÷ its standard deviation (Foster); null when every day is equal. */
  monotony: number | null;
  /** Weekly load × monotony. */
  strain: number | null;
  /** Current week: only the days up to today count. */
  partial: boolean;
}

/** Foster's training monotony and strain for the last `weeks` Monday–Sunday weeks. */
export function weeklyMonotony(rows: EffortRow[], today: Date, weeks: number): WeekMonotony[] {
  const load = loadByDate(rows);
  const thisMonday = parseLocalDate(weekStart(today));
  const out: WeekMonotony[] = [];
  for (let w = weeks - 1; w >= 0; w--) {
    const monday = addDays(thisMonday, -7 * w);
    const daily: number[] = [];
    for (let i = 0; i < 7; i++) {
      const d = addDays(monday, i);
      if (d > today) break;
      daily.push(load.get(localDateStr(d)) ?? 0);
    }
    const total = daily.reduce((a, b) => a + b, 0);
    const mean = total / daily.length;
    const sd = Math.sqrt(daily.reduce((a, b) => a + (b - mean) ** 2, 0) / daily.length);
    const monotony = sd > 0 ? mean / sd : null;
    out.push({
      week: localDateStr(monday), load: total, monotony,
      strain: monotony !== null ? total * monotony : null, partial: daily.length < 7,
    });
  }
  return out;
}

// ── Efficiency ──────────────────────────────────────────────────────────

interface RunRow {
  date: string;
  name: string;
  strava_id: number;
  km: number;
  elapsed_sec: number;
  elevation?: number | null;
  gear?: string;
  avg_hr?: number | null;
  gap_sec?: number | null;
  hr_drift?: number | null;
  temp_c?: number | null;
  cadence?: number | null;
  start_local?: string | null;
  relative_effort?: number | null;
  hr_hist?: { min: number; sec: number[]; m?: number[] | null } | null;
  efforts?: Record<string, number> | null;
}

export const DRIFT_GOOD = 5;
export const DRIFT_MIN_SEC = 60 * 60;

/** Aerobic decoupling of steady long-ish runs (60 min+, no races or intervals), oldest first. */
export function decouplingRuns<R extends RunRow>(acts: R[], competitionDates: ReadonlySet<string>): R[] {
  return acts
    .filter((a) => a.hr_drift != null && a.elapsed_sec >= DRIFT_MIN_SEC)
    .filter((a) => { const f = runFlags(a, competitionDates); return !f.race && !f.intervals; })
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Moving seconds and grade-adjusted metres spent at lo ≤ bpm < hi. */
export function bandTotals(hist: { min: number; sec: number[]; m?: number[] | null }, lo: number, hi: number) {
  let sec = 0, m = 0;
  if (!hist.m) return { sec, m };
  hist.sec.forEach((s, i) => {
    const bpm = hist.min + i;
    if (bpm >= lo && bpm < hi) { sec += s; m += hist.m![i] ?? 0; }
  });
  return { sec, m };
}

export interface BandPacePoint { week: string; pace: number; sec: number }

/** Grade-adjusted pace (s/km) while HR was in [lo, hi), per week; weeks with
 *  under `minSec` in the band are skipped. Oldest first. */
export function weeklyBandPace(acts: RunRow[], lo: number, hi: number, minSec = 15 * 60): BandPacePoint[] {
  const byWeek = new Map<string, { sec: number; m: number }>();
  for (const a of acts) {
    if (!a.hr_hist?.m) continue;
    const t = bandTotals(a.hr_hist, lo, hi);
    if (!t.sec) continue;
    const wk = weekStart(parseLocalDate(a.date));
    const cur = byWeek.get(wk) ?? { sec: 0, m: 0 };
    byWeek.set(wk, { sec: cur.sec + t.sec, m: cur.m + t.m });
  }
  return [...byWeek.entries()]
    .filter(([, v]) => v.sec >= minSec && v.m > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, v]) => ({ week, pace: v.sec / (v.m / 1000), sec: v.sec }));
}

/** Trailing mean over `window` points (fewer at the start). */
export function trailingMean(xs: number[], window: number): number[] {
  return xs.map((_, i) => {
    const s = xs.slice(Math.max(0, i - window + 1), i + 1);
    return s.reduce((a, b) => a + b, 0) / s.length;
  });
}

/** Trail runs with a grade-adjusted pace, newest first. */
export function trailRuns<R extends RunRow>(acts: R[], competitionDates: ReadonlySet<string>): R[] {
  return acts
    .filter((a) => a.gap_sec && a.km > 0 && runFlags(a, competitionDates).trail)
    .sort((a, b) => b.date.localeCompare(a.date));
}

// ── Best efforts and race predictions ───────────────────────────────────

export const EFFORT_DISTANCES = [400, 800, 1000, 1609, 3000, 5000, 10000, 15000, 21097, 30000, 42195];
export const EFFORT_LABEL: Record<number, string> = {
  400: "400 m", 800: "800 m", 1000: "1 km", 1609: "Mile", 3000: "3 km", 5000: "5 km",
  10000: "10 km", 15000: "15 km", 21097: "Half", 30000: "30 km", 42195: "Marathon",
};

export interface BestEffort { distance: number; sec: number; date: string; strava_id: number; name: string }

/** Fastest effort per distance among runs dated on/after `from` (all when null). */
export function bestEffortCurve(acts: RunRow[], from: string | null = null): BestEffort[] {
  const best = new Map<number, BestEffort>();
  for (const a of acts) {
    if (!a.efforts || (from && a.date.slice(0, 10) < from)) continue;
    for (const [k, sec] of Object.entries(a.efforts)) {
      const distance = Number(k);
      const cur = best.get(distance);
      if (!cur || sec < cur.sec) best.set(distance, { distance, sec, date: a.date.slice(0, 10), strava_id: a.strava_id, name: a.name });
    }
  }
  return EFFORT_DISTANCES.filter((d) => best.has(d)).map((d) => best.get(d)!);
}

/** Efforts long enough to predict race times from (Riegel is unreliable from short sprints). */
export const PREDICTION_BASIS_MIN_M = 5000;
export const RACE_TARGETS = [
  { distance: 5000, label: "5 km" },
  { distance: 10000, label: "10 km" },
  { distance: 21097, label: "Half marathon" },
  { distance: 42195, label: "Marathon" },
];

export interface RacePrediction { distance: number; label: string; sec: number; basis: BestEffort }

/** Riegel prediction per target from the recent best effort closest in distance
 *  (on a log scale; the longer one on a tie). */
export function predictRaces(curve: BestEffort[]): RacePrediction[] {
  const bases = curve.filter((e) => e.distance >= PREDICTION_BASIS_MIN_M);
  if (!bases.length) return [];
  return RACE_TARGETS.map((t) => {
    const basis = bases.reduce((best, e) => {
      const de = Math.abs(Math.log(t.distance / e.distance));
      const db = Math.abs(Math.log(t.distance / best.distance));
      return de < db - 1e-9 || (Math.abs(de - db) <= 1e-9 && e.distance > best.distance) ? e : best;
    });
    const sec = basis.distance === t.distance ? basis.sec : riegel(basis.sec, basis.distance, t.distance);
    return { ...t, sec, basis };
  });
}

// ── This block vs the same block last year ─────────────────────────────

export interface BlockTotals {
  from: string;
  to: string;
  km: number;
  runs: number;
  sec: number;
  elevation: number;
  /** s/km over all runs; null without runs. */
  pace: number | null;
  /** Time-weighted average HR; null without HR. */
  hr: number | null;
  longRuns: number;
  effort: number;
}

function blockTotals(acts: RunRow[], from: Date, to: Date): BlockTotals {
  const f = localDateStr(from), t = localDateStr(to);
  const rows = acts.filter((a) => a.date.slice(0, 10) >= f && a.date.slice(0, 10) <= t);
  const km = rows.reduce((s, a) => s + a.km, 0);
  const sec = rows.reduce((s, a) => s + a.elapsed_sec, 0);
  const hrRows = rows.filter((a) => a.avg_hr);
  const hrSec = hrRows.reduce((s, a) => s + a.elapsed_sec, 0);
  return {
    from: f, to: t, km, runs: rows.length, sec,
    elevation: rows.reduce((s, a) => s + (a.elevation ?? 0), 0),
    pace: km > 0 ? sec / km : null,
    hr: hrSec > 0 ? hrRows.reduce((s, a) => s + a.avg_hr! * a.elapsed_sec, 0) / hrSec : null,
    longRuns: rows.filter((a) => a.km >= 18).length,
    effort: rows.reduce((s, a) => s + (a.relative_effort ?? 0), 0),
  };
}

/** The last `days` days (today included) and the same dates a year earlier. */
export function blockVsLastYear(acts: RunRow[], today: Date, days: number): { current: BlockTotals; previous: BlockTotals } {
  const from = addDays(today, -(days - 1));
  const shift = (d: Date) => new Date(d.getFullYear() - 1, d.getMonth(), d.getDate());
  return { current: blockTotals(acts, from, today), previous: blockTotals(acts, shift(from), shift(today)) };
}

// ── Habits ──────────────────────────────────────────────────────────────

/** Runs per weekday (0 = Monday) × start hour, for runs dated on/after `from`. */
export function startHeatmap(acts: RunRow[], from: string | null = null): number[][] {
  const grid = Array.from({ length: 7 }, () => new Array(24).fill(0));
  for (const a of acts) {
    const m = a.start_local?.match(/^(\d{4}-\d{2}-\d{2})T(\d{2})/);
    if (!m || (from && m[1] < from)) continue;
    const wd = (parseLocalDate(m[1]).getDay() + 6) % 7;
    grid[wd][Number(m[2])]++;
  }
  return grid;
}

export interface MonthCadence { month: string; cadence: number; stride: number; runs: number }

/** Time-weighted cadence (spm) and average stride length (m) per month, oldest first. */
export function monthlyCadence(acts: RunRow[]): MonthCadence[] {
  const by = new Map<string, { sec: number; steps: number; m: number; runs: number }>();
  for (const a of acts) {
    if (!a.cadence || !a.elapsed_sec || !a.km) continue;
    const month = a.date.slice(0, 7);
    const cur = by.get(month) ?? { sec: 0, steps: 0, m: 0, runs: 0 };
    cur.sec += a.elapsed_sec;
    cur.steps += (a.cadence * a.elapsed_sec) / 60;
    cur.m += a.km * 1000;
    cur.runs++;
    by.set(month, cur);
  }
  return [...by.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([month, v]) => ({ month, cadence: (v.steps / v.sec) * 60, stride: v.m / v.steps, runs: v.runs }));
}

export const TEMP_STEP = 5;

export interface TempBucket { from: number; runs: number; km: number; pace: number; hr: number | null }

/**
 * Easy runs (no race / trail / long / intervals) grouped into TEMP_STEP °C
 * bands: distance-weighted grade-adjusted pace (raw pace when no GAP) and
 * time-weighted average HR. Coldest first.
 */
export function paceByTemperature(acts: RunRow[], competitionDates: ReadonlySet<string>): TempBucket[] {
  const by = new Map<number, { runs: number; km: number; sec: number; hrSec: number; hrSum: number }>();
  for (const a of acts) {
    if (a.temp_c == null || !a.km || !a.elapsed_sec) continue;
    const f = runFlags(a, competitionDates);
    if (f.race || f.trail || f.long || f.intervals) continue;
    const key = Math.floor(a.temp_c / TEMP_STEP) * TEMP_STEP;
    const cur = by.get(key) ?? { runs: 0, km: 0, sec: 0, hrSec: 0, hrSum: 0 };
    cur.runs++;
    cur.km += a.km;
    cur.sec += (a.gap_sec ?? a.elapsed_sec / a.km) * a.km;
    if (a.avg_hr) { cur.hrSec += a.elapsed_sec; cur.hrSum += a.avg_hr * a.elapsed_sec; }
    by.set(key, cur);
  }
  return [...by.entries()].sort(([a], [b]) => a - b).map(([from, v]) => ({
    from, runs: v.runs, km: v.km, pace: v.sec / v.km, hr: v.hrSec > 0 ? v.hrSum / v.hrSec : null,
  }));
}

// ── Shoe wear ───────────────────────────────────────────────────────────

/** Most running shoes lose cushioning somewhere between these mileages. */
export const SHOE_CHECK_KM = 600;
export const SHOE_REPLACE_KM = 800;
/** Only shoes run in recently get warnings (retired pairs stay quiet). */
export const SHOE_ACTIVE_DAYS = 60;

export type ShoeWearLevel = "check" | "replace";

export interface ShoeWarning { name: string; km: number; level: ShoeWearLevel; lastRun: string }

export function shoeWearLevel(km: number): ShoeWearLevel | null {
  if (km >= SHOE_REPLACE_KM) return "replace";
  if (km >= SHOE_CHECK_KM) return "check";
  return null;
}

/** Shoes used in the last SHOE_ACTIVE_DAYS days that are past SHOE_CHECK_KM, most worn first. */
export function shoeWarnings(
  gear: Record<string, { total_km: number }>,
  acts: { date: string; gear: string }[],
  today: Date,
): ShoeWarning[] {
  const since = localDateStr(addDays(today, -SHOE_ACTIVE_DAYS));
  const lastRun = new Map<string, string>();
  for (const a of acts) {
    const d = a.date.slice(0, 10);
    if (a.gear && d > (lastRun.get(a.gear) ?? "")) lastRun.set(a.gear, d);
  }
  return Object.entries(gear)
    .map(([name, g]) => ({ name, km: g.total_km, level: shoeWearLevel(g.total_km), lastRun: lastRun.get(name) ?? "" }))
    .filter((s): s is ShoeWarning => s.level !== null && s.lastRun > since)
    .sort((a, b) => b.km - a.km);
}

// ── Formatting ──────────────────────────────────────────────────────────

/** 305.4 → "5:05". */
export function fmtPace(secPerKm: number): string {
  const s = Math.round(secPerKm);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
