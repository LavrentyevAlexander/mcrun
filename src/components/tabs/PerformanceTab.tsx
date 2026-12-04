import { useState } from "react";
import type { GarminMetrics, StatsResponse } from "../../types";
import { LineChart, PACE_STEPS, shortDay } from "../MiniChart";
import Skeleton from "../Skeleton";
import { formatDuration, localDateStr } from "../../utils";
import {
  bestEffortCurve, blockVsLastYear, EFFORT_DISTANCES, EFFORT_LABEL, fmtPace, predictRaces, type BlockTotals,
} from "../../analytics";

interface PerformanceTabProps {
  runsData: StatsResponse | null;
  runsLoading: boolean;
  runsError: string;
  garminMetrics: GarminMetrics | null;
}

/** Recent form = best efforts of the last RECENT_DAYS days. */
const RECENT_DAYS = 90;
const BLOCKS = [
  { weeks: 4, label: "4 weeks" },
  { weeks: 8, label: "8 weeks" },
  { weeks: 12, label: "12 weeks" },
];

const GARMIN_KEY: Record<number, keyof GarminMetrics> = {
  5000: "race_5k", 10000: "race_10k", 21097: "race_hm", 42195: "race_marathon",
};

function fmtHours(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

interface BlockRow { label: string; cur: number | null; prev: number | null; fmt: (v: number) => string; lowerIsBetter?: boolean; neutral?: boolean }

function blockRows(c: BlockTotals, p: BlockTotals): BlockRow[] {
  return [
    { label: "Distance", cur: c.km, prev: p.km, fmt: (v) => `${Math.round(v)} km` },
    { label: "Runs", cur: c.runs, prev: p.runs, fmt: (v) => String(v) },
    { label: "Time", cur: c.sec, prev: p.sec, fmt: fmtHours },
    { label: "Climb", cur: c.elevation, prev: p.elevation, fmt: (v) => `${Math.round(v)} m` },
    { label: "Long runs (18 km+)", cur: c.longRuns, prev: p.longRuns, fmt: (v) => String(v) },
    { label: "Relative effort", cur: c.effort, prev: p.effort, fmt: (v) => String(Math.round(v)), neutral: true },
    { label: "Average pace", cur: c.pace, prev: p.pace, fmt: (v) => `${fmtPace(v)} /km`, lowerIsBetter: true },
    { label: "Average HR", cur: c.hr, prev: p.hr, fmt: (v) => `${Math.round(v)} bpm`, neutral: true },
  ];
}

export default function PerformanceTab({ runsData, runsLoading, runsError, garminMetrics }: PerformanceTabProps) {
  const [weeks, setWeeks] = useState(12);
  if (runsError) return <p className="error">{runsError}</p>;
  if (runsLoading || !runsData) return <Skeleton variant="lines" rows={8} />;

  const today = new Date();
  const recentFrom = localDateStr(new Date(today.getFullYear(), today.getMonth(), today.getDate() - (RECENT_DAYS - 1)));
  const acts = runsData.activities;
  const allTime = bestEffortCurve(acts);
  const recent = bestEffortCurve(acts, recentFrom);
  const predictions = predictRaces(recent);
  const dists = EFFORT_DISTANCES.filter((d) => allTime.some((e) => e.distance === d));
  const at = (curve: typeof allTime, d: number) => curve.find((e) => e.distance === d) ?? null;
  const block = blockVsLastYear(acts, today, weeks * 7);

  return (
    <div className="analytics">
      <section className="an-section">
        <h3>Race predictions</h3>
        {predictions.length ? (
          <>
            <div className="predictions-grid">
              {predictions.map((p) => {
                const garmin = garminMetrics?.[GARMIN_KEY[p.distance]] as string | null | undefined;
                return (
                  <div key={p.distance} className="prediction-block"
                    title={`From ${EFFORT_LABEL[p.basis.distance]} ${formatDuration(Math.round(p.basis.sec))} on ${shortDay(p.basis.date)} (${p.basis.name})`}>
                    <span className="prediction-dist">{p.label}</span>
                    <span className="prediction-time">{formatDuration(Math.round(p.sec))}</span>
                    <span className="prediction-sub">{fmtPace(p.sec / (p.distance / 1000))} /km</span>
                    {garmin && <span className="prediction-sub">Garmin {garmin}</span>}
                  </div>
                );
              })}
            </div>
            <p className="hr-zones-note">
              Riegel formula from your fastest segments of the last {RECENT_DAYS} days, each target from the closest distance
              (5 km and longer; hover a time to see which). Segments inside training runs are usually slower than race efforts,
              so treat these as a floor.
            </p>
          </>
        ) : <p className="health-empty">No 5 km+ efforts in the last {RECENT_DAYS} days yet. Older runs are re-analysed a few per sync.</p>}
      </section>

      <section className="an-section">
        <h3>Best efforts, 400 m to marathon</h3>
        {dists.length > 1 ? (
          <>
            <p className="chart-caption">Pace of your fastest segment at each distance — all time vs the last {RECENT_DAYS} days. Higher = faster.</p>
            <div className="yearly-chart-wrap">
              <LineChart
                labels={dists.map(String)}
                series={[
                  { label: "All time", values: dists.map((d) => { const e = at(allTime, d); return e ? e.sec / (d / 1000) : null; }), className: "cum-line--previous", dots: true },
                  { label: `Last ${RECENT_DAYS} days`, values: dists.map((d) => { const e = at(recent, d); return e ? e.sec / (d / 1000) : null; }), className: "cum-line--current", dots: true },
                ]}
                invert
                ySteps={PACE_STEPS}
                yFormat={fmtPace}
                tick={(i) => EFFORT_LABEL[dists[i]]}
                titles={(i) => {
                  const d = dists[i], a = at(allTime, d), r = at(recent, d);
                  return `${EFFORT_LABEL[d]} — all time ${a ? `${formatDuration(Math.round(a.sec))} (${shortDay(a.date)})` : "—"}; last ${RECENT_DAYS} d ${r ? formatDuration(Math.round(r.sec)) : "—"}`;
                }}
              />
            </div>
            <div className="chart-legend">
              <span><i className="cum-swatch cum-swatch--previous" />All time</span>
              <span><i className="cum-swatch cum-swatch--current" />Last {RECENT_DAYS} days</span>
            </div>
            <div className="table-compact">
              <table>
                <thead><tr><th>Distance</th><th>All time</th><th className="an-hide-mobile">Pace</th><th className="an-hide-mobile">Date</th><th>Last {RECENT_DAYS} days</th></tr></thead>
                <tbody>
                  {dists.map((d) => {
                    const a = at(allTime, d)!, r = at(recent, d);
                    return (
                      <tr key={d}>
                        <td data-label="Distance">{EFFORT_LABEL[d]}</td>
                        <td data-label="All time">
                          <a href={`https://www.strava.com/activities/${a.strava_id}`} target="_blank" rel="noopener noreferrer">{formatDuration(Math.round(a.sec))}</a>
                        </td>
                        <td data-label="Pace" className="an-hide-mobile">{fmtPace(a.sec / (d / 1000))}</td>
                        <td data-label="Date" className="an-hide-mobile">{a.date.split("-").reverse().join(".")}</td>
                        <td data-label={`Last ${RECENT_DAYS} days`}>{r ? formatDuration(Math.round(r.sec)) : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        ) : <p className="health-empty">Best efforts appear as runs are re-analysed (a few per sync).</p>}
      </section>

      <section className="an-section">
        <h3>This block vs the same weeks last year</h3>
        <div className="mileage-controls">
          <div className="view-toggle">
            {BLOCKS.map((b) => (
              <button key={b.weeks} className={weeks === b.weeks ? "active" : ""} onClick={() => setWeeks(b.weeks)}>{b.label}</button>
            ))}
          </div>
        </div>
        <div className="table-compact">
          <table>
            <thead>
              <tr>
                <th></th>
                <th>{shortDay(block.current.from)} – {shortDay(block.current.to)}</th>
                <th>Year before</th>
                <th>Change</th>
              </tr>
            </thead>
            <tbody>
              {blockRows(block.current, block.previous).map((r) => {
                const diff = r.cur !== null && r.prev !== null ? r.cur - r.prev : null;
                const pct = diff !== null && r.prev ? (diff / r.prev) * 100 : null;
                const better = diff === null || r.neutral || Math.abs(diff) < 1e-9 ? null : r.lowerIsBetter ? diff < 0 : diff > 0;
                return (
                  <tr key={r.label}>
                    <td data-label="">{r.label}</td>
                    <td data-label="This block"><b>{r.cur !== null ? r.fmt(r.cur) : "—"}</b></td>
                    <td data-label="Year before">{r.prev !== null ? r.fmt(r.prev) : "—"}</td>
                    <td data-label="Change" className={better === null ? "" : better ? "delta-up" : "delta-down"}>
                      {diff === null ? "—"
                        : r.lowerIsBetter ? `${diff > 0 ? "+" : "−"}${Math.round(Math.abs(diff))} s/km`
                        : pct !== null ? `${pct > 0 ? "+" : pct < 0 ? "−" : ""}${Math.abs(Math.round(pct))}%` : "new"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
