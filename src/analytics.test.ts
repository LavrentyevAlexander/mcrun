import { describe, expect, it } from "vitest";
import {
  acwrSeries, acwrZone, bandTotals, bestEffortCurve, blockVsLastYear, decouplingRuns, fmtPace,
  monthlyCadence, paceByTemperature, predictRaces, shoeWarnings, shoeWearLevel, startHeatmap,
  trailRuns, weeklyBandPace, weeklyMonotony,
} from "./analytics";
import { localDateStr } from "./utils";

const run = (over: Partial<Record<string, unknown>> & { date: string }) => ({
  name: "Easy run", strava_id: 1, km: 10, elapsed_sec: 3000, elevation: 50, gear: "Shoe", avg_hr: 140,
  relative_effort: null as number | null, ...over,
});

describe("ACWR", () => {
  it("is 1 under steady daily load and rises with a spike", () => {
    const today = new Date(2026, 11, 4);
    const rows = Array.from({ length: 40 }, (_, i) => {
      return { date: localDateStr(new Date(2026, 11, 4 - i)), relative_effort: 50 };
    });
    const steady = acwrSeries(rows, today, 3);
    expect(steady).toHaveLength(3);
    expect(steady[2].ratio).toBeCloseTo(1);
    rows[0].relative_effort = 400;
    const spike = acwrSeries(rows, today, 1)[0];
    expect(spike.ratio!).toBeGreaterThan(1.3);
    expect(acwrZone(spike.ratio!)).not.toBe("optimal");
  });

  it("is null without chronic load and zones follow the thresholds", () => {
    expect(acwrSeries([], new Date(2026, 0, 10), 1)[0].ratio).toBeNull();
    expect(acwrZone(0.7)).toBe("low");
    expect(acwrZone(1.0)).toBe("optimal");
    expect(acwrZone(1.4)).toBe("caution");
    expect(acwrZone(1.6)).toBe("high");
  });
});

describe("weeklyMonotony", () => {
  it("is high when every day is the same and null when completely flat", () => {
    // Week of Mon 2026-11-23 … Sun 2026-11-29
    const days = ["23", "24", "25", "26", "27", "28", "29"];
    const varied = days.map((d, i) => ({ date: `2026-11-${d}`, relative_effort: i % 2 ? 100 : 20 }));
    const [w] = weeklyMonotony(varied, new Date(2026, 10, 29), 1);
    expect(w.week).toBe("2026-11-23");
    expect(w.load).toBe(100 * 3 + 20 * 4);
    expect(w.monotony!).toBeCloseTo((380 / 7) / Math.sqrt(days.reduce((s, _, i) => s + ((i % 2 ? 100 : 20) - 380 / 7) ** 2, 0) / 7));
    expect(w.partial).toBe(false);
    const flat = weeklyMonotony(days.map((d) => ({ date: `2026-11-${d}`, relative_effort: 50 })), new Date(2026, 10, 29), 1)[0];
    expect(flat.monotony).toBeNull();
  });

  it("marks the current week partial", () => {
    const [w] = weeklyMonotony([{ date: "2026-12-01", relative_effort: 50 }], new Date(2026, 11, 2), 1);
    expect(w.partial).toBe(true);
    expect(w.load).toBe(50);
  });
});

describe("efficiency", () => {
  it("decoupling keeps steady runs of 60 min+", () => {
    const rows = [
      run({ date: "2026-11-02", hr_drift: 3, elapsed_sec: 4000 }),
      run({ date: "2026-11-01", hr_drift: 4, elapsed_sec: 4000 }),
      run({ date: "2026-11-03", hr_drift: 9, elapsed_sec: 4000, name: "6x1km intervals" }),
      run({ date: "2026-11-04", hr_drift: 2, elapsed_sec: 3000 }),
      run({ date: "2026-11-05", hr_drift: null, elapsed_sec: 5000 }),
    ];
    expect(decouplingRuns(rows, new Set()).map((r) => r.date)).toEqual(["2026-11-01", "2026-11-02"]);
  });

  it("band pace combines seconds and metres per week", () => {
    const hist = { min: 130, sec: [100, 200, 300], m: [300, 600, 900] };
    expect(bandTotals(hist, 131, 140)).toEqual({ sec: 500, m: 1500 });
    const rows = [run({ date: "2026-11-30", hr_hist: { min: 140, sec: [600, 600], m: [2000, 2000] } }),
      run({ date: "2026-12-02", hr_hist: { min: 140, sec: [600], m: [2000] } }),
      run({ date: "2026-11-20", hr_hist: { min: 140, sec: [60], m: [200] } })];
    expect(weeklyBandPace(rows, 140, 150)).toEqual([{ week: "2026-11-30", pace: 300, sec: 1800 }]);
  });

  it("trail runs need a GAP and climb or trail shoes", () => {
    const rows = [run({ date: "2026-11-01", elevation: 500, gap_sec: 300 }),
      run({ date: "2026-11-02", elevation: 20, gap_sec: 300 }),
      run({ date: "2026-11-03", elevation: 20, gap_sec: 300, gear: "Speedgoat Trail" }),
      run({ date: "2026-11-04", elevation: 500 })];
    expect(trailRuns(rows, new Set()).map((r) => r.date)).toEqual(["2026-11-03", "2026-11-01"]);
  });
});

describe("best efforts and predictions", () => {
  const rows = [
    run({ date: "2026-10-01", strava_id: 1, efforts: { "1000": 230, "5000": 1250, "10000": 2600 } }),
    run({ date: "2026-11-01", strava_id: 2, efforts: { "1000": 225, "5000": 1200 } }),
    run({ date: "2025-01-01", strava_id: 3, efforts: { "1000": 210 } }),
  ];

  it("picks the fastest effort per distance in the window", () => {
    const curve = bestEffortCurve(rows, "2026-01-01");
    expect(curve.map((e) => [e.distance, e.sec, e.strava_id])).toEqual([[1000, 225, 2], [5000, 1200, 2], [10000, 2600, 1]]);
    expect(bestEffortCurve(rows)[0].sec).toBe(210);
  });

  it("predicts each race from the closest long-enough effort", () => {
    const p = predictRaces(bestEffortCurve(rows, "2026-01-01"));
    expect(p.map((x) => x.basis.distance)).toEqual([5000, 10000, 10000, 10000]);
    expect(p[0].sec).toBe(1200);
    expect(p[2].sec).toBeCloseTo(2600 * Math.pow(21097 / 10000, 1.06));
    expect(predictRaces(bestEffortCurve([run({ date: "2026-01-01", efforts: { "1000": 200 } })]))).toEqual([]);
  });
});

describe("block vs last year", () => {
  it("compares the same dates a year apart", () => {
    const rows = [run({ date: "2026-12-01", km: 20, elapsed_sec: 6000 }), run({ date: "2026-11-01", km: 5 }),
      run({ date: "2025-12-02", km: 10, elapsed_sec: 3600, avg_hr: null })];
    const { current, previous } = blockVsLastYear(rows, new Date(2026, 11, 4), 28);
    expect(current.from).toBe("2026-11-07");
    expect(current.km).toBe(20);
    expect(current.longRuns).toBe(1);
    expect(current.pace).toBe(300);
    expect(previous.from).toBe("2025-11-07");
    expect(previous.km).toBe(10);
    expect(previous.hr).toBeNull();
  });
});

describe("habits", () => {
  it("heatmap counts weekday × hour", () => {
    const g = startHeatmap([run({ date: "2026-11-30", start_local: "2026-11-30T07:15" }),
      run({ date: "2026-12-06", start_local: "2026-12-06T18:59" }), run({ date: "2026-12-06" })]);
    expect(g[0][7]).toBe(1); // Monday
    expect(g[6][18]).toBe(1); // Sunday
    expect(g.flat().reduce((a, b) => a + b, 0)).toBe(2);
  });

  it("cadence is time-weighted and stride is metres per step", () => {
    const m = monthlyCadence([run({ date: "2026-11-01", cadence: 170, elapsed_sec: 3600, km: 10 }),
      run({ date: "2026-11-02", cadence: 180, elapsed_sec: 1800, km: 5 })]);
    expect(m).toHaveLength(1);
    const steps = 170 * 60 + 180 * 30;
    expect(m[0].cadence).toBeCloseTo((steps / 5400) * 60);
    expect(m[0].stride).toBeCloseTo(15000 / steps);
  });

  it("temperature buckets use easy runs only", () => {
    const b = paceByTemperature([run({ date: "2026-07-01", temp_c: 27, km: 10, elapsed_sec: 3300, gap_sec: 320 }),
      run({ date: "2026-07-02", temp_c: 29.9, km: 10, elapsed_sec: 3100 }),
      run({ date: "2026-01-02", temp_c: 3, km: 10, elapsed_sec: 3000 }),
      run({ date: "2026-01-03", temp_c: 3, km: 25, elapsed_sec: 8000 })], new Set());
    expect(b.map((x) => [x.from, x.runs])).toEqual([[0, 1], [25, 2]]);
    expect(b[1].pace).toBeCloseTo(315);
  });
});

describe("shoe wear", () => {
  it("warns for active shoes from 600 km, replace from 800 km", () => {
    expect(shoeWearLevel(599)).toBeNull();
    expect(shoeWearLevel(600)).toBe("check");
    expect(shoeWearLevel(812)).toBe("replace");
    const w = shoeWarnings(
      { A: { total_km: 650 }, B: { total_km: 900 }, Old: { total_km: 1200 }, New: { total_km: 50 } },
      [{ date: "2026-12-01", gear: "A" }, { date: "2026-11-20", gear: "B" }, { date: "2026-05-01", gear: "Old" }, { date: "2026-12-02", gear: "New" }],
      new Date(2026, 11, 4),
    );
    expect(w.map((s) => [s.name, s.level])).toEqual([["B", "replace"], ["A", "check"]]);
  });

  it("formats pace", () => {
    expect(fmtPace(305.4)).toBe("5:05");
    expect(fmtPace(299.6)).toBe("5:00");
  });
});
