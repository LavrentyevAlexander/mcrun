import { useState } from "react";
import type { StatsResponse } from "../../types";
import LoadChart from "../LoadChart";
import { BarChart, LineChart, shortDay } from "../MiniChart";
import Skeleton from "../Skeleton";
import { trainingLoadSeries } from "../../utils";
import {
  ACWR_CAUTION, ACWR_HIGH, ACWR_LOW, acwrSeries, acwrZone, MONOTONY_HIGH, weeklyMonotony, type AcwrZone,
} from "../../analytics";

interface LoadTabProps {
  allTimeData: StatsResponse | null;
  allTimeLoading: boolean;
  allTimeError: string;
}

const RANGES = [
  { days: 90, label: "3 months" },
  { days: 180, label: "6 months" },
  { days: 365, label: "Year" },
];
const MONOTONY_WEEKS = 16;

const ACWR_TEXT: Record<AcwrZone, { label: string; cls: string; advice: string }> = {
  low:     { label: "Low",     cls: "badge--info",   advice: "Load is well below your recent norm — fine for a taper or recovery week." },
  optimal: { label: "Optimal", cls: "badge--good",   advice: "Load is in line with what your body is used to." },
  caution: { label: "Caution", cls: "badge--warn",   advice: "This week is a jump on your 4-week norm. Keep the next days easy." },
  high:    { label: "High",    cls: "badge--danger", advice: "Big spike on your 4-week norm — injury risk rises. Back off for a few days." },
};

export default function LoadTab({ allTimeData, allTimeLoading, allTimeError }: LoadTabProps) {
  const [days, setDays] = useState(180);
  if (allTimeError) return <p className="error">{allTimeError}</p>;
  if (allTimeLoading || !allTimeData) return <Skeleton variant="lines" rows={8} />;

  const today = new Date();
  const acts = allTimeData.activities;
  const load = trainingLoadSeries(acts, today, days);
  const acwr = acwrSeries(acts, today, days);
  const mono = weeklyMonotony(acts, today, MONOTONY_WEEKS);
  const nowAcwr = acwr[acwr.length - 1]?.ratio ?? null;
  const zone = nowAcwr !== null ? acwrZone(nowAcwr) : null;
  const thisWeek = mono[mono.length - 1];
  const lastFull = mono[mono.length - 2];
  const lastLoad = load[load.length - 1];

  return (
    <div className="analytics">
      <div className="health-tiles">
        <div className="metric-card">
          <span className="metric-label">Fitness (CTL)</span>
          <span className="metric-value">{lastLoad ? Math.round(lastLoad.ctl) : "—"}</span>
          <span className="metric-sub">42-day load</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Fatigue (ATL)</span>
          <span className="metric-value">{lastLoad ? Math.round(lastLoad.atl) : "—"}</span>
          <span className="metric-sub">7-day load</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Form (TSB)</span>
          <span className="metric-value">{lastLoad ? `${lastLoad.tsb > 0 ? "+" : ""}${Math.round(lastLoad.tsb)}` : "—"}</span>
          <span className="metric-sub">fitness − fatigue</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Acute : chronic</span>
          <span className="metric-value">{nowAcwr !== null ? nowAcwr.toFixed(2) : "—"}</span>
          <span className="metric-sub">{zone ? <span className={`metric-badge ${ACWR_TEXT[zone].cls}`}>{ACWR_TEXT[zone].label}</span> : "no recent load"}</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Monotony</span>
          <span className="metric-value">{lastFull?.monotony != null ? lastFull.monotony.toFixed(1) : "—"}</span>
          <span className="metric-sub">
            last full week{lastFull?.monotony != null && lastFull.monotony > MONOTONY_HIGH
              ? <> · <span className="metric-badge badge--warn">High</span></> : null}
          </span>
        </div>
      </div>

      {zone && (zone === "caution" || zone === "high") && (
        <p className={`an-alert an-alert--${zone === "high" ? "danger" : "warn"}`} role="status">
          <b>ACWR {nowAcwr!.toFixed(2)}.</b> {ACWR_TEXT[zone].advice}
        </p>
      )}

      <div className="mileage-controls">
        <div className="view-toggle">
          {RANGES.map((r) => (
            <button key={r.days} className={days === r.days ? "active" : ""} onClick={() => setDays(r.days)}>{r.label}</button>
          ))}
        </div>
      </div>

      <section className="an-section">
        <h3>Fitness, fatigue and form</h3>
        <div className="yearly-chart-wrap">
          {load.length > 1 ? <LoadChart series={load} />
            : <p className="health-empty">No training-load data yet — run a Strava sync.</p>}
        </div>
      </section>

      <section className="an-section">
        <h3>Acute : chronic workload ratio</h3>
        <p className="chart-caption">
          Average daily relative effort of the last 7 days ÷ last 28 days. The shaded band ({ACWR_LOW}–{ACWR_CAUTION}) is the
          usual safe range; above {ACWR_CAUTION} the load is ramping faster than your body is used to.
        </p>
        <div className="yearly-chart-wrap">
          <LineChart
            labels={acwr.map((p) => p.date)}
            series={[{ label: "ACWR", values: acwr.map((p) => p.ratio), className: "cum-line--current" }]}
            bands={[{ from: ACWR_LOW, to: ACWR_CAUTION, className: "an-band--ok" }]}
            refLines={[{ y: ACWR_CAUTION, label: `${ACWR_CAUTION} caution` }, { y: ACWR_HIGH, label: `${ACWR_HIGH} high` }]}
            yMin={0}
            yFormat={(v) => v.toFixed(1)}
            tick={(i) => acwr[i].date.endsWith("-01") ? shortDay(acwr[i].date).split(" ")[1] : null}
            titles={(i) => {
              const p = acwr[i];
              return `${shortDay(p.date)} — ACWR ${p.ratio !== null ? p.ratio.toFixed(2) : "—"} (7 d ${Math.round(p.acute)}/day, 28 d ${Math.round(p.chronic)}/day)`;
            }}
          />
        </div>
      </section>

      <section className="an-section">
        <h3>Weekly monotony</h3>
        <p className="chart-caption">
          Mean daily load ÷ its standard deviation (Foster). Above {MONOTONY_HIGH} the days are too alike — easy days not
          easy enough or no rest days. {thisWeek?.partial ? "The last bar is this week so far." : ""}
        </p>
        <div className="yearly-chart-wrap">
          <BarChart
            labels={mono.map((w) => w.week)}
            values={mono.map((w) => w.monotony)}
            barClass={(i) => (mono[i].monotony ?? 0) > MONOTONY_HIGH ? "an-bar--warn" : mono[i].partial ? "chart-bar--partial" : "chart-bar"}
            refLines={[{ y: MONOTONY_HIGH, label: `${MONOTONY_HIGH} high` }]}
            yFormat={(v) => v.toFixed(1)}
            tick={(i) => i % 2 === (mono.length - 1) % 2 ? shortDay(mono[i].week) : null}
            titles={(i) => {
              const w = mono[i];
              return `Week of ${shortDay(w.week)}${w.partial ? " (so far)" : ""} — monotony ${w.monotony !== null ? w.monotony.toFixed(2) : "—"}, load ${Math.round(w.load)}, strain ${w.strain !== null ? Math.round(w.strain) : "—"}`;
            }}
          />
        </div>
      </section>
      <p className="hr-zones-note">All load numbers use Strava’s relative effort (heart-rate based).</p>
    </div>
  );
}
