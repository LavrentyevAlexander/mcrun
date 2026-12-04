import { useState } from "react";
import type { Competition, StatsResponse } from "../../types";
import { LineChart, PACE_STEPS, shortMonth } from "../MiniChart";
import Skeleton from "../Skeleton";
import { localDateStr, raceDates } from "../../utils";
import { fmtPace, monthlyCadence, paceByTemperature, startHeatmap, TEMP_STEP } from "../../analytics";

interface HabitsTabProps {
  allTimeData: StatsResponse | null;
  allTimeLoading: boolean;
  allTimeError: string;
  competitions: Competition[] | null;
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const RANGES = [
  { months: 12, label: "Year" },
  { months: 36, label: "3 years" },
  { months: 0, label: "All" },
];
/** Heatmap shade steps (share of the busiest cell). */
const HEAT_STEPS = 5;

export default function HabitsTab({ allTimeData, allTimeLoading, allTimeError, competitions }: HabitsTabProps) {
  const [months, setMonths] = useState(12);
  if (allTimeError) return <p className="error">{allTimeError}</p>;
  if (allTimeLoading || !allTimeData) return <Skeleton variant="lines" rows={8} />;

  const today = new Date();
  const from = months ? localDateStr(new Date(today.getFullYear(), today.getMonth() - months, today.getDate())) : null;
  const acts = from ? allTimeData.activities.filter((a) => a.date >= from) : allTimeData.activities;
  const comps = new Set(raceDates(allTimeData.race_days, competitions));

  const heat = startHeatmap(acts);
  const heatMax = Math.max(1, ...heat.flat());
  const timed = heat.flat().reduce((a, b) => a + b, 0);
  const hours = heat[0].map((_, h) => heat.reduce((s, row) => s + row[h], 0));
  const firstHour = hours.findIndex((c) => c > 0), lastHour = 23 - [...hours].reverse().findIndex((c) => c > 0);
  const hourRange = firstHour < 0 ? [] : Array.from({ length: lastHour - firstHour + 1 }, (_, i) => firstHour + i);
  const peak = timed ? heat.flatMap((row, d) => row.map((c, h) => ({ c, d, h }))).sort((a, b) => b.c - a.c)[0] : null;

  const cad = monthlyCadence(acts);
  const temps = paceByTemperature(acts, comps);
  const tempRuns = temps.reduce((s, b) => s + b.runs, 0);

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
        <h3>When you run</h3>
        {timed ? (
          <>
            <p className="chart-caption">
              Runs by weekday and start hour ({timed} runs).
              {peak && <> Most often: <b>{WEEKDAYS[peak.d]} {String(peak.h).padStart(2, "0")}:00</b> ({peak.c}).</>}
            </p>
            <div className="heatmap" style={{ gridTemplateColumns: `2.5rem repeat(${hourRange.length}, minmax(0, 1fr))` }}>
              <span />
              {hourRange.map((h) => <span key={h} className="heatmap-hour">{h % 3 === 0 ? String(h).padStart(2, "0") : ""}</span>)}
              {heat.map((row, d) => (
                <div key={d} className="heatmap-row" style={{ display: "contents" }}>
                  <span className="heatmap-day">{WEEKDAYS[d]}</span>
                  {hourRange.map((h) => {
                    const c = row[h];
                    const step = c ? Math.ceil((c / heatMax) * HEAT_STEPS) : 0;
                    return (
                      <span key={h} className={`heatmap-cell heat-${step}`}
                        title={`${WEEKDAYS[d]} ${String(h).padStart(2, "0")}:00–${String(h).padStart(2, "0")}:59 — ${c} run${c === 1 ? "" : "s"}`} />
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="chart-legend heatmap-legend">
              <span>Fewer</span>
              {Array.from({ length: HEAT_STEPS }, (_, i) => <i key={i} className={`heatmap-cell heat-${i + 1}`} />)}
              <span>More</span>
            </div>
          </>
        ) : <p className="health-empty">No start times yet — run “Full Strava resync” once from the menu.</p>}
      </section>

      <section className="an-section">
        <h3>Cadence by month</h3>
        {cad.length > 1 ? (
          <div className="yearly-chart-wrap">
            <LineChart
              labels={cad.map((m) => m.month)}
              series={[{ label: "Cadence", values: cad.map((m) => m.cadence), className: "cum-line--current", dots: true }]}
              yFormat={(v) => `${Math.round(v)}`}
              tick={(i) => cad.length <= 12 || i % Math.ceil(cad.length / 12) === 0 ? shortMonth(cad[i].month) : null}
              titles={(i) => `${shortMonth(cad[i].month)} — ${Math.round(cad[i].cadence)} spm, stride ${cad[i].stride.toFixed(2)} m (${cad[i].runs} runs)`}
              height={200}
            />
          </div>
        ) : <p className="health-empty">No cadence yet — run “Full Strava resync” once from the menu.</p>}
        <h3>Stride length by month</h3>
        {cad.length > 1 && (
          <div className="yearly-chart-wrap">
            <LineChart
              labels={cad.map((m) => m.month)}
              series={[{ label: "Stride", values: cad.map((m) => m.stride), className: "cum-line--previous", dots: true }]}
              yFormat={(v) => `${v.toFixed(2)} m`}
              tick={(i) => cad.length <= 12 || i % Math.ceil(cad.length / 12) === 0 ? shortMonth(cad[i].month) : null}
              titles={(i) => `${shortMonth(cad[i].month)} — stride ${cad[i].stride.toFixed(2)} m, ${Math.round(cad[i].cadence)} spm`}
              height={200}
            />
          </div>
        )}
        <p className="hr-zones-note">Cadence in steps per minute (both feet), weighted by time. Stride = distance ÷ steps.</p>
      </section>

      <section className="an-section">
        <h3>Pace vs temperature</h3>
        {temps.length ? (
          <>
            <p className="chart-caption">
              Easy runs only ({tempRuns}), grade-adjusted pace, grouped by air temperature at mid-run. Higher = faster.
            </p>
            <div className="yearly-chart-wrap">
              <LineChart
                labels={temps.map((b) => String(b.from))}
                series={[{ label: "Pace", values: temps.map((b) => b.pace), className: "cum-line--current", dots: true }]}
                invert
                ySteps={PACE_STEPS}
                yFormat={fmtPace}
                tick={(i) => `${temps[i].from}…${temps[i].from + TEMP_STEP}°`}
                titles={(i) => {
                  const b = temps[i];
                  return `${b.from}…${b.from + TEMP_STEP} °C — ${fmtPace(b.pace)} /km${b.hr ? `, HR ${Math.round(b.hr)}` : ""}, ${b.runs} runs`;
                }}
                height={200}
              />
            </div>
            <div className="table-compact an-hide-mobile">
              <table>
                <thead><tr><th>Air, °C</th><th>Runs</th><th>Pace (GAP)</th><th>Avg HR</th></tr></thead>
                <tbody>
                  {temps.map((b) => (
                    <tr key={b.from}>
                      <td data-label="Air, °C">{b.from}…{b.from + TEMP_STEP}</td>
                      <td data-label="Runs">{b.runs}</td>
                      <td data-label="Pace (GAP)">{fmtPace(b.pace)}</td>
                      <td data-label="Avg HR">{b.hr ? Math.round(b.hr) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="hr-zones-note">Temperature comes from open-meteo for the run’s start point; treadmill runs have none.</p>
          </>
        ) : <p className="health-empty">No temperatures yet — they are looked up a few runs per sync.</p>}
      </section>
    </div>
  );
}
