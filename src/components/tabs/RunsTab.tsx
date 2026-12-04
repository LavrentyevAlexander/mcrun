import { useMemo, useRef, useState } from "react";
import type { StatsResponse } from "../../types";
import { formatDuration, localDateStr, paginate, periodStart, weeklyZoneSeconds, zoneSeconds, resolvedHrZones } from "../../utils";
import type { RunsPeriod } from "../../utils";
import { HR_ZONES } from "../../constants";
import Skeleton from "../Skeleton";

function effortColor(effort: number | null, avg: number | null): string | undefined {
  if (effort === null || avg === null) return undefined;
  const pct = (effort - avg) / avg * 100;
  if (pct <= -30) return "var(--scale-1)";
  if (pct <= -15) return "var(--scale-2)";
  if (pct < 15) return undefined;
  if (pct < 35) return "var(--scale-4)";
  if (pct < 55) return "var(--scale-5)";
  return "var(--scale-6)";
}

// 80/20 split: Z1–Z2 count as easy, Z3+ as moderate/hard.
const EASY_ZONES = 2;
const WEEKS_SHOWN = 12;

function fmtHours(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

const PAGE_SIZE = 25;

const PERIODS: { id: RunsPeriod; label: string; title: string }[] = [
  { id: "4w",   label: "4 weeks",  title: "Last 4 weeks" },
  { id: "3m",   label: "3 months", title: "Last 3 months" },
  { id: "year", label: "Year",     title: "This year" },
  { id: "all",  label: "All",      title: "All time" },
];

/** Recent average relative effort for each run: the mean of the other runs in
 *  the previous 28 days (≥ 2 of them), else the mean of the whole history. */
function effortBaselines(activities: StatsResponse["activities"]): Map<number, number | null> {
  const map = new Map<number, number | null>();
  const withEffort = activities
    .filter((a) => a.relative_effort !== null)
    .map((a) => ({ date: a.date, effort: a.relative_effort as number, strava_id: a.strava_id }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const globalAvg = withEffort.length
    ? withEffort.reduce((s, x) => s + x.effort, 0) / withEffort.length
    : null;
  for (const act of withEffort) {
    const cutoff = new Date(act.date);
    cutoff.setDate(cutoff.getDate() - 28);
    const cut = localDateStr(cutoff);
    const window = withEffort.filter(
      (x) => x.strava_id !== act.strava_id && x.date > cut && x.date < act.date
    );
    map.set(act.strava_id, window.length >= 2
      ? window.reduce((s, x) => s + x.effort, 0) / window.length
      : globalAvg);
  }
  return map;
}

interface RunsTabProps {
  runsData: StatsResponse | null;
  runsLoading: boolean;
  runsError: string;
}

export default function RunsTab({ runsData, runsLoading, runsError }: RunsTabProps) {
  const [period, setPeriod] = useState<RunsPeriod>("3m");
  const [page, setPage] = useState(0);
  const tableRef = useRef<HTMLDivElement>(null);
  const goPage = (p: number) => {
    setPage(p);
    tableRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  };

  const all = runsData?.activities ?? [];
  const sortedActivities = useMemo(() => [...all].sort((a, b) => b.date.localeCompare(a.date)), [all]);
  const effortAvgMap = useMemo(() => effortBaselines(all), [all]);

  // Summaries (totals, HR zones) cover the chosen period; the table is the whole history.
  const from = periodStart(period, new Date());
  const inPeriod = from ? all.filter((a) => a.date >= from) : all;
  const periodTitle = PERIODS.find((p) => p.id === period)!.title;
  const totalKm = inPeriod.reduce((sum, a) => sum + a.km, 0);
  const totalSec = inPeriod.reduce((sum, a) => sum + a.elapsed_sec, 0);
  const pageData = paginate(sortedActivities, page, PAGE_SIZE);

  // Zone bounds via the API: your own zones (Efficiency tab) → Garmin's → lactate threshold → defaults.
  const zones = resolvedHrZones(HR_ZONES, runsData?.hr_zones);
  const zoneSourceText = !runsData?.hr_zones ? null
    : runsData.hr_zones.source === "custom" ? `Your zones${runsData.hr_zones.origin ? ` from ${runsData.hr_zones.origin}` : ""} (edit on Efficiency)`
    : runsData.hr_zones.source === "garmin" ? "Zones from Garmin"
    : runsData.hr_zones.source === "lthr" ? `Zones from lactate threshold ${runsData.hr_zones.lthr} bpm`
    : "Default zones (no Garmin zones or threshold yet)";
  const zoneRange = (i: number) => {
    const lo = i === 0 ? null : zones[i - 1].max;
    const hi = zones[i].max;
    return lo === null ? `<${hi}` : hi === Infinity ? `≥${lo}` : `${lo}–${hi - 1}`;
  };

  // HR zones: time in zone from per-second HR (stream histograms). Runs whose
  // streams haven't been analysed yet fall back to counting by average HR.
  const zoneSec = zones.map(() => 0);
  const zoneCounts = zones.map(() => 0);
  let runsWithHist = 0, runsWithAvgHr = 0;
  {
    for (const a of inPeriod) {
      if (a.hr_hist) {
        runsWithHist++;
        zoneSeconds(a.hr_hist, zones).forEach((v, i) => { zoneSec[i] += v; });
      }
      if (a.avg_hr != null) {
        runsWithAvgHr++;
        const z = zones.findIndex((zone) => a.avg_hr! < zone.max);
        zoneCounts[z === -1 ? zones.length - 1 : z]++;
      }
    }
  }
  const useTime = runsWithHist > 0;
  const zoneValues = useTime ? zoneSec : zoneCounts;
  const zoneTotal = zoneValues.reduce((a, b) => a + b, 0) || 1;
  const easyPct = Math.round((zoneSec.slice(0, EASY_ZONES).reduce((a, b) => a + b, 0) / (zoneSec.reduce((a, b) => a + b, 0) || 1)) * 100);
  const weeklyZones = weeklyZoneSeconds(all, zones).slice(-WEEKS_SHOWN);



  return (
    <>
      <div className="controls runs-controls">
        <div className="period-chips" role="group" aria-label="Summary period">
          {PERIODS.map((p) => (
            <button key={p.id} type="button"
              className={`period-chip${period === p.id ? " active" : ""}`}
              aria-pressed={period === p.id}
              onClick={() => setPeriod(p.id)}>
              {p.label}
            </button>
          ))}
        </div>
        {runsData && (
          <a className="button-link button-link--quiet" href="/api/stats?after_date=1970-01-01&format=csv"
            download="activities.csv" title="Download every run as CSV">
            Export CSV
          </a>
        )}
      </div>
      {runsError && <p className="error">{runsError}</p>}
      {runsLoading && <Skeleton variant="table" rows={8} />}
      {runsData && (
        <>
          <p className="runs-summary">
            <span className="runs-summary-period">{periodTitle}:</span>{" "}
            {inPeriod.length} runs · {totalKm.toFixed(1)} km · {formatDuration(totalSec)}
          </p>

          {(useTime || runsWithAvgHr > 0) && (
            <div className="hr-zones">
              <div className="hr-zones-title">
                {useTime
                  ? <>Time in HR zones · {fmtHours(zoneSec.reduce((a, b) => a + b, 0))} ({runsWithHist} runs)</>
                  : <>HR zone by average HR ({runsWithAvgHr} runs)</>}
              </div>
              {zoneSourceText && <p className="hr-zones-note hr-zones-source">{zoneSourceText}</p>}
              {zones.map((z, i) => (
                <div key={z.label} className="hr-zone-row">
                  <span className="hr-zone-label">
                    {z.label} <span className="hr-zone-range">{zoneRange(i)}</span>
                  </span>
                  <div className="hr-zone-bar-wrap">
                    <div
                      className="hr-zone-bar"
                      style={{
                        width: `${Math.round((zoneValues[i] / zoneTotal) * 100)}%`,
                        background: z.color,
                      }}
                    />
                  </div>
                  <span className="hr-zone-count">
                    {useTime ? `${Math.round((zoneValues[i] / zoneTotal) * 100)}%` : zoneValues[i]}
                  </span>
                </div>
              ))}

              {useTime && (
                <p className="hr-zones-split">
                  Easy (Z1–Z2) <b>{easyPct}%</b> · Moderate/hard (Z3–Z5) <b>{100 - easyPct}%</b>
                  <span className={easyPct >= 75 ? "hr-split-ok" : "hr-split-warn"}>
                    {easyPct >= 75 ? " — close to 80/20" : " — less easy running than 80/20"}
                  </span>
                </p>
              )}
              {useTime && runsWithHist < inPeriod.length && (
                <p className="hr-zones-note">
                  {inPeriod.length - runsWithHist} runs not analysed yet — HR streams are backfilled a few per hourly sync.
                </p>
              )}

              {weeklyZones.length > 1 && (
                <div className="hr-weekly">
                  <div className="hr-zones-title">Weekly zone mix</div>
                  {weeklyZones.map(({ week, sec }) => {
                    const tot = sec.reduce((a, b) => a + b, 0) || 1;
                    const easy = Math.round(((sec[0] + sec[1]) / tot) * 100);
                    return (
                      <div key={week} className="hr-zone-row">
                        <span className="hr-zone-label">{week.slice(8)}.{week.slice(5, 7)}</span>
                        <div className="hr-weekly-bar">
                          {sec.map((v, i) => v > 0 && (
                            <div key={i} style={{ flexGrow: v, background: zones[i].color }}
                              title={`${zones[i].label}: ${fmtHours(v)} (${Math.round((v / tot) * 100)}%)`} />
                          ))}
                        </div>
                        <span className="hr-zone-count" title="Easy share (Z1–Z2)">{easy}%</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="table-wrap" ref={tableRef}>
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Name</th>
                  <th>Dist / km</th>
                  <th>Time</th>
                  <th>Pace / min/km</th>
                  <th title="Grade-adjusted pace">GAP</th>
                  <th>HR / bpm</th>
                  <th>Elev / m</th>
                  <th>Effort</th>
                  <th>Gear</th>
                </tr>
              </thead>
              <tbody>
                {pageData.items.map((a) => (
                  <tr key={a.strava_id}>
                    <td data-label="Date">{a.date.split("-").reverse().join(".")}</td>
                    <td data-label="Name">
                      <a href={`https://www.strava.com/activities/${a.strava_id}`} target="_blank" rel="noopener noreferrer">
                        {a.name}
                      </a>
                    </td>
                    <td data-label="Dist / km">{a.km.toFixed(2)}</td>
                    <td data-label="Time">{formatDuration(a.elapsed_sec)}</td>
                    <td data-label="Pace / min/km">{a.avg_pace ?? "—"}</td>
                    <td data-label="GAP">{a.gap_pace ?? "—"}</td>
                    <td data-label="HR / bpm">{a.avg_hr ?? "—"}</td>
                    <td data-label="Elev / m">{a.elevation ?? "—"}</td>
                    <td
                      data-label="Effort"
                      style={{
                        color: effortColor(a.relative_effort, effortAvgMap.get(a.strava_id) ?? null),
                        fontWeight: effortColor(a.relative_effort, effortAvgMap.get(a.strava_id) ?? null) ? 600 : undefined,
                      }}
                    >
                      {a.relative_effort ?? "—"}
                    </td>
                    <td data-label="Gear">{a.gear}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pageData.pages > 1 && (
            <nav className="pager" aria-label="Runs pages">
              <button type="button" onClick={() => goPage(0)} disabled={pageData.page === 0} aria-label="First page">«</button>
              <button type="button" onClick={() => goPage(pageData.page - 1)} disabled={pageData.page === 0}>Newer</button>
              <span className="pager-info">
                {pageData.page * PAGE_SIZE + 1}–{pageData.page * PAGE_SIZE + pageData.items.length} of {sortedActivities.length}
              </span>
              <button type="button" onClick={() => goPage(pageData.page + 1)} disabled={pageData.page >= pageData.pages - 1}>Older</button>
              <button type="button" onClick={() => goPage(pageData.pages - 1)} disabled={pageData.page >= pageData.pages - 1} aria-label="Last page">»</button>
            </nav>
          )}
        </>
      )}
    </>
  );
}
