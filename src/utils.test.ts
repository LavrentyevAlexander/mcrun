import { describe, it, expect } from "vitest";
import {
  formatDuration, ordinal, periodStart, paginate, friendlyError, localDateStr, defaultDate, isTokenExpired,
  weekStart, monthToDate, weeklyKm, weekVsAverage, cumulativeYearKm, gearForecast, parseTimeStr, riegel,
  workoutType, planStatus, weekAdherence, trainingLoadSeries, CTL_TAU, ATL_TAU,
  zoneSeconds, weeklyZoneSeconds, zonesWithBounds, resolvedHrZones, parsePace, parseNumberList, zoneRangeText,
  rollingMean, baselineBand, sleepSummary, clockMinutesFrom18, heavyDays, planKnown, monthlyVsLastYear, classifyRun, gearKmByType, raceDates,
} from "./utils";

function makeJwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) =>
    btoa(JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${b64({ alg: "none" })}.${b64(payload)}.sig`;
}

describe("formatDuration", () => {
  it("formats seconds under an hour as mm:ss", () => {
    expect(formatDuration(65)).toBe("1:05");
    expect(formatDuration(600)).toBe("10:00");
    expect(formatDuration(3599)).toBe("59:59");
  });

  it("formats seconds over an hour as h:mm:ss", () => {
    expect(formatDuration(3600)).toBe("1:00:00");
    expect(formatDuration(3661)).toBe("1:01:01");
    expect(formatDuration(7322)).toBe("2:02:02");
  });

  it("handles zero", () => {
    expect(formatDuration(0)).toBe("0:00");
  });
});

describe("friendlyError", () => {
  it("maps token-expired message", () => {
    expect(friendlyError("Token expired")).toBe("Session expired. Please sign in again.");
  });

  it("maps rate limit message", () => {
    expect(friendlyError("429 Too Many Requests")).toBe("Rate limit reached. Please try again in 15 minutes.");
  });

  it("maps database error", () => {
    expect(friendlyError("postgres connection refused")).toBe("Database connection error. Please try again later.");
  });

  it("maps network error", () => {
    expect(friendlyError("Failed to fetch")).toBe("Network error. Check your connection and try again.");
  });

  it("returns original message for unknown errors", () => {
    expect(friendlyError("something weird happened")).toBe("something weird happened");
  });
});

describe("localDateStr", () => {
  it("formats a date as YYYY-MM-DD", () => {
    expect(localDateStr(new Date(2024, 0, 5))).toBe("2024-01-05");
    expect(localDateStr(new Date(2024, 11, 31))).toBe("2024-12-31");
  });
});

describe("defaultDate", () => {
  it("returns Jan 1 of the current year", () => {
    const year = new Date().getFullYear();
    expect(defaultDate()).toBe(`${year}-01-01`);
  });
});

describe("isTokenExpired", () => {
  it("treats null/empty/garbage as expired", () => {
    expect(isTokenExpired(null)).toBe(true);
    expect(isTokenExpired("")).toBe(true);
    expect(isTokenExpired("not-a-jwt")).toBe(true);
  });

  it("treats a token with no exp claim as expired", () => {
    expect(isTokenExpired(makeJwt({ sub: "123" }))).toBe(true);
  });

  it("returns false for a token expiring comfortably in the future", () => {
    expect(isTokenExpired(makeJwt({ exp: Math.floor(Date.now() / 1000) + 3600 }))).toBe(false);
  });

  it("returns true for a token already past exp", () => {
    expect(isTokenExpired(makeJwt({ exp: Math.floor(Date.now() / 1000) - 10 }))).toBe(true);
  });

  it("applies the clock-skew window", () => {
    // expires in 10s, default skew is 30s → considered expired
    expect(isTokenExpired(makeJwt({ exp: Math.floor(Date.now() / 1000) + 10 }))).toBe(true);
  });
});

describe("weekStart", () => {
  it("returns the Monday of the week", () => {
    expect(weekStart(new Date(2026, 11, 2))).toBe("2026-11-30"); // Wed
    expect(weekStart(new Date(2026, 10, 30))).toBe("2026-11-30"); // Mon
    expect(weekStart(new Date(2026, 11, 6))).toBe("2026-11-30"); // Sun
  });
});

describe("monthToDate", () => {
  const rows = [
    { date: "2026-11-01", km: 10 },
    { date: "2026-11-02", km: 5 },
    { date: "2026-11-03", km: 7 }, // after same-day cutoff
    { date: "2026-12-01", km: 12 },
    { date: "2026-12-02", km: 8 },
  ];
  it("compares this month to the same day range of last month", () => {
    const r = monthToDate(rows, new Date(2026, 11, 2));
    expect(r.current).toEqual({ km: 20, runs: 2 });
    expect(r.previous).toEqual({ km: 15, runs: 2 });
  });
  it("clamps to the previous month's length", () => {
    const r = monthToDate([{ date: "2026-02-28", km: 9 }], new Date(2026, 2, 31));
    expect(r.previous.km).toBe(9);
  });
});

describe("weeklyKm / weekVsAverage", () => {
  const rows = [
    { date: "2026-11-02", km: 40 },
    { date: "2026-11-09", km: 30 },
    { date: "2026-11-16", km: 20 },
    { date: "2026-11-23", km: 10 },
    { date: "2026-12-01", km: 15 },
    { date: "2026-12-02", km: 5 },
  ];
  it("groups by Monday", () => {
    expect(weeklyKm(rows)["2026-11-30"]).toBe(20);
  });
  it("averages the previous full weeks", () => {
    expect(weekVsAverage(rows, new Date(2026, 11, 2))).toEqual({ current: 20, average: 25 });
  });
});

describe("cumulativeYearKm", () => {
  it("accumulates by day of year", () => {
    const c = cumulativeYearKm([{ date: "2026-01-01", km: 5 }, { date: "2026-01-03", km: 3 }, { date: "2025-01-02", km: 99 }], 2026, 4);
    expect(c).toEqual([5, 5, 8, 8, 8]);
  });
});

describe("gearForecast", () => {
  const today = new Date(2026, 11, 2);
  const rows = [
    { date: "2026-11-20", km: 48, gear: "Boston 12" },
    { date: "2026-11-25", km: 48, gear: "Boston 12" },
    { date: "2026-11-25", km: 50, gear: "Other" },
    { date: "2026-01-01", km: 500, gear: "Boston 12" }, // outside the window
  ];
  it("projects weeks to the limit", () => {
    const f = gearForecast(rows, "Boston 12", 595, 700, today);
    expect(f.weeklyKm).toBe(12);
    expect(f.weeksLeft).toBeCloseTo(8.75);
    expect(f.date).toBe("2027-02-01");
  });
  it("returns no date without a limit or recent use", () => {
    expect(gearForecast(rows, "Boston 12", 595, null, today).date).toBeNull();
    expect(gearForecast(rows, "Unused", 100, 700, today).date).toBeNull();
  });
});

describe("parseTimeStr / riegel", () => {
  it("parses mm:ss and h:mm:ss", () => {
    expect(parseTimeStr("46:24")).toBe(2784);
    expect(parseTimeStr("1:48:58")).toBe(6538);
    expect(parseTimeStr("—")).toBeNull();
  });
  it("predicts a half marathon from 10K", () => {
    const t = riegel(2784, 10000, 21097.5);
    expect(Math.round(t / 60)).toBe(102); // ~1:42
  });
});

describe("workoutType", () => {
  it("prefers Garmin's sport key over the name", () => {
    expect(workoutType("Upper Pull", "running")).toBe("running");
    expect(workoutType("Фартлек", "trail_running")).toBe("running");
    expect(workoutType("Длительный бег", "strength_training")).toBe("strength");
  });
  it("falls back to the name only when Garmin gave no sport", () => {
    expect(workoutType("Фартлек", "")).toBe("running");
    expect(workoutType("Восстановительная", "")).toBe("running");
    expect(workoutType("Upper Push", "")).toBe("strength");
  });
  it("guesses from the name", () => {
    expect(workoutType("Длительный бег", "")).toBe("running");
    expect(workoutType("2x24min", "")).toBe("running");
    expect(workoutType("Upper Pull ver. 2", "")).toBe("strength");
  });
});

describe("planStatus / weekAdherence", () => {
  const today = "2026-12-02";
  const runDates = new Set(["2026-11-30", "2026-12-02"]);
  const planned = [
    { date: "2026-11-30", name: "Интервалы", activity_type: "" }, // done
    { date: "2026-12-01", name: "Лёгкий бег", activity_type: "" }, // missed
    { date: "2026-12-01", name: "Upper Pull", activity_type: "" }, // untracked
    { date: "2026-12-02", name: "2x24min", activity_type: "" },    // done today
    { date: "2026-12-04", name: "Длительный бег", activity_type: "" }, // planned
    { date: "2026-11-27", name: "Лёгкий бег", activity_type: "" }, // previous week
  ];
  it("classifies each workout", () => {
    expect(planned.map((p) => planStatus(p, runDates, today)))
      .toEqual(["done", "missed", "untracked", "done", "planned", "missed"]);
  });
  it("does not count today as missed before it's run", () => {
    expect(planStatus({ date: today, name: "Бег", activity_type: "" }, new Set(), today)).toBe("planned");
  });
  it("counts only decided runs within the week", () => {
    expect(weekAdherence(planned, runDates, "2026-11-30", today)).toEqual({ done: 2, total: 3 });
    expect(weekAdherence(planned, runDates, "2026-11-23", today)).toEqual({ done: 0, total: 1 });
  });
});

describe("trainingLoadSeries", () => {
  const rows = [
    { date: "2026-11-28", fitness_score: 40, atl_score: 50 },
    { date: "2026-11-30", fitness_score: 42, atl_score: 60 },
    { date: "2026-11-30", fitness_score: 42, atl_score: 60 },
    { date: "2026-12-01", fitness_score: null, atl_score: null },
  ];
  const today = new Date(2026, 11, 2);
  const s = trainingLoadSeries(rows, today, 7);

  it("skips days before the first scored activity", () => {
    expect(s.map((p) => p.date)).toEqual(["2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]);
  });
  it("uses stored values on activity days", () => {
    expect(s[2]).toEqual({ date: "2026-11-30", ctl: 42, atl: 60, tsb: -18 });
  });
  it("decays across rest days", () => {
    expect(s[1].ctl).toBeCloseTo(40 * Math.exp(-1 / CTL_TAU));
    expect(s[4].atl).toBeCloseTo(60 * Math.exp(-2 / ATL_TAU));
    expect(s[4].tsb).toBeCloseTo(s[4].ctl - s[4].atl);
  });
  it("returns nothing without scores", () => {
    expect(trainingLoadSeries([{ date: "2026-12-01", fitness_score: null, atl_score: null }], today, 7)).toEqual([]);
  });
});

describe("zoneSeconds / weeklyZoneSeconds", () => {
  const zones = [{ max: 130 }, { max: 150 }, { max: Infinity }];
  it("buckets each bpm into its zone (max exclusive)", () => {
    expect(zoneSeconds({ min: 128, sec: [1, 2, 3] }, zones)).toEqual([3, 3, 0]);
    expect(zoneSeconds({ min: 149, sec: [5, 7] }, zones)).toEqual([0, 5, 7]);
  });
  it("sums by week and skips runs without a histogram", () => {
    const rows = [
      { date: "2026-12-01", hr_hist: { min: 120, sec: [10] } },
      { date: "2026-12-02", hr_hist: { min: 160, sec: [20] } },
      { date: "2026-11-25", hr_hist: { min: 140, sec: [30] } },
      { date: "2026-11-26", hr_hist: null },
    ];
    expect(weeklyZoneSeconds(rows, zones)).toEqual([
      { week: "2026-11-23", sec: [0, 30, 0] },
      { week: "2026-11-30", sec: [10, 0, 20] },
    ]);
  });
});

describe("zonesWithBounds", () => {
  const zones = [{ label: "Z1", max: 130 }, { label: "Z2", max: 150 }, { label: "Z3", max: Infinity }];
  it("applies bounds and keeps the top zone open", () => {
    expect(zonesWithBounds(zones, [146, 163])).toEqual([
      { label: "Z1", max: 146 }, { label: "Z2", max: 163 }, { label: "Z3", max: Infinity },
    ]);
  });
  it("keeps defaults when bounds are missing or malformed", () => {
    expect(zonesWithBounds(zones, undefined)).toBe(zones);
    expect(zonesWithBounds(zones, [140])).toBe(zones);
  });
});

describe("rollingMean", () => {
  it("averages the trailing window and skips gaps", () => {
    expect(rollingMean([1, 2, null, 4, 5], 3, 2)).toEqual([null, 1.5, 1.5, 3, 4.5]);
  });
});

describe("baselineBand", () => {
  it("uses only previous nights and needs enough of them", () => {
    const band = baselineBand([50, 50, 60, 60, 100], 4, 4);
    expect(band.slice(0, 4)).toEqual([null, null, null, null]);
    expect(band[4]).toEqual({ lo: 50, hi: 60, mean: 55 }); // the 100 itself doesn't move its own norm
  });
});

describe("sleepSummary", () => {
  const rows = [
    { date: "2026-11-20", sleep_sec: 30_000, hrv_avg: 70 }, // outside a 7-day window
    { date: "2026-11-28", sleep_sec: 27_000, hrv_avg: 60 },
    { date: "2026-12-01", sleep_sec: 21_600, hrv_avg: null },
    { date: "2026-12-03", sleep_sec: null, hrv_avg: 50 },
  ];
  it("counts nights, averages and short nights within the window", () => {
    expect(sleepSummary(rows, new Date(2026, 11, 3), 7)).toEqual({
      nights: 2, avgSleepSec: 24_300, avgHrv: 55, shortNights: 1,
    });
  });
});

describe("clockMinutesFrom18", () => {
  it("puts evening and morning on one axis", () => {
    expect(clockMinutesFrom18("2026-12-01T23:30")).toBe(330);
    expect(clockMinutesFrom18("2026-12-02T07:00")).toBe(780);
    expect(clockMinutesFrom18(null)).toBeNull();
  });
});

describe("heavyDays", () => {
  it("tags races, long runs and intervals, strongest kind wins per day", () => {
    const m = heavyDays([
      { date: "2026-11-01", name: "Morning run", km: 8, elapsed_sec: 2700 },
      { date: "2026-11-02", name: "2x24min", km: 12, elapsed_sec: 4000 },
      { date: "2026-11-03", name: "Длительная", km: 22, elapsed_sec: 8000 },
      { date: "2026-11-04", name: "Интервалы 6х800", km: 10, elapsed_sec: 3600 },
      { date: "2026-11-05", name: "Prokletje Trail", km: 30, elapsed_sec: 15000 },
    ], ["2026-11-05"]);
    expect(Object.fromEntries(m)).toEqual({
      "2026-11-02": "intervals", "2026-11-03": "long", "2026-11-04": "intervals", "2026-11-05": "race",
    });
  });
});

describe("planKnown", () => {
  it("only trusts dates from the first stored plan on", () => {
    expect(planKnown("2026-12-02", "2026-12-03")).toBe(false);
    expect(planKnown("2026-12-03", "2026-12-03")).toBe(true);
    expect(planKnown("2026-12-10", null)).toBe(false);
  });
});

describe("monthlyVsLastYear", () => {
  const rows = [
    { date: "2025-10-05", km: 100 }, { date: "2025-10-20", km: 76.8 },  // Oct 2025: 176.8
    { date: "2026-10-03", km: 198 },                                      // Oct 2026
    { date: "2025-12-02", km: 10 }, { date: "2025-12-03", km: 5 },        // Dec 1–3 2025: 15
    { date: "2025-12-04", km: 50 },                                       // after the 3rd — not compared
    { date: "2026-12-01", km: 12 },                                       // Dec 2026 to date
    { date: "2026-11-10", km: 30 },                                       // no Nov 2025
  ];
  const today = new Date(2026, 11, 3);
  const res = monthlyVsLastYear(rows, 2026, today);

  it("compares complete months with the whole month a year earlier", () => {
    const oct = res[9];
    expect(oct).toMatchObject({ month: 10, km: 198, partial: false, future: false });
    expect(oct.prevKm).toBeCloseTo(176.8);
    expect(oct.pct).toBeCloseTo(11.99, 1);
  });

  it("compares the current month only up to the same day", () => {
    expect(res[11]).toMatchObject({ month: 12, km: 12, prevKm: 15, partial: true, future: false });
    expect(res[11].pct).toBeCloseTo(-20);
  });

  it("has no % without last year's data", () => {
    expect(res[10]).toMatchObject({ km: 30, prevKm: 0, pct: null });
  });

  it("treats a past year as fully complete", () => {
    const dec2025 = monthlyVsLastYear(rows, 2025, today)[11];
    expect(dec2025).toMatchObject({ km: 65, partial: false, future: false, pct: null });
  });

  it("marks months not started yet", () => {
    const res2 = monthlyVsLastYear(rows, 2026, new Date(2026, 9, 15));
    expect(res2[10]).toMatchObject({ future: true, km: 0, pct: null });
    expect(res2[9]).toMatchObject({ partial: true, km: 198, prevKm: 100 }); // Oct 1–15 2025
  });
});

describe("classifyRun", () => {
  const none = new Set<string>();
  const run = (o: Partial<{ date: string; name: string; km: number; elapsed_sec: number; elevation: number | null; gear: string }>) =>
    ({ date: "2026-11-10", name: "Morning run", km: 8, elapsed_sec: 2700, elevation: 40, gear: "HOKA Clifton 10", ...o });

  it("tells the five types apart", () => {
    expect(classifyRun(run({}), none)).toBe("easy");
    expect(classifyRun(run({ name: "4х9min" }), none)).toBe("intervals");
    expect(classifyRun(run({ km: 20, elapsed_sec: 6600 }), none)).toBe("long");
    expect(classifyRun(run({ elevation: 260 }), none)).toBe("trail");          // 32 m/km
    expect(classifyRun(run({ gear: "ASICS Fuji Lite 4 trail" }), none)).toBe("trail");
    expect(classifyRun(run({ name: "Podgorica Millennium Run (10 km)" }), new Set(["2026-11-10"]))).toBe("race");
  });

  it("uses the 25 m/km threshold strictly", () => {
    expect(classifyRun(run({ km: 10, elevation: 250 }), none)).toBe("easy");
    expect(classifyRun(run({ km: 10, elevation: 251 }), none)).toBe("trail");
  });

  it("ranks race > trail > long > intervals", () => {
    const comps = new Set(["2026-11-10"]);
    expect(classifyRun(run({ km: 30, elapsed_sec: 15000, elevation: 1500 }), comps)).toBe("race");
    expect(classifyRun(run({ km: 25, elapsed_sec: 10000, elevation: 900 }), none)).toBe("trail");
    expect(classifyRun(run({ name: "1h40min (30min tempo)", km: 17.5, elapsed_sec: 6000 }), none)).toBe("long");
  });

  it("is consistent with heavyDays (Health) — same thresholds and names", () => {
    const acts = [run({ name: "Интервалы 6х800" }), run({ date: "2026-11-11", km: 22, elapsed_sec: 8000 })];
    expect(Object.fromEntries(heavyDays(acts))).toEqual({ "2026-11-10": "intervals", "2026-11-11": "long" });
  });
});

describe("gearKmByType", () => {
  it("sums km per shoe and type over the last N days", () => {
    const acts = [
      { date: "2026-12-01", name: "Easy", km: 8, elapsed_sec: 2700, elevation: 30, gear: "Clifton" },
      { date: "2026-11-20", name: "1h40min", km: 17.5, elapsed_sec: 6000, elevation: 60, gear: "Clifton" },
      { date: "2026-11-25", name: "3x12min", km: 11.5, elapsed_sec: 3600, elevation: 40, gear: "Boston" },
      { date: "2026-10-11", name: "Prokletje", km: 30, elapsed_sec: 15000, elevation: 1500, gear: "Fuji trail" },
      { date: "2026-08-01", name: "Old", km: 10, elapsed_sec: 3000, elevation: 0, gear: "Clifton" },   // > 90 days ago
      { date: "2026-12-02", name: "No shoe", km: 5, elapsed_sec: 1500, elevation: 0, gear: "" },
    ];
    const m = gearKmByType(acts, ["2026-10-11"], new Date(2026, 11, 3), 90);
    expect(Object.fromEntries(m)).toEqual({
      Clifton: { easy: 8, long: 17.5, intervals: 0, trail: 0, race: 0 },
      Boston: { easy: 0, long: 0, intervals: 11.5, trail: 0, race: 0 },
      "Fuji trail": { easy: 0, long: 0, intervals: 0, trail: 0, race: 30 },
    });
  });
});

describe("raceDates", () => {
  it("merges public past race days with signed-in competitions, deduplicated", () => {
    expect(raceDates([{ date: "2026-11-08" }, { date: "2026-09-19" }], null)).toEqual(["2026-09-19", "2026-11-08"]);
    expect(raceDates([{ date: "2026-11-08" }], [{ date: "2026-11-08" }, { date: "2026-12-13" }]))
      .toEqual(["2026-11-08", "2026-12-13"]);
    expect(raceDates(undefined, undefined)).toEqual([]);
  });
});

describe("ordinal", () => {
  it("adds English ordinal suffixes", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31, 111].map(ordinal)).toEqual(
      ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd", "31st", "111th"]);
  });
});

describe("periodStart", () => {
  const today = new Date(2026, 11, 4); // 4 Dec 2026
  it("covers the last 4 weeks including today", () => {
    expect(periodStart("4w", today)).toBe("2026-11-07");
  });
  it("covers the last 3 months", () => {
    expect(periodStart("3m", today)).toBe("2026-09-05");
  });
  it("starts the year on 1 January and has no limit for all", () => {
    expect(periodStart("year", today)).toBe("2026-01-01");
    expect(periodStart("all", today)).toBeNull();
  });
});

describe("paginate", () => {
  const rows = Array.from({ length: 53 }, (_, i) => i);
  it("slices pages and counts them", () => {
    expect(paginate(rows, 0, 25)).toEqual({ items: rows.slice(0, 25), page: 0, pages: 3 });
    expect(paginate(rows, 2, 25).items).toEqual([50, 51, 52]);
  });
  it("clamps out-of-range pages and handles an empty list", () => {
    expect(paginate(rows, 9, 25).page).toBe(2);
    expect(paginate([], 0, 25)).toEqual({ items: [], page: 0, pages: 1 });
  });
});

describe("athlete zones helpers", () => {
  it("parses paces and lists", () => {
    expect(parsePace("4:53")).toBe(293);
    expect(parsePace("4:5")).toBeNull();
    expect(parseNumberList("140, 157,171 183")).toEqual([140, 157, 171, 183]);
    expect(parseNumberList("6:42, 6:02", true)).toEqual([402, 362]);
    expect(parseNumberList("140, x")).toBeNull();
    expect(parseNumberList("  ")).toBeNull();
  });

  it("formats zone ranges", () => {
    const hr = [140, 157, 171, 183];
    expect([0, 1, 4].map((i) => zoneRangeText(hr, i, "hr"))).toEqual(["<140", "140–156", "≥183"]);
    const pace = [402, 362, 310, 293, 284, 263];
    expect([0, 1, 6].map((i) => zoneRangeText(pace, i, "pace"))).toEqual(["slower than 6:42", "6:42–6:02", "faster than 4:23"]);
    expect([0, 5].map((i) => zoneRangeText([191, 260, 311, 362, 414], i, "power"))).toEqual(["0–190", "≥414"]);
  });

  it("applies custom names and bounds to HR zones", () => {
    const base = [{ label: "Z1 A", max: 1 }, { label: "Z2 B", max: 2 }, { label: "Z3 C", max: Infinity }];
    expect(resolvedHrZones(base, { bounds: [140, 157], labels: ["Recovery", "Endurance", "Tempo"] }))
      .toEqual([{ label: "Z1 Recovery", max: 140 }, { label: "Z2 Endurance", max: 157 }, { label: "Z3 Tempo", max: Infinity }]);
    expect(resolvedHrZones(base, { bounds: [140, 157] })[1]).toEqual({ label: "Z2 B", max: 157 });
  });
});
