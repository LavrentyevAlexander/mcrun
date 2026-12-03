import { GoogleLogin } from "@react-oauth/google";
import type { Competition, DailyHealth, GarminMetrics, StatsResponse } from "../../types";
import React, { useMemo, useState } from "react";
import {
  baselineBand, googleBtnTheme, heavyDays, localDateStr, raceDates, sleepSummary, trainingLoadSeries,
  type HeavyKind, type LoadPoint, type SleepSummary,
} from "../../utils";
import { RecoveryChart, SleepDurationChart, SleepScheduleChart, SleepStageLegend } from "../HealthCharts";
import Skeleton from "../Skeleton";

function trainingStatusStyle(status: string | null): React.CSSProperties {
  const s = (status ?? "").toLowerCase();
  if (s === "productive")   return { background: "var(--stat-good-bg)", color: "var(--stat-good-fg)" };
  if (s === "peaking")      return { background: "var(--stat-info-bg)", color: "var(--stat-info-fg)" };
  if (s === "maintaining")  return { background: "var(--stat-neutral-bg)", color: "var(--stat-neutral-fg)" };
  if (s === "recovery")     return { background: "var(--stat-cool-bg)", color: "var(--stat-cool-fg)" };
  if (s === "unproductive") return { background: "var(--stat-warn-bg)", color: "var(--stat-warn-fg)" };
  if (s === "strained")     return { background: "var(--stat-warn-bg)", color: "var(--stat-warn-fg)" };
  if (s === "overreaching") return { background: "var(--stat-danger-bg)", color: "var(--stat-danger-fg)" };
  return { background: "var(--stat-neutral-bg)", color: "var(--stat-neutral-fg)" };
}

function hrvStatusStyle(status: string | null): React.CSSProperties {
  const s = (status ?? "").toLowerCase();
  if (s === "balanced")    return { background: "var(--stat-good-bg)", color: "var(--stat-good-fg)" };
  if (s === "unbalanced")  return { background: "var(--stat-warn-bg)", color: "var(--stat-warn-fg)" };
  return { background: "var(--stat-neutral-bg)", color: "var(--stat-neutral-fg)" };
}

function acwrFeedbackStyle(v: string | null): React.CSSProperties {
  const s = (v ?? "").toLowerCase();
  if (s === "very good") return { background: "var(--stat-good-bg)", color: "var(--stat-good-fg)" };
  if (s === "good")      return { background: "var(--stat-good-bg)", color: "var(--stat-good-fg)" };
  if (s === "moderate" || s === "fair") return { background: "var(--stat-info-bg)", color: "var(--stat-info-fg)" };
  if (s === "poor")      return { background: "var(--stat-warn-bg)", color: "var(--stat-warn-fg)" };
  if (s === "very poor") return { background: "var(--stat-danger-bg)", color: "var(--stat-danger-fg)" };
  return { background: "var(--stat-neutral-bg)", color: "var(--stat-neutral-fg)" };
}

function readinessLabel(v: number): string {
  if (v <= 25)  return "low";
  if (v <= 50)  return "fair";
  if (v <= 75)  return "good";
  return "high";
}

function readinessStyle(v: number): React.CSSProperties {
  if (v <= 25)  return { background: "var(--stat-danger-bg)", color: "var(--stat-danger-fg)" };
  if (v <= 50)  return { background: "var(--stat-warn-bg)", color: "var(--stat-warn-fg)" };
  if (v <= 75)  return { background: "var(--stat-info-bg)", color: "var(--stat-info-fg)" };
  return { background: "var(--stat-good-bg)", color: "var(--stat-good-fg)" };
}

function feedbackStyle(v: string | null): React.CSSProperties {
  const s = (v ?? "").toLowerCase();
  if (s === "very good") return { background: "var(--stat-good-bg)", color: "var(--stat-good-fg)" };
  if (s === "good")      return { background: "var(--stat-good-bg)", color: "var(--stat-good-fg)" };
  if (s === "moderate")  return { background: "var(--stat-info-bg)", color: "var(--stat-info-fg)" };
  if (s === "fair")      return { background: "var(--stat-warn-bg)", color: "var(--stat-warn-fg)" };
  if (s === "poor")      return { background: "var(--stat-warn-bg)", color: "var(--stat-warn-fg)" };
  if (s === "very poor") return { background: "var(--stat-danger-bg)", color: "var(--stat-danger-fg)" };
  return { background: "var(--stat-neutral-bg)", color: "var(--stat-neutral-fg)" };
}

function stressStyle(avg: number): React.CSSProperties {
  if (avg <= 25) return { background: "var(--stat-good-bg)", color: "var(--stat-good-fg)" };
  if (avg <= 50) return { background: "var(--stat-info-bg)", color: "var(--stat-info-fg)" };
  if (avg <= 75) return { background: "var(--stat-warn-bg)", color: "var(--stat-warn-fg)" };
  return { background: "var(--stat-danger-bg)", color: "var(--stat-danger-fg)" };
}

function stressLabel(avg: number): string {
  if (avg <= 25) return "Low";
  if (avg <= 50) return "Moderate";
  if (avg <= 75) return "High";
  return "Very High";
}

function enduranceStyle(label: string | null): React.CSSProperties {
  const s = (label ?? "").toLowerCase();
  if (s === "elite" || s === "superior") return { background: "var(--stat-good-bg)", color: "var(--stat-good-fg)" };
  if (s === "expert" || s === "well trained") return { background: "var(--stat-info-bg)", color: "var(--stat-info-fg)" };
  if (s === "trained") return { background: "var(--stat-neutral-bg)", color: "var(--stat-neutral-fg)" };
  return { background: "var(--stat-warn-bg)", color: "var(--stat-warn-fg)" };
}

const RANGES = [30, 90, 365] as const;
// Nights before the visible range that feed the HRV norm (28-night window).
const BASELINE_NIGHTS = 28;
/** Nights requested from the API: the longest range plus the norm's look-back. */
export const HEALTH_HISTORY_DAYS = RANGES[RANGES.length - 1] + BASELINE_NIGHTS;

const fmtSleep = (sec: number | null) =>
  sec === null ? "—" : `${Math.floor(sec / 3600)}h ${String(Math.round((sec % 3600) / 60)).padStart(2, "0")}m`;

const shiftDate = (iso: string, days: number) => {
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() + days);
  return localDateStr(d);
};

function SummaryCard({ title, s }: { title: string; s: SleepSummary }) {
  return (
    <div className="metric-card">
      <span className="metric-label">{title}</span>
      <span className="metric-value">{fmtSleep(s.avgSleepSec)}</span>
      <span className="metric-sub">avg sleep · {s.nights} nights</span>
      <span className="metric-sub">HRV <b>{s.avgHrv !== null ? Math.round(s.avgHrv) : "—"}</b> ms avg</span>
      <span className="metric-sub">
        <b>{s.shortNights}</b> {s.shortNights === 1 ? "night" : "nights"} under 7h
      </span>
    </div>
  );
}

function SleepHistory({ daily, loading, error, allTimeData, competitions }: {
  daily: DailyHealth[] | null;
  loading: boolean;
  error: string;
  allTimeData: StatsResponse | null;
  competitions: Competition[] | null;
}) {
  const [range, setRange] = useState<(typeof RANGES)[number]>(30);
  const today = useMemo(() => new Date(), []);

  // Every calendar night in the window (gaps become empty nights so the x-axis is true time).
  const allNights = useMemo(() => {
    if (!daily?.length) return [];
    const byDate = new Map(daily.map((d) => [d.date, d]));
    const out: DailyHealth[] = [];
    for (let i = HEALTH_HISTORY_DAYS - 1; i >= 0; i--) {
      const date = localDateStr(new Date(today.getFullYear(), today.getMonth(), today.getDate() - i));
      out.push(byDate.get(date) ?? {
        date, sleep_score: null, sleep_sec: null, deep_sec: null, light_sec: null, rem_sec: null,
        awake_sec: null, sleep_start: null, sleep_end: null, hrv_avg: null, hrv_status: null,
        resting_hr: null, avg_sleep_stress: null, respiration_avg: null, body_battery_charged: null,
        training_readiness: null,
      });
    }
    return out;
  }, [daily, today]);

  const band = useMemo(() => baselineBand(allNights.map((d) => d.hrv_avg), BASELINE_NIGHTS), [allNights]);

  // A night is labelled by its wake-up date, so it follows the previous day's training:
  // hard days and end-of-day form are shifted one night forward.
  const heavy = useMemo(() => {
    const m = new Map<string, HeavyKind>();
    heavyDays(allTimeData?.activities ?? [], raceDates(allTimeData?.race_days, competitions))
      .forEach((kind, date) => m.set(shiftDate(date, 1), kind));
    return m;
  }, [allTimeData, competitions]);
  const load = useMemo(() => {
    const m = new Map<string, LoadPoint>();
    if (allTimeData) {
      for (const p of trainingLoadSeries(allTimeData.activities, today, HEALTH_HISTORY_DAYS + 1)) {
        m.set(shiftDate(p.date, 1), p);
      }
    }
    return m;
  }, [allTimeData, today]);

  if (loading && !daily) return <Skeleton variant="lines" rows={6} />;
  if (error) return <p className="error">{error}</p>;
  if (!daily) return null;
  if (!daily.length) {
    return <p className="health-empty">No sleep history yet — it fills in over the next Garmin syncs (about 10 nights per sync).</p>;
  }

  const nights = allNights.slice(-range);
  const nightBand = band.slice(-range);
  const week = sleepSummary(daily, today, 7);
  const month = sleepSummary(daily, today, 30);
  const prevMonth = sleepSummary(daily, new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30), 30);

  return (
    <>
      <div className="health-summary">
        <SummaryCard title="Last 7 nights" s={week} />
        <SummaryCard title="Last 30 nights" s={month} />
        {prevMonth.nights > 0 && <SummaryCard title="30 nights before" s={prevMonth} />}
      </div>

      <div className="health-history-head">
        <h3>Sleep &amp; recovery</h3>
        <div className="view-toggle">
          {RANGES.map((r) => (
            <button key={r} className={range === r ? "active" : ""} onClick={() => setRange(r)}>
              {r === 365 ? "Year" : `${r} nights`}
            </button>
          ))}
        </div>
      </div>

      <div className="yearly-chart-wrap">
        <h4>Sleep duration</h4>
        <SleepDurationChart nights={nights} />
        <SleepStageLegend />
      </div>

      <div className="yearly-chart-wrap">
        <h4>Sleep score &amp; schedule</h4>
        <SleepScheduleChart nights={nights} />
      </div>

      <div className="yearly-chart-wrap">
        <h4>Recovery vs. training</h4>
        <RecoveryChart nights={nights} baseline={nightBand} load={load} heavy={heavy} />
      </div>
    </>
  );
}

interface HealthTabProps {
  garminMetrics: GarminMetrics | null;
  dailyHealth: DailyHealth[] | null;
  healthLoading: boolean;
  healthError: string;
  allTimeData: StatsResponse | null;
  competitions: Competition[] | null;
  googleCredential: string | null;
  onGoogleSuccess: (resp: { credential?: string }) => void;
}

export default function HealthTab({
  garminMetrics, dailyHealth, healthLoading, healthError, allTimeData, competitions,
  googleCredential, onGoogleSuccess,
}: HealthTabProps) {
  if (!googleCredential) {
    return (
      <div style={{ textAlign: "center", padding: "2rem" }}>
        <p style={{ marginBottom: "1rem" }}>Sign in to view health metrics</p>
        <GoogleLogin
          key={googleBtnTheme()}
          theme={googleBtnTheme()}
          onSuccess={onGoogleSuccess}
          onError={() => {/* error handled by parent */}}
        />
      </div>
    );
  }

  return (
    <>
    <div className="health-tiles">
      {!garminMetrics && <p className="health-empty">No data yet — sync Garmin to populate.</p>}
      {garminMetrics && (<>
        <div className="metric-card">
          <span className="metric-label">VO₂ Max</span>
          <span className="metric-value">{garminMetrics.vo2_max ?? "—"}</span>
          {garminMetrics.vo2_max_label && (
            <span className="metric-badge" style={feedbackStyle(garminMetrics.vo2_max_label === "Good" || garminMetrics.vo2_max_label === "Excellent" || garminMetrics.vo2_max_label === "Superior" ? "good" : garminMetrics.vo2_max_label === "Average" || garminMetrics.vo2_max_label === "Above Average" ? "moderate" : "poor")}>
              {garminMetrics.vo2_max_label}
            </span>
          )}
        </div>
        {garminMetrics.fitness_age !== null && (
          <div className="metric-card">
            <span className="metric-label">Fitness age</span>
            <span className="metric-value">{garminMetrics.fitness_age}</span>
          </div>
        )}
        {garminMetrics.training_status && (
          <div className="metric-card">
            <span className="metric-label">Training status</span>
            <span className="metric-badge" style={trainingStatusStyle(garminMetrics.training_status)}>
              {garminMetrics.training_status}
            </span>
          </div>
        )}
        {garminMetrics.training_load !== null && (
          <div className="metric-card">
            <span className="metric-label">Chronic load</span>
            <span className="metric-value">{Math.round(garminMetrics.training_load)}</span>
          </div>
        )}
        {garminMetrics.acute_load !== null && (
          <div className="metric-card">
            <span className="metric-label">Acute load</span>
            <span className="metric-value">{Math.round(garminMetrics.acute_load)}</span>
            {garminMetrics.acwr_feedback && (
              <span className="metric-badge" style={acwrFeedbackStyle(garminMetrics.acwr_feedback)}>
                {garminMetrics.acwr_feedback}
              </span>
            )}
          </div>
        )}
        {garminMetrics.hrv_last_night !== null && (
          <div className="metric-card">
            <span className="metric-label">HRV last night</span>
            <span className="metric-value">{garminMetrics.hrv_last_night}</span>
            {garminMetrics.hrv_weekly_avg !== null && (
              <span className="metric-sub">Weekly avg {garminMetrics.hrv_weekly_avg}</span>
            )}
            {garminMetrics.hrv_status && (
              <span className="metric-badge" style={hrvStatusStyle(garminMetrics.hrv_status)}>
                {garminMetrics.hrv_status.toLowerCase()}
              </span>
            )}
          </div>
        )}
        {garminMetrics.training_readiness !== null && (
          <div className="metric-card">
            <span className="metric-label">Training readiness</span>
            <span className="metric-value">{garminMetrics.training_readiness}</span>
            <span className="metric-sub">out of 100</span>
            <span className="metric-badge" style={readinessStyle(garminMetrics.training_readiness)}>
              {garminMetrics.readiness_level
                ? garminMetrics.readiness_level.toLowerCase()
                : readinessLabel(garminMetrics.training_readiness)}
            </span>
            {garminMetrics.readiness_feedback && (
              <span className="metric-sub">{garminMetrics.readiness_feedback}</span>
            )}
          </div>
        )}
        {garminMetrics.sleep_score !== null && (
          <div className="metric-card">
            <span className="metric-label">Sleep score</span>
            <span className="metric-value">{garminMetrics.sleep_score}</span>
            <span className="metric-sub">out of 100</span>
            {garminMetrics.sleep_score_feedback && (
              <span className="metric-badge" style={feedbackStyle(garminMetrics.sleep_score_feedback)}>
                {garminMetrics.sleep_score_feedback}
              </span>
            )}
          </div>
        )}
        {garminMetrics.recovery_time !== null && garminMetrics.recovery_time > 0 && (
          <div className="metric-card">
            <span className="metric-label">Recovery time</span>
            {(() => {
              const totalMin = garminMetrics.recovery_time!;
              const h = Math.floor(totalMin / 60);
              const m = totalMin % 60;
              return (
                <span className="metric-value">
                  {h > 0 ? <>{h}<span style={{ fontSize: "0.6em", opacity: 0.7 }}>h</span>{m > 0 ? <> {m}<span style={{ fontSize: "0.6em", opacity: 0.7 }}>m</span></> : null}</> : <>{m}<span style={{ fontSize: "0.6em", opacity: 0.7 }}>m</span></>}
                </span>
              );
            })()}
            {garminMetrics.recovery_time_feedback && (
              <span className="metric-badge" style={feedbackStyle(garminMetrics.recovery_time_feedback)}>
                {garminMetrics.recovery_time_feedback}
              </span>
            )}
          </div>
        )}
        {garminMetrics.resting_hr !== null && (
          <div className="metric-card">
            <span className="metric-label">Resting HR</span>
            <span className="metric-value">{garminMetrics.resting_hr} <span style={{ fontSize: "0.6em", opacity: 0.7 }}>bpm</span></span>
            {garminMetrics.resting_hr_7day && (() => {
              const trend: { date: string; value: number | null }[] = (() => {
                try { return JSON.parse(garminMetrics.resting_hr_7day!); } catch { return []; }
              })();
              const vals = trend.map(p => p.value).filter((v): v is number => v !== null);
              if (vals.length < 2) return null;
              const min = Math.min(...vals), max = Math.max(...vals);
              const W = 80, H = 28, pad = 2;
              const x = (i: number) => pad + (i / (vals.length - 1)) * (W - pad * 2);
              const y = (v: number) => H - pad - ((v - min) / (max - min || 1)) * (H - pad * 2);
              const points = vals.map((v, i) => `${x(i)},${y(v)}`).join(" ");
              return (
                <svg width={W} height={H} style={{ display: "block", margin: "6px auto 0" }}>
                  <polyline points={points} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" />
                </svg>
              );
            })()}
          </div>
        )}
        {(garminMetrics.race_5k || garminMetrics.race_10k || garminMetrics.race_hm || garminMetrics.race_marathon) && (
          <div className="metric-card metric-card--wide">
            <span className="metric-label">Race predictions</span>
            <div className="predictions-grid">
              {garminMetrics.race_5k && (
                <div className="prediction-block">
                  <span className="prediction-dist">5K</span>
                  <span className="prediction-time">{garminMetrics.race_5k}</span>
                </div>
              )}
              {garminMetrics.race_10k && (
                <div className="prediction-block">
                  <span className="prediction-dist">10K</span>
                  <span className="prediction-time">{garminMetrics.race_10k}</span>
                </div>
              )}
              {garminMetrics.race_hm && (
                <div className="prediction-block">
                  <span className="prediction-dist">HM</span>
                  <span className="prediction-time">{garminMetrics.race_hm}</span>
                </div>
              )}
              {garminMetrics.race_marathon && (
                <div className="prediction-block">
                  <span className="prediction-dist">Marathon</span>
                  <span className="prediction-time">{garminMetrics.race_marathon}</span>
                </div>
              )}
            </div>
          </div>
        )}
        {(garminMetrics.lt_hr || garminMetrics.lt_pace) && (
          <div className="metric-card">
            <span className="metric-label">Lactate Threshold</span>
            {garminMetrics.lt_pace && (
              <span className="metric-value">
                {garminMetrics.lt_pace}
                <span style={{ fontSize: "0.55em", opacity: 0.7 }}> /km</span>
              </span>
            )}
            {garminMetrics.lt_hr && (
              <span className="metric-sub">{garminMetrics.lt_hr} bpm</span>
            )}
          </div>
        )}
        {garminMetrics.endurance_score !== null && (
          <div className="metric-card">
            <span className="metric-label">Endurance Score</span>
            <span className="metric-value">{garminMetrics.endurance_score}</span>
            {garminMetrics.endurance_label && (
              <span className="metric-badge" style={enduranceStyle(garminMetrics.endurance_label)}>
                {garminMetrics.endurance_label}
              </span>
            )}
          </div>
        )}
        {garminMetrics.avg_stress !== null && garminMetrics.avg_stress >= 0 && (
          <div className="metric-card">
            <span className="metric-label">Stress</span>
            <span className="metric-value">{garminMetrics.avg_stress}</span>
            <span className="metric-sub">avg today</span>
            <span className="metric-badge" style={stressStyle(garminMetrics.avg_stress)}>
              {stressLabel(garminMetrics.avg_stress)}
            </span>
          </div>
        )}
        {garminMetrics.heat_acclim_level && (
          <div className="metric-card">
            <span className="metric-label">Heat Acclimation</span>
            <span className="metric-value">{garminMetrics.heat_acclim_level}</span>
          </div>
        )}
        <div className="metric-card metric-card--muted">
          <span className="metric-label">Last synced</span>
          <span className="metric-sub">{garminMetrics.synced_at ? new Date(garminMetrics.synced_at).toLocaleString() : "—"}</span>
        </div>
      </>)}
    </div>
    <section className="health-history">
      <SleepHistory daily={dailyHealth} loading={healthLoading} error={healthError}
        allTimeData={allTimeData} competitions={competitions} />
    </section>
    </>
  );
}
