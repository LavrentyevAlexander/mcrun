import type { StatsResponse } from "../../types";
import { formatDuration, localDateStr, weeklyZoneSeconds, zoneSeconds, zonesWithBounds } from "../../utils";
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

interface RunsTabProps {
  runsData: StatsResponse | null;
  runsLoading: boolean;
  runsError: string;
  afterDate: string;
  allTime: boolean;
  googleCredential: string | null;
  onAfterDateChange: (d: string) => void;
  onAllTimeChange: (v: boolean) => void;
  onLoad: () => void;
}

export default function RunsTab({
  runsData,
  runsLoading,
  runsError,
  afterDate,
  allTime,
  googleCredential,
  onAfterDateChange,
  onAllTimeChange,
  onLoad,
}: RunsTabProps) {
  const totalKm = runsData ? runsData.activities.reduce((sum, a) => sum + a.km, 0) : 0;
  const totalSec = runsData ? runsData.activities.reduce((sum, a) => sum + a.elapsed_sec, 0) : 0;
  const sortedActivities = runsData ? [...runsData.activities].sort((a, b) => b.date.localeCompare(a.date)) : [];

  const effortAvgMap = new Map<number, number | null>();
  if (runsData) {
    const withEffort = runsData.activities
      .filter((a) => a.relative_effort !== null)
      .map((a) => ({ date: a.date, effort: a.relative_effort as number, strava_id: a.strava_id }))
      .sort((a, b) => a.date.localeCompare(b.date));

    const globalAvg = withEffort.length
      ? withEffort.reduce((s, x) => s + x.effort, 0) / withEffort.length
      : null;

    for (const act of withEffort) {
      const d = new Date(act.date);
      const cutoff = new Date(d);
      cutoff.setDate(cutoff.getDate() - 28);
      const window = withEffort.filter(
        (x) => x.strava_id !== act.strava_id && x.date > localDateStr(cutoff) && x.date < act.date
      );
      const avg = window.length >= 2
        ? window.reduce((s, x) => s + x.effort, 0) / window.length
        : globalAvg;
      effortAvgMap.set(act.strava_id, avg);
    }
  }

  // Zone bounds come from Garmin (custom zones or lactate threshold) via the API.
  const zones = zonesWithBounds(HR_ZONES, runsData?.hr_zones?.bounds);
  const zoneSourceText = !runsData?.hr_zones ? null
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
  if (runsData) {
    for (const a of runsData.activities) {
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
  const weeklyZones = runsData ? weeklyZoneSeconds(runsData.activities, zones).slice(-WEEKS_SHOWN) : [];

  function handleExport() {
    const date = allTime ? "1970-01-01" : afterDate;
    const url = `/api/stats?after_date=${date}&format=csv`;
    const a = document.createElement("a");
    a.href = url;
    fetch(url, { headers: { Authorization: `Bearer ${googleCredential ?? ""}` } })
      .then((res) => res.blob())
      .then((blob) => {
        const objectUrl = URL.createObjectURL(blob);
        a.href = objectUrl;
        a.download = "activities.csv";
        a.click();
        URL.revokeObjectURL(objectUrl);
      });
  }

  return (
    <>
      <div className="controls">
        <label>
          Start date:
          <input
            type="date"
            value={afterDate}
            onChange={(e) => onAfterDateChange(e.target.value)}
            disabled={allTime}
          />
        </label>
        <label className="all-time-label">
          <input
            type="checkbox"
            checked={allTime}
            onChange={(e) => onAllTimeChange(e.target.checked)}
          />
          All time
        </label>
        <button onClick={onLoad} disabled={runsLoading}>
          {runsLoading ? "Loading…" : "Load"}
        </button>
        {googleCredential && runsData && (
          <button onClick={handleExport} title="Download CSV">
            Export CSV
          </button>
        )}
      </div>
      {runsError && <p className="error">{runsError}</p>}
      {runsLoading && <Skeleton variant="table" rows={8} />}
      {runsData && (
        <>
          <p className="runs-summary">
            {totalKm.toFixed(2)} km &mdash; {formatDuration(totalSec)}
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
              {useTime && runsWithHist < runsData.activities.length && (
                <p className="hr-zones-note">
                  {runsData.activities.length - runsWithHist} runs not analysed yet — HR streams are backfilled a few per hourly sync.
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

          <div className="table-wrap">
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
                {sortedActivities.map((a, i) => (
                  <tr key={i}>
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
        </>
      )}
    </>
  );
}
