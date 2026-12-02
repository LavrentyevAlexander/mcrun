import { localDateStr, weekStart } from "../utils";

const WEEKS = 26;

/** km per week for the last 26 weeks, oldest left; current week is the rightmost bar. */
export default function WeeklyChart({ data }: { data: Record<string, number> }) {
  const thisMonday = new Date(weekStart(new Date()) + "T00:00:00");
  const weeks = Array.from({ length: WEEKS }, (_, i) => {
    const d = new Date(thisMonday);
    d.setDate(d.getDate() - 7 * (WEEKS - 1 - i));
    const key = localDateStr(d);
    return { key, d, km: data[key] ?? 0 };
  });

  const W = 620, H = 300;
  const PAD = { top: 32, right: 24, bottom: 56, left: 60 };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const maxKm = Math.max(...weeks.map((w) => w.km), 1);
  const yMax = Math.ceil(maxKm / 20) * 20 || 20;
  // Average of the full weeks shown (excludes the in-progress current week).
  const avg = weeks.slice(0, -1).reduce((s, w) => s + w.km, 0) / (WEEKS - 1);

  const slotW = plotW / WEEKS;
  const barW = slotW * 0.7;
  const toBarX = (i: number) => PAD.left + slotW * i + (slotW - barW) / 2;
  const toBarH = (km: number) => (km / yMax) * plotH;
  const toBarY = (km: number) => PAD.top + plotH - toBarH(km);
  const axisBottom = PAD.top + plotH;

  const gridSteps = 4;
  const gridLines = Array.from({ length: gridSteps + 1 }, (_, i) => {
    const km = Math.round((yMax / gridSteps) * i);
    return { km, y: toBarY(km) };
  });

  const maxIdx = weeks.reduce((best, w, i) => (w.km > weeks[best].km ? i : best), 0);
  const fmt = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="yearly-chart">
      {gridLines.map(({ km, y }) => (
        <g key={km}>
          <line x1={PAD.left} y1={y} x2={W - PAD.right} y2={y}
            className="chart-grid" style={km === 0 ? { stroke: "transparent" } : undefined}
            strokeWidth="1" strokeDasharray="4 3" />
          <text x={PAD.left - 8} y={y} textAnchor="end" dominantBaseline="middle" fontSize="11" className="chart-label">
            {km}
          </text>
        </g>
      ))}

      <line x1={PAD.left} y1={axisBottom} x2={W - PAD.right} y2={axisBottom} className="chart-axis" strokeWidth="1.5" />
      <text transform="rotate(-90)" x={-(PAD.top + plotH / 2)} y={18}
        textAnchor="middle" fontSize="12" className="chart-label">km / week</text>

      {weeks.map((w, i) => {
        const bx = toBarX(i);
        const isCurrent = i === WEEKS - 1;
        return (
          <g key={w.key}>
            <rect x={bx} y={w.km === 0 ? axisBottom - 2 : toBarY(w.km)}
              width={barW} height={w.km === 0 ? 2 : toBarH(w.km)}
              className={w.km === 0 ? "chart-bar--zero" : isCurrent ? "chart-bar chart-bar--partial" : "chart-bar"} rx="2" />
            {/* Hit target spans the full slot height so short bars are easy to hover. */}
            <rect x={PAD.left + slotW * i} y={PAD.top} width={slotW} height={plotH} fill="transparent">
              <title>{`Week of ${fmt(w.d)}: ${w.km.toFixed(1)} km${isCurrent ? " (in progress)" : ""}`}</title>
            </rect>
            {(i === maxIdx || isCurrent) && w.km > 0 && (
              <text x={bx + barW / 2} y={toBarY(w.km) - 6} textAnchor="middle" fontSize="10" fontWeight="600" className="chart-value">
                {Math.round(w.km)}
              </text>
            )}
            {i % 4 === 1 && (
              <text x={bx + barW / 2} y={axisBottom + 16} textAnchor="middle" fontSize="11" className="chart-label">
                {fmt(w.d)}
              </text>
            )}
          </g>
        );
      })}

      {avg > 0 && (
        <g>
          <line x1={PAD.left} y1={toBarY(avg)} x2={W - PAD.right} y2={toBarY(avg)}
            className="chart-ref" strokeWidth="1.5" strokeDasharray="6 4" />
          <text x={W - PAD.right} y={toBarY(avg) - 6} textAnchor="end" fontSize="10" className="chart-value">
            avg {Math.round(avg)}
          </text>
        </g>
      )}
    </svg>
  );
}
