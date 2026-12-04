export function localDateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function formatDuration(totalSec: number): string {
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function friendlyError(msg: string): string {
  const m = msg.toLowerCase();
  if (m.includes("token expired") || m.includes("certificate for key id"))
    return "Session expired. Please sign in again.";
  if (m.includes("unauthorized") || m.includes("forbidden"))
    return "Access denied.";
  if (m.includes("429") || m.includes("rate limit") || m.includes("too many requests"))
    return "Rate limit reached. Please try again in 15 minutes.";
  if (m.includes("postgres") || m.includes("database") || m.includes("socket"))
    return "Database connection error. Please try again later.";
  if (m.includes("failed to fetch") || m.includes("networkerror") || m.includes("load failed"))
    return "Network error. Check your connection and try again.";
  return msg;
}

export function defaultDate(): string {
  const now = new Date();
  return `${now.getFullYear()}-01-01`;
}

export function decodeJwt(token: string): { picture?: string; name?: string; exp?: number } {
  try {
    return JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return {};
  }
}

/** `theme` for @react-oauth/google's <GoogleLogin>, matched to the app theme.
 *  Reads the attribute set on <html> (pre-paint + on every toggle). */
export function googleBtnTheme(): "outline" | "filled_black" {
  return document.documentElement.dataset.theme === "dark" ? "filled_black" : "outline";
}

/** True if the JWT is missing/malformed or its `exp` claim is in the past.
 *  `skewSec` treats a token expiring very soon as already expired. */
export function isTokenExpired(token: string | null | undefined, skewSec = 30): boolean {
  if (!token) return true;
  const { exp } = decodeJwt(token);
  if (!exp) return true;
  return Date.now() / 1000 >= exp - skewSec;
}

// ── Training summaries (pure, operate on Activity-like rows) ─────────────

type KmRow = { date: string; km: number };

function parseLocalDate(s: string): Date {
  const [y, m, d] = s.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** Monday of the week containing `d`, as YYYY-MM-DD. */
/** 1 → "1st", 2 → "2nd", 11 → "11th", 23 → "23rd". */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return n + (["th", "st", "nd", "rd"][n % 10] ?? "th");
}

/** Summary periods on the History tab. */
export type RunsPeriod = "4w" | "3m" | "year" | "all";

/** First date (YYYY-MM-DD, inclusive) of `period` ending `today`; null = no limit. */
export function periodStart(period: RunsPeriod, today: Date): string | null {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (period === "4w") d.setDate(d.getDate() - 27);
  else if (period === "3m") d.setMonth(d.getMonth() - 3, d.getDate() + 1);
  else if (period === "year") return `${today.getFullYear()}-01-01`;
  else return null;
  return localDateStr(d);
}

/** Page `page` (0-based, clamped) of `rows`, plus the page count (≥ 1). */
export function paginate<T>(rows: T[], page: number, size: number): { items: T[]; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const p = Math.min(Math.max(0, page), pages - 1);
  return { items: rows.slice(p * size, (p + 1) * size), page: p, pages };
}

export function weekStart(d: Date): string {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return localDateStr(x);
}

export interface PeriodTotals { km: number; runs: number }

/** This month from the 1st to today vs the previous month over the same day range. */
export function monthToDate(rows: KmRow[], today: Date): { current: PeriodTotals; previous: PeriodTotals } {
  const day = today.getDate();
  const curStart = localDateStr(new Date(today.getFullYear(), today.getMonth(), 1));
  const curEnd = localDateStr(today);
  const prevLastDay = new Date(today.getFullYear(), today.getMonth(), 0).getDate();
  const prevStart = localDateStr(new Date(today.getFullYear(), today.getMonth() - 1, 1));
  const prevEnd = localDateStr(new Date(today.getFullYear(), today.getMonth() - 1, Math.min(day, prevLastDay)));
  const current = { km: 0, runs: 0 };
  const previous = { km: 0, runs: 0 };
  for (const r of rows) {
    const d = r.date.slice(0, 10);
    if (d >= curStart && d <= curEnd) { current.km += r.km; current.runs++; }
    else if (d >= prevStart && d <= prevEnd) { previous.km += r.km; previous.runs++; }
  }
  return { current, previous };
}

/** km per week, keyed by the week's Monday. */
export interface MonthVsLastYear {
  /** 1–12 */
  month: number;
  km: number;
  /** Same month a year earlier — up to the same day when `partial`. */
  prevKm: number;
  /** Current, unfinished month: both values count only up to today's day of month. */
  partial: boolean;
  /** Month hasn't started yet (current year only). */
  future: boolean;
  /** Change vs. `prevKm` in %, null when there's nothing to compare with. */
  pct: number | null;
}

/**
 * Per-month km for `year` next to the same month of the previous year. For the
 * month in progress the comparison is to-date: Dec 1–3 this year vs. Dec 1–3
 * last year, not vs. the whole of last December.
 */
export function monthlyVsLastYear(rows: KmRow[], year: number, today: Date): MonthVsLastYear[] {
  const thisYear = today.getFullYear(), thisMonth = today.getMonth() + 1;
  const sum = (y: number, m: number, untilDay = 31) => {
    const prefix = `${y}-${String(m).padStart(2, "0")}-`;
    return rows
      .filter((r) => r.date.startsWith(prefix) && Number(r.date.slice(8, 10)) <= untilDay)
      .reduce((acc, r) => acc + r.km, 0);
  };
  return Array.from({ length: 12 }, (_, i) => {
    const month = i + 1;
    const future = year > thisYear || (year === thisYear && month > thisMonth);
    const partial = year === thisYear && month === thisMonth;
    const until = partial ? today.getDate() : 31;
    const km = future ? 0 : sum(year, month, until);
    const prevKm = sum(year - 1, month, until);
    const pct = !future && prevKm > 0 ? ((km - prevKm) / prevKm) * 100 : null;
    return { month, km, prevKm, partial, future, pct };
  });
}

export function weeklyKm(rows: KmRow[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) {
    const k = weekStart(parseLocalDate(r.date));
    out[k] = (out[k] || 0) + r.km;
  }
  return out;
}

/** Current week's km vs the average of the previous `weeks` full weeks. */
export function weekVsAverage(rows: KmRow[], today: Date, weeks = 4): { current: number; average: number } {
  const byWeek = weeklyKm(rows);
  const thisMonday = parseLocalDate(weekStart(today));
  let sum = 0;
  for (let i = 1; i <= weeks; i++) {
    const m = new Date(thisMonday);
    m.setDate(m.getDate() - 7 * i);
    sum += byWeek[localDateStr(m)] || 0;
  }
  return { current: byWeek[localDateStr(thisMonday)] || 0, average: sum / weeks };
}

/** Cumulative km by day-of-year (index 0 = Jan 1) for `year`, up to `untilDay` (inclusive). */
export function cumulativeYearKm(rows: KmRow[], year: number, untilDay = 365): number[] {
  const daily = new Array(untilDay + 1).fill(0);
  const jan1 = new Date(year, 0, 1).getTime();
  for (const r of rows) {
    if (!r.date.startsWith(`${year}-`)) continue;
    const idx = Math.round((parseLocalDate(r.date).getTime() - jan1) / 86_400_000);
    if (idx >= 0 && idx <= untilDay) daily[idx] += r.km;
  }
  for (let i = 1; i < daily.length; i++) daily[i] += daily[i - 1];
  return daily;
}

export interface GearForecast { weeklyKm: number; weeksLeft: number | null; date: string | null }

/** Projected date a shoe reaches its limit, from its average weekly km over the last `weeks` weeks. */
export function gearForecast(
  rows: (KmRow & { gear: string })[],
  gear: string,
  totalKm: number,
  limitKm: number | null,
  today: Date,
  weeks = 8,
): GearForecast {
  const from = new Date(today);
  from.setDate(from.getDate() - 7 * weeks);
  const fromStr = localDateStr(from);
  const recent = rows.filter((r) => r.gear === gear && r.date.slice(0, 10) > fromStr)
    .reduce((s, r) => s + r.km, 0);
  const weekly = recent / weeks;
  if (!limitKm || weekly <= 0) return { weeklyKm: weekly, weeksLeft: null, date: null };
  const weeksLeft = Math.max(0, (limitKm - totalKm) / weekly);
  const d = new Date(today);
  d.setDate(d.getDate() + Math.round(weeksLeft * 7));
  return { weeklyKm: weekly, weeksLeft, date: localDateStr(d) };
}

/** "46:24" / "1:48:58" → seconds; null if unparseable. */
export function parseTimeStr(s: string): number | null {
  const parts = s.trim().split(":").map(Number);
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !Number.isFinite(p))) return null;
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}

/** Riegel race-time prediction: T2 = T1 · (D2/D1)^1.06. */
export function riegel(timeSec: number, fromM: number, toM: number, exponent = 1.06): number {
  return timeSec * Math.pow(toM / fromM, exponent);
}

// ── Calendar: plan vs. actual ───────────────────────────────────────────

/** Garmin sport key → running/strength/cycling/swimming/other; "" if unknown.
 *  Mirrors normalize_sport in api/_calendar.py. */
export function normalizeSport(key: string): string {
  const k = key.trim().toLowerCase();
  if (!k) return "";
  if (k.includes("run")) return "running";
  if (k.includes("strength") || k.includes("hiit")) return "strength";
  if (k.includes("cycl") || k.includes("bik") || k.includes("ride")) return "cycling";
  if (k.includes("swim")) return "swimming";
  return "other";
}

const RUN_WORDS = ["бег", "run", "темп", "интервал", "кросс", "фартлек", "длительн", "восстанов", "fartlek", "tempo", "long", "easy"];

/** Workout category from Garmin's sport key; the workout name is only a fallback
 *  for items where Garmin didn't report a sport. */
export function workoutType(name: string, type: string): string {
  const fromGarmin = normalizeSport(type);
  if (fromGarmin) return fromGarmin;
  const n = name.toLowerCase();
  if (n.includes("upper") || n.includes("lower") || n.includes("push") || n.includes("pull") || n.includes("strength") || n.includes("силов")) return "strength";
  if (RUN_WORDS.some((w) => n.includes(w)) || /\d\s*[хx]\s*\d/.test(n)) return "running";
  if (n.includes("bike") || n.includes("велос") || n.includes("cycling")) return "cycling";
  if (n.includes("swim") || n.includes("плав")) return "swimming";
  return "other";
}

/** Only runs can be checked against Strava; everything else is "untracked". */
export type PlanStatus = "done" | "missed" | "planned" | "untracked";

export function planStatus(
  p: { date: string; name: string; activity_type: string },
  runDates: Set<string>,
  todayStr: string,
): PlanStatus {
  if (workoutType(p.name, p.activity_type) !== "running") return "untracked";
  if (runDates.has(p.date)) return "done";
  return p.date < todayStr ? "missed" : "planned";
}

/** Planned runs completed in the week starting `monday`, counting only days that
 *  are already decided (past days, plus today once it's done). */
/** Whether the plan for `dateStr` is on record (plans before `trackedSince` were never stored). */
export function planKnown(dateStr: string, trackedSince: string | null | undefined): boolean {
  return !!trackedSince && dateStr >= trackedSince;
}

export function weekAdherence(
  planned: { date: string; name: string; activity_type: string }[],
  runDates: Set<string>,
  monday: string,
  todayStr: string,
): { done: number; total: number } {
  const end = new Date(monday + "T00:00:00");
  end.setDate(end.getDate() + 6);
  const endStr = localDateStr(end);
  let done = 0, total = 0;
  for (const p of planned) {
    if (p.date < monday || p.date > endStr) continue;
    const st = planStatus(p, runDates, todayStr);
    if (st === "done") { done++; total++; }
    else if (st === "missed") total++;
  }
  return { done, total };
}

// ── Training load (CTL / ATL / TSB) ─────────────────────────────────────

// Must match _CTL_TAU / _ATL_TAU in api/sync_strava.py.
export const CTL_TAU = 42;
export const ATL_TAU = 7;

export interface LoadPoint { date: string; ctl: number; atl: number; tsb: number }

/** Daily fitness (CTL), fatigue (ATL) and form (TSB = CTL − ATL) for `days` days
 *  ending at `today`. Values are stored per activity, so rest days decay the
 *  last known value exponentially. Days before the first scored activity are skipped. */
export function trainingLoadSeries(
  rows: { date: string; fitness_score: number | null; atl_score: number | null }[],
  today: Date,
  days: number,
): LoadPoint[] {
  const scored = rows
    .filter((r) => r.fitness_score !== null && r.atl_score !== null)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (scored.length === 0) return [];
  // Last value per date (rows sharing a date carry the same end-of-day values).
  const byDate = new Map<string, { ctl: number; atl: number }>();
  for (const r of scored) byDate.set(r.date.slice(0, 10), { ctl: r.fitness_score!, atl: r.atl_score! });
  const dates = [...byDate.keys()];

  const out: LoadPoint[] = [];
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1));
  let j = -1;
  for (let i = 0; i < days; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const ds = localDateStr(d);
    while (j + 1 < dates.length && dates[j + 1] <= ds) j++;
    if (j < 0) continue;
    const last = byDate.get(dates[j])!;
    const gap = Math.round((d.getTime() - parseLocalDate(dates[j]).getTime()) / 86_400_000);
    const ctl = last.ctl * Math.exp(-gap / CTL_TAU);
    const atl = last.atl * Math.exp(-gap / ATL_TAU);
    out.push({ date: ds, ctl, atl, tsb: ctl - atl });
  }
  return out;
}

// ── Heart-rate zones from per-bpm histograms ────────────────────────────

/** Seconds per zone for one histogram; zones are ordered with exclusive `max`. */
export function zoneSeconds(hist: { min: number; sec: number[] }, zones: { max: number }[]): number[] {
  const out = zones.map(() => 0);
  hist.sec.forEach((s, i) => {
    const bpm = hist.min + i;
    const z = zones.findIndex((zone) => bpm < zone.max);
    out[z === -1 ? zones.length - 1 : z] += s;
  });
  return out;
}

/** Seconds per zone per week (keyed by Monday), oldest first. */
export function weeklyZoneSeconds(
  rows: { date: string; hr_hist?: { min: number; sec: number[] } | null }[],
  zones: { max: number }[],
): { week: string; sec: number[] }[] {
  const byWeek: Record<string, number[]> = {};
  for (const r of rows) {
    if (!r.hr_hist) continue;
    const wk = weekStart(parseLocalDate(r.date));
    const z = zoneSeconds(r.hr_hist, zones);
    byWeek[wk] = (byWeek[wk] ?? zones.map(() => 0)).map((v, i) => v + z[i]);
  }
  return Object.keys(byWeek).sort().map((week) => ({ week, sec: byWeek[week] }));
}

/** Zones with `bounds` (exclusive upper bounds of all but the last zone) applied;
 *  falls back to the zones' own `max` when bounds are missing or the wrong length. */
export function zonesWithBounds<Z extends { max: number }>(zones: Z[], bounds: number[] | undefined): Z[] {
  if (!bounds || bounds.length !== zones.length - 1) return zones;
  return zones.map((z, i) => ({ ...z, max: i < bounds.length ? bounds[i] : Infinity }));
}

/** HR zones with the API's bounds and, for the athlete's own zones, their names ("Z2 Endurance"). */
export function resolvedHrZones<Z extends { max: number; label: string }>(
  zones: Z[], info: { bounds: number[]; labels?: string[] } | undefined,
): Z[] {
  const withBounds = zonesWithBounds(zones, info?.bounds);
  const labels = info?.labels;
  if (!labels || labels.length !== zones.length) return withBounds;
  return withBounds.map((z, i) => ({ ...z, label: `Z${i + 1} ${labels[i]}` }));
}

/** "4:53" → 293 sec/km; null when it isn't m:ss. */
export function parsePace(s: string): number | null {
  const m = /^\s*(\d{1,2}):([0-5]\d)\s*$/.exec(s);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** "140, 157, 171" → [140, 157, 171]; null if any item isn't a number (or m:ss with `pace`). */
export function parseNumberList(s: string, pace = false): number[] | null {
  const parts = s.split(/[,;\s]+/).filter(Boolean);
  if (!parts.length) return null;
  const out = parts.map((p) => pace ? parsePace(p) : /^\d+$/.test(p) ? Number(p) : null);
  return out.every((x) => x !== null) ? (out as number[]) : null;
}

/** Human-readable range of zone `i` of `n` given exclusive bounds.
 *  kind "hr"/"power": ascending integers ("140–156", "≥183"); "pace": sec/km, slowest first. */
export function zoneRangeText(bounds: number[], i: number, kind: "hr" | "power" | "pace"): string {
  const n = bounds.length + 1;
  if (kind === "pace") {
    const p = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
    if (i === 0) return `slower than ${p(bounds[0])}`;
    if (i === n - 1) return `faster than ${p(bounds[n - 2])}`;
    return `${p(bounds[i - 1])}–${p(bounds[i])}`;
  }
  if (i === 0) return kind === "power" ? `0–${bounds[0] - 1}` : `<${bounds[0]}`;
  if (i === n - 1) return `≥${bounds[n - 2]}`;
  return `${bounds[i - 1]}–${bounds[i] - 1}`;
}

// ── Sleep & recovery history (Health tab) ───────────────────────────────

/** Mean of the last `window` non-null values up to and including each index (null until `minCount`). */
export function rollingMean(values: (number | null)[], window: number, minCount = 3): (number | null)[] {
  return values.map((_, i) => {
    const xs = values.slice(Math.max(0, i - window + 1), i + 1).filter((v): v is number => v !== null);
    return xs.length >= minCount ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  });
}

/** Personal norm band: mean ± 1 SD of the previous `window` nights (excluding the night itself). */
export function baselineBand(
  values: (number | null)[], window = 28, minCount = 7,
): ({ lo: number; hi: number; mean: number } | null)[] {
  return values.map((_, i) => {
    const xs = values.slice(Math.max(0, i - window), i).filter((v): v is number => v !== null);
    if (xs.length < minCount) return null;
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
    return { lo: mean - sd, hi: mean + sd, mean };
  });
}

export const SHORT_NIGHT_SEC = 7 * 3600;

export interface SleepSummary { nights: number; avgSleepSec: number | null; avgHrv: number | null; shortNights: number }

/** Averages over nights whose wake-up date is within the last `days` days (today included). */
export function sleepSummary(
  rows: { date: string; sleep_sec: number | null; hrv_avg: number | null }[], today: Date, days: number,
): SleepSummary {
  const from = localDateStr(new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1)));
  const to = localDateStr(today);
  const inRange = rows.filter((r) => r.date >= from && r.date <= to);
  const sleeps = inRange.map((r) => r.sleep_sec).filter((v): v is number => !!v);
  const hrvs = inRange.map((r) => r.hrv_avg).filter((v): v is number => v !== null);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  return {
    nights: sleeps.length,
    avgSleepSec: avg(sleeps),
    avgHrv: avg(hrvs),
    shortNights: sleeps.filter((s) => s < SHORT_NIGHT_SEC).length,
  };
}

/** Minutes after 18:00 for a local "YYYY-MM-DDTHH:MM" — keeps bedtimes around midnight on one continuous axis. */
export function clockMinutesFrom18(ts: string | null): number | null {
  const m = ts?.match(/T(\d{2}):(\d{2})/);
  if (!m) return null;
  return (Number(m[1]) * 60 + Number(m[2]) - 18 * 60 + 1440) % 1440;
}

export type HeavyKind = "race" | "long" | "intervals";
/** Workout type of a single run (Gear tab). Hard-day kinds plus trail and easy. */
export type RunType = "race" | "trail" | "long" | "intervals" | "easy";

export const LONG_RUN_KM = 18;
export const LONG_RUN_SEC = 100 * 60;
/** Climb per km above which a run counts as trail. */
export const TRAIL_GAIN_M_PER_KM = 25;
const INTERVAL_RE = /interval|интервал|\d+\s*[x×х]\s*\d|fartlek|фартлек|tempo|темпов|repeats|повтор|threshold|порог/i;
const RACE_RE = /\brace\b|забег|старт|marathon|марафон|ultra|trail race|parkrun|competition/i;
const TRAIL_SHOE_RE = /trail/i;

interface RunLike {
  date: string;
  name: string;
  km: number;
  elapsed_sec: number;
  elevation?: number | null;
  gear?: string;
}

/**
 * Shared signals behind both hard-day markers (Health) and workout types (Gear):
 * race = on a competition date or race-like name; long = ≥ LONG_RUN_KM or
 * ≥ LONG_RUN_SEC; intervals = interval-like name; trail = > TRAIL_GAIN_M_PER_KM
 * climb per km or run in shoes with "trail" in their name.
 */
export function runFlags(a: RunLike, competitionDates: ReadonlySet<string>) {
  return {
    race: competitionDates.has(a.date.slice(0, 10)) || RACE_RE.test(a.name),
    long: a.km >= LONG_RUN_KM || a.elapsed_sec >= LONG_RUN_SEC,
    intervals: INTERVAL_RE.test(a.name),
    trail: (a.km > 0 && (a.elevation ?? 0) / a.km > TRAIL_GAIN_M_PER_KM) || TRAIL_SHOE_RE.test(a.gear ?? ""),
  };
}

/** One type per run, strongest first: race > trail > long > intervals > easy. */
export function classifyRun(a: RunLike, competitionDates: ReadonlySet<string>): RunType {
  const f = runFlags(a, competitionDates);
  if (f.race) return "race";
  if (f.trail) return "trail";
  if (f.long) return "long";
  if (f.intervals) return "intervals";
  return "easy";
}

/** Hard training days: races (competition dates or race-like names), long runs and interval sessions. */
export function heavyDays(activities: RunLike[], competitionDates: string[] = []): Map<string, HeavyKind> {
  const comps = new Set(competitionDates.map((d) => d.slice(0, 10)));
  const out = new Map<string, HeavyKind>();
  const rank: Record<HeavyKind, number> = { race: 3, long: 2, intervals: 1 };
  const put = (d: string, k: HeavyKind) => {
    const cur = out.get(d);
    if (!cur || rank[k] > rank[cur]) out.set(d, k);
  };
  for (const d of comps) put(d, "race");
  for (const a of activities) {
    const f = runFlags(a, comps);
    const d = a.date.slice(0, 10);
    if (f.race) put(d, "race");
    else if (f.long) put(d, "long");
    else if (f.intervals) put(d, "intervals");
  }
  return out;
}

export const RUN_TYPES: RunType[] = ["easy", "long", "intervals", "trail", "race"];

/** Race dates from the public stats payload, plus signed-in competitions (which add future races). */
export function raceDates(
  publicRaceDays: { date: string }[] | undefined,
  competitions: { date: string }[] | null | undefined,
): string[] {
  return [...new Set([...(publicRaceDays ?? []), ...(competitions ?? [])].map((r) => r.date.slice(0, 10)))].sort();
}

/** km per workout type for each shoe over the last `days` days (today included). */
export function gearKmByType(
  activities: (RunLike & { gear: string })[],
  competitionDates: string[],
  today: Date,
  days = 90,
): Map<string, Record<RunType, number>> {
  const comps = new Set(competitionDates.map((d) => d.slice(0, 10)));
  const from = localDateStr(new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1)));
  const to = localDateStr(today);
  const out = new Map<string, Record<RunType, number>>();
  for (const a of activities) {
    const d = a.date.slice(0, 10);
    if (!a.gear || d < from || d > to) continue;
    const row = out.get(a.gear) ?? { easy: 0, long: 0, intervals: 0, trail: 0, race: 0 };
    row[classifyRun(a, comps)] += a.km;
    out.set(a.gear, row);
  }
  return out;
}
