import type { RecordProgression } from "../types";
import { formatDuration } from "../utils";

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Consecutive months from `first` (YYYY-MM) through the current month. */
function monthRange(first: string, today: Date): string[] {
  const out: string[] = [];
  let y = Number(first.slice(0, 4)), m = Number(first.slice(5, 7));
  const endY = today.getFullYear(), endM = today.getMonth() + 1;
  while (y < endY || (y === endY && m <= endM)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}

function Panel({ p, today }: { p: RecordProgression; today: Date }) {
  const W = 300, H = 170;
  const PAD = { top: 14, right: 12, bottom: 24, left: 46 };
  const plotW = W - PAD.left - PAD.right, plotH = H - PAD.top - PAD.bottom;
  const months = monthRange(p.months[0].month, today);
  const byMonth = new Map(p.months.map((m) => [m.month, m]));
  const n = months.length;
  const x = (i: number) => PAD.left + (n === 1 ? plotW / 2 : (i / (n - 1)) * plotW);

  const secs = [...p.months.map((m) => m.sec), ...(p.record_sec ? [p.record_sec] : [])];
  const span = Math.max(...secs) - Math.min(...secs) || 10;
  const lo = Math.min(...secs) - span * 0.12, hi = Math.max(...secs) + span * 0.12;
  // Faster is higher: the y-axis runs from slow (bottom) to fast (top).
  const y = (sec: number) => PAD.top + ((sec - lo) / (hi - lo)) * plotH;

  // Line through consecutive months only; a month without data breaks it.
  const segs: string[][] = [];
  months.forEach((m, i) => {
    const v = byMonth.get(m);
    if (!v) { segs.push([]); return; }
    if (!segs.length) segs.push([]);
    segs[segs.length - 1].push(`${x(i).toFixed(1)},${y(v.sec).toFixed(1)}`);
  });
  const best = p.months.reduce((a, b) => (b.sec < a.sec ? b : a));
  // First month and each January, skipping a label that would collide with the previous one.
  const yearTicks: { m: string; i: number }[] = [];
  months.forEach((m, i) => {
    if (i !== 0 && !m.endsWith("-01")) return;
    const prev = yearTicks[yearTicks.length - 1];
    if (prev && x(i) - x(prev.i) < 56) yearTicks.pop();
    yearTicks.push({ m, i });
  });

  return (
    <div className="record-panel">
      <div className="record-panel-title">
        {p.label} <span>best {formatDuration(Math.round(best.sec))}{p.record_sec ? ` · PR ${formatDuration(p.record_sec)}` : ""}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="yearly-chart" role="img" aria-label={`${p.label}: fastest segment per month`}>
        {[hi - (hi - lo) * 0.12, (lo + hi) / 2, lo + (hi - lo) * 0.12].map((v) => (
          <g key={v}>
            <line x1={PAD.left} y1={y(v)} x2={PAD.left + plotW} y2={y(v)} className="chart-grid" strokeDasharray="4 3" />
            <text x={PAD.left - 6} y={y(v)} textAnchor="end" dominantBaseline="middle" fontSize="10" className="chart-label">
              {formatDuration(Math.round(v))}
            </text>
          </g>
        ))}
        {p.record_sec && (
          <>
            <line x1={PAD.left} y1={y(p.record_sec)} x2={PAD.left + plotW} y2={y(p.record_sec)} className="record-pr-line" strokeDasharray="6 4" strokeWidth="1.5" />
            <text x={PAD.left + plotW} y={y(p.record_sec) - 4} textAnchor="end" fontSize="10" fontWeight="600" className="chart-value">PR</text>
          </>
        )}
        {segs.filter((s) => s.length > 1).map((s, k) => (
          <polyline key={k} points={s.join(" ")} fill="none" className="cum-line--current" strokeWidth="2" strokeLinejoin="round" />
        ))}
        {months.map((m, i) => {
          const v = byMonth.get(m);
          if (!v) return null;
          const [yy, mm] = m.split("-");
          return (
            <circle key={m} cx={x(i)} cy={y(v.sec)} r="4" className="cum-dot--current">
              <title>{`${MONTH_SHORT[Number(mm) - 1]} ${yy}: ${formatDuration(Math.round(v.sec))} — ${v.name} (${v.date.split("-").reverse().join(".")})`}</title>
            </circle>
          );
        })}
        <line x1={PAD.left} y1={PAD.top + plotH} x2={PAD.left + plotW} y2={PAD.top + plotH} className="chart-axis" />
        {yearTicks.map(({ m, i }) => (
          <text key={m} x={x(i)} y={PAD.top + plotH + 16} textAnchor={i === 0 ? "start" : "middle"} fontSize="10" className="chart-label">
            {MONTH_SHORT[Number(m.slice(5, 7)) - 1]} {m.slice(2, 4)}
          </text>
        ))}
      </svg>
    </div>
  );
}

/** Small multiples: fastest 1 km / 5 km / 10 km / HM segment per month, with the current record. */
export default function RecordProgressionChart({ progression }: { progression: RecordProgression[] }) {
  const today = new Date();
  const withData = progression.filter((p) => p.months.length > 0);
  return (
    <section className="record-progression">
      <h3>Best segment per month</h3>
      {withData.length === 0 ? (
        <p className="records-note">
          Fills in as runs are analysed — about 15 runs per sync, newest first.
        </p>
      ) : (
        <>
          <div className="record-panels">
            {withData.map((p) => <Panel key={p.distance_m} p={p} today={today} />)}
          </div>
          <p className="records-note">
            Fastest stretch of the distance inside any run (from GPS, so slightly different from Garmin's records).
            Higher = faster; dashed line = current record.
          </p>
        </>
      )}
    </section>
  );
}
