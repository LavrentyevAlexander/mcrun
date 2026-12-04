import { useState } from "react";
import type { AthleteZonesInput, Competition, StatsResponse } from "../../types";
import { LineChart, PACE_STEPS, shortDay } from "../MiniChart";
import Skeleton from "../Skeleton";
import ZonesCard from "../ZonesCard";
import { HR_ZONES } from "../../constants";
import { localDateStr, raceDates, resolvedHrZones, zoneRangeText } from "../../utils";
import { decouplingRuns, DRIFT_GOOD, fmtPace, trailingMean, trailRuns, weeklyBandPace } from "../../analytics";

interface EfficiencyTabProps {
  runsData: StatsResponse | null;
  runsLoading: boolean;
  runsError: string;
  competitions: Competition[] | null;
  onSaveZones: (input: AthleteZonesInput) => Promise<string | null>;
}

const RANGES = [
  { months: 6, label: "6 months" },
  { months: 12, label: "Year" },
  { months: 24, label: "2 years" },
];
const TRAIL_ROWS = 15;

export default function EfficiencyTab({ runsData, runsLoading, runsError, competitions, onSaveZones }: EfficiencyTabProps) {
  const [months, setMonths] = useState(12);
  if (runsError) return <p className="error">{runsError}</p>;
  if (runsLoading || !runsData) return <Skeleton variant="lines" rows={8} />;

  const today = new Date();
  const from = localDateStr(new Date(today.getFullYear(), today.getMonth() - months, today.getDate()));
  const comps = new Set(raceDates(runsData.race_days, competitions));
  const acts = runsData.activities.filter((a) => a.date >= from);

  // Decoupling
  const drift = decouplingRuns(acts, comps);
  const recent = drift.slice(-5);
  const recentAvg = recent.length ? recent.reduce((s, a) => s + a.hr_drift!, 0) / recent.length : null;

  // Pace at Z2
  const zones = resolvedHrZones(HR_ZONES, runsData.hr_zones);
  const z2lo = zones[0].max, z2hi = zones[1].max;
  const z2name = zones[1].label.replace(/^Z2\s*/, "") || "Z2";
  const pace = runsData.zones?.pace_bounds;
  const z2paceText = pace && pace.length === 6 ? zoneRangeText(pace, 1, "pace") : null;
  const z2 = weeklyBandPace(acts, z2lo, z2hi);
  const z2trend = trailingMean(z2.map((p) => p.pace), 4);
  const z2first = z2trend[0], z2last = z2trend[z2trend.length - 1];

  // Trails
  const trails = trailRuns(acts, comps).slice(0, TRAIL_ROWS);

  return (
    <div className="analytics">
      <div className="mileage-controls">
        <div className="view-toggle">
          {RANGES.map((r) => (
            <button key={r.months} className={months === r.months ? "active" : ""} onClick={() => setMonths(r.months)}>{r.label}</button>
          ))}
        </div>
      </div>

      <section className="an-section">
        <h3>Pace at Z2 heart rate</h3>
        <p className="chart-caption">
          Grade-adjusted pace while your heart rate was in Z2 {z2name} ({z2lo}–{z2hi - 1} bpm), per week; the line is the 4-week average.
          Faster at the same heart rate = better aerobic fitness.
          {z2trend.length > 1 && (
            <> Trend: <b>{fmtPace(z2first)}</b> → <b>{fmtPace(z2last)}</b> /km
              {" "}({z2last < z2first ? "faster" : z2last > z2first ? "slower" : "no change"} by {Math.round(Math.abs(z2first - z2last))} s/km).</>
          )}
          {z2paceText && <> Your Z2 pace zone: <b>{z2paceText}</b> /km.</>}
        </p>
        <div className="yearly-chart-wrap">
          {z2.length > 1 ? (
            <LineChart
              labels={z2.map((p) => p.week)}
              series={[
                { label: "Week", values: z2.map((p) => p.pace), className: "cum-line--previous", dots: true, line: false },
                { label: "4-week average", values: z2trend, className: "cum-line--current" },
              ]}
              invert
              ySteps={PACE_STEPS}
              yFormat={fmtPace}
              tick={(i) => i === 0 || z2[i].week.slice(5, 7) !== z2[i - 1].week.slice(5, 7) ? shortDay(z2[i].week).split(" ")[1] : null}
              titles={(i) => `Week of ${shortDay(z2[i].week)} — ${fmtPace(z2[i].pace)} /km over ${Math.round(z2[i].sec / 60)} min in Z2 (4-week avg ${fmtPace(z2trend[i])})`}
            />
          ) : <p className="health-empty">Not enough Z2 data yet. Older runs are re-analysed a few per sync.</p>}
        </div>
        <div className="chart-legend">
          <span><i className="cum-swatch cum-swatch--previous" />Week</span>
          <span><i className="cum-swatch cum-swatch--current" />4-week average</span>
        </div>
      </section>

      <section className="an-section">
        <h3>Aerobic decoupling on long runs</h3>
        <p className="chart-caption">
          How much pace per heartbeat drops from the first to the second half of a steady run of 60 min+ (warm-up skipped,
          hills adjusted). Under {DRIFT_GOOD}% = good aerobic endurance.
          {recentAvg !== null && <> Last {recent.length}: <b>{recentAvg.toFixed(1)}%</b> on average.</>}
        </p>
        <div className="yearly-chart-wrap">
          {drift.length > 1 ? (
            <LineChart
              labels={drift.map((a) => a.date + a.strava_id)}
              series={[{ label: "Decoupling", values: drift.map((a) => a.hr_drift!), className: "cum-line--current", dots: true, line: false }]}
              refLines={[{ y: DRIFT_GOOD, label: `${DRIFT_GOOD}%` }]}
              bands={[{ from: -100, to: DRIFT_GOOD, className: "an-band--ok" }]}
              yMin={Math.min(0, ...drift.map((a) => a.hr_drift!))}
              yFormat={(v) => `${v.toFixed(0)}%`}
              tick={(i) => i === 0 || drift[i].date.slice(0, 7) !== drift[i - 1].date.slice(0, 7) ? shortDay(drift[i].date).split(" ")[1] : null}
              titles={(i) => `${shortDay(drift[i].date)} · ${drift[i].name} · ${drift[i].km.toFixed(1)} km — ${drift[i].hr_drift!.toFixed(1)}%`}
            />
          ) : <p className="health-empty">No steady long runs with heart rate yet.</p>}
        </div>
      </section>

      <section className="an-section table-compact">
        <h3>Grade-adjusted pace on trails</h3>
        {trails.length ? (
          <table>
            <thead>
              <tr><th>Date</th><th>Run</th><th>km</th><th>Climb, m/km</th><th>Pace</th><th>GAP</th><th>Hills cost</th></tr>
            </thead>
            <tbody>
              {trails.map((a) => {
                const pace = a.elapsed_sec / a.km;
                return (
                  <tr key={a.strava_id}>
                    <td data-label="Date">{shortDay(a.date)}</td>
                    <td data-label="Run">
                      <a href={`https://www.strava.com/activities/${a.strava_id}`} target="_blank" rel="noopener noreferrer">{a.name}</a>
                    </td>
                    <td data-label="km">{a.km.toFixed(1)}</td>
                    <td data-label="Climb, m/km">{Math.round((a.elevation ?? 0) / a.km)}</td>
                    <td data-label="Pace">{fmtPace(pace)}</td>
                    <td data-label="GAP"><b>{fmtPace(a.gap_sec!)}</b></td>
                    <td data-label="Hills cost">+{Math.round(Math.max(0, pace - a.gap_sec!))} s/km</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : <p className="health-empty">No trail runs in this period.</p>}
        <p className="hr-zones-note">
          GAP = the flat pace with the same energy cost (Minetti model on Strava’s grade stream). Trail = over 25 m climb per km or a “trail” shoe.
        </p>
      </section>
      <ZonesCard hr={runsData.hr_zones} hrZones={zones} zones={runsData.zones} onSave={onSaveZones} />
    </div>
  );
}
