import { monthlyVsLastYear } from "../utils";

const MONTH_LABELS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const MONTH_RU = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

/** Monthly km for `year`, each month paired with a pale bar for the same month last year. */
export default function MonthlyChart({ rows, year }: { rows: { date: string; km: number }[]; year: number }) {
  const today = new Date();
  const months = monthlyVsLastYear(rows, year, today);
  const values = months.map((m) => m.km);
  const hasPrev = months.some((m) => m.prevKm > 0);

  const W = 620, H = 300;
  const PAD = { top: 32, right: 24, bottom: 56, left: 60 };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const maxKm = Math.max(...values, ...months.map((m) => m.prevKm), 1);
  const yMax = Math.ceil(maxKm / 100) * 100 || 100;

  const slotW = plotW / 12;
  // Two bars per month (last year, this year) with a 2px gap; one wider bar when there's no history.
  const barW = hasPrev ? slotW * 0.34 : slotW * 0.6;
  const pairGap = 2;
  const toBarX = (i: number) => hasPrev
    ? PAD.left + slotW * i + slotW / 2 + pairGap / 2
    : PAD.left + slotW * i + (slotW - barW) / 2;
  const toPrevX = (i: number) => PAD.left + slotW * i + slotW / 2 - pairGap / 2 - barW;
  const toBarH = (km: number) => (km / yMax) * plotH;
  const toBarY = (km: number) => PAD.top + plotH - toBarH(km);
  const axisBottom = PAD.top + plotH;

  const gridSteps = 4;
  const gridLines = Array.from({ length: gridSteps + 1 }, (_, i) => {
    const km = Math.round((yMax / gridSteps) * i);
    return { km, y: toBarY(km) };
  });

  return (
    <>
    <svg viewBox={`0 0 ${W} ${H}`} className="yearly-chart">
      <defs>
        <marker id="arr-mx" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto">
          <path d="M0,0 L0,6 L8,3 z" className="chart-arrow" />
        </marker>
        <marker id="arr-my" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto">
          <path d="M0,0 L0,6 L8,3 z" className="chart-arrow" />
        </marker>
      </defs>

      {/* Horizontal grid lines + Y labels */}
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

      {/* Y axis */}
      <line x1={PAD.left} y1={axisBottom} x2={PAD.left} y2={PAD.top - 8}
        className="chart-axis" strokeWidth="1.5" markerEnd="url(#arr-my)" />
      {/* X axis */}
      <line x1={PAD.left} y1={axisBottom} x2={W - PAD.right + 8} y2={axisBottom}
        className="chart-axis" strokeWidth="1.5" markerEnd="url(#arr-mx)" />

      {/* Y axis label */}
      <text transform="rotate(-90)" x={-(PAD.top + plotH / 2)} y={18}
        textAnchor="middle" fontSize="12" className="chart-label">km</text>

      {/* Bars */}
      {values.map((km, i) => {
        const m = months[i];
        const bx = toBarX(i);
        const bh = toBarH(km);
        const by = toBarY(km);
        const cx = bx + barW / 2;
        const slotCx = PAD.left + slotW * i + slotW / 2;
        const asOf = m.partial ? ` на ${today.getDate()}-е` : "";
        const tip = m.future
          ? `${MONTH_RU[i]} ${year}: ещё не начался` + (m.prevKm > 0 ? ` (${MONTH_RU[i]} ${year - 1}: ${Math.round(m.prevKm)} км)` : "")
          : `${MONTH_RU[i]} ${year}${asOf}: ${Math.round(km)} км` + (
              m.pct !== null
                ? ` (${m.pct >= 0 ? "+" : "−"}${Math.abs(Math.round(m.pct))}% к ${MONTH_RU[i]} ${year - 1}${asOf}: ${Math.round(m.prevKm)} км)`
                : m.prevKm === 0 ? ` (в ${MONTH_RU[i]} ${year - 1} пробежек нет)` : ""
            );
        return (
          <g key={i}>
            {hasPrev && m.prevKm > 0 && (
              <rect x={toPrevX(i)} y={toBarY(m.prevKm)} width={barW} height={toBarH(m.prevKm)}
                className="chart-bar--prev" rx="3" />
            )}
            <rect x={bx} y={km === 0 ? axisBottom - 2 : by}
              width={barW} height={km === 0 ? 2 : bh}
              className={km === 0 ? "chart-bar--zero" : "chart-bar"} rx="3" />
            {km > 0 && (
              <text x={cx} y={by - 6} textAnchor="middle" fontSize="10" fontWeight="600" className="chart-value">
                {Math.round(km)}
              </text>
            )}
            <text x={slotCx} y={axisBottom + 16} textAnchor="middle" fontSize="11" className="chart-label">
              {MONTH_LABELS[i]}
            </text>
            {m.pct !== null && (
              <text x={slotCx} y={axisBottom + 30} textAnchor="middle" fontSize="10"
                className={m.pct >= 0 ? "chart-delta--up" : "chart-delta--down"}>
                {m.pct >= 0 ? "+" : "−"}{Math.abs(Math.round(m.pct))}%
              </text>
            )}
            {/* Hover target for the whole month slot */}
            <rect x={PAD.left + slotW * i} y={PAD.top} width={slotW} height={plotH + 34} fill="transparent">
              <title>{tip}</title>
            </rect>
          </g>
        );
      })}
    </svg>
    {hasPrev && (
      <div className="chart-legend">
        <span><i className="cum-swatch cum-swatch--current" />{year}</span>
        <span><i className="cum-swatch chart-swatch--prev" />{year - 1}{months.some((m) => m.partial) ? " (текущий месяц — на ту же дату)" : ""}</span>
      </div>
    )}
    </>
  );
}
