import { cumulativeYearKm } from "../utils";

const MONTH_LABELS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const MONTH_START_DAY = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];

interface Row { date: string; km: number }

/** Running year-to-date km, one line per year. Current year is emphasised,
 *  last year is the comparison line, older years are recessive context. */
export default function CumulativeChart({ rows, years }: { rows: Row[]; years: number[] }) {
  const today = new Date();
  const thisYear = today.getFullYear();
  const todayIdx = Math.round(
    (new Date(thisYear, today.getMonth(), today.getDate()).getTime() - new Date(thisYear, 0, 1).getTime()) / 86_400_000,
  );

  const series = years.map((y) => {
    const until = y === thisYear ? todayIdx : 364;
    return { year: y, values: cumulativeYearKm(rows, y, until) };
  });
  if (series.length === 0) return null;

  const W = 620, H = 320;
  const PAD = { top: 24, right: 56, bottom: 40, left: 60 };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const axisBottom = PAD.top + plotH;

  const maxKm = Math.max(...series.map((s) => s.values[s.values.length - 1]), 1);
  const yMax = Math.ceil(maxKm / 500) * 500 || 500;
  const toX = (day: number) => PAD.left + (day / 364) * plotW;
  const toY = (km: number) => PAD.top + plotH - (km / yMax) * plotH;

  const gridSteps = 5;
  const gridLines = Array.from({ length: gridSteps + 1 }, (_, i) => {
    const km = Math.round((yMax / gridSteps) * i);
    return { km, y: toY(km) };
  });

  const roleOf = (y: number) => (y === thisYear ? "current" : y === thisYear - 1 ? "previous" : "older");
  // Draw older years first so the highlighted lines sit on top.
  const ordered = [...series].sort((a, b) => a.year - b.year);

  // Same-date comparison for the headline label.
  const cur = series.find((s) => s.year === thisYear);
  const prev = series.find((s) => s.year === thisYear - 1);

  return (
    <>
      {cur && prev && (
        <p className="chart-caption">
          {thisYear} to date: <b>{Math.round(cur.values[todayIdx])} km</b> · {thisYear - 1} on the same date:{" "}
          <b>{Math.round(prev.values[Math.min(todayIdx, prev.values.length - 1)])} km</b>
        </p>
      )}
      <svg viewBox={`0 0 ${W} ${H}`} className="yearly-chart">
        {gridLines.map(({ km, y }) => (
          <g key={km}>
            <line x1={PAD.left} y1={y} x2={PAD.left + plotW} y2={y}
              className="chart-grid" style={km === 0 ? { stroke: "transparent" } : undefined}
              strokeWidth="1" strokeDasharray="4 3" />
            <text x={PAD.left - 8} y={y} textAnchor="end" dominantBaseline="middle" fontSize="11" className="chart-label">
              {km}
            </text>
          </g>
        ))}
        <line x1={PAD.left} y1={axisBottom} x2={PAD.left + plotW} y2={axisBottom} className="chart-axis" strokeWidth="1.5" />
        <text transform="rotate(-90)" x={-(PAD.top + plotH / 2)} y={18}
          textAnchor="middle" fontSize="12" className="chart-label">km</text>

        {MONTH_START_DAY.map((d, i) => (
          <text key={i} x={toX(d + 15)} y={axisBottom + 16} textAnchor="middle" fontSize="11" className="chart-label">
            {MONTH_LABELS[i]}
          </text>
        ))}

        {ordered.map(({ year, values }) => {
          const role = roleOf(year);
          const step = 3; // every 3rd day is plenty for a smooth line
          const pts = values
            .map((km, d) => (d % step === 0 || d === values.length - 1 ? `${toX(d).toFixed(1)},${toY(km).toFixed(1)}` : null))
            .filter(Boolean)
            .join(" ");
          const lastIdx = values.length - 1;
          return (
            <g key={year}>
              <polyline points={pts} fill="none" className={`cum-line cum-line--${role}`}
                strokeWidth={role === "older" ? 1.5 : 2} strokeLinejoin="round" strokeLinecap="round">
                <title>{`${year}: ${Math.round(values[lastIdx])} km`}</title>
              </polyline>
              {role !== "older" && (
                <>
                  <circle cx={toX(lastIdx)} cy={toY(values[lastIdx])} r="4" className={`cum-dot cum-dot--${role}`} />
                  <text x={toX(lastIdx) + 8} y={toY(values[lastIdx])} dominantBaseline="middle"
                    fontSize="11" fontWeight="600" className="chart-value">{year}</text>
                </>
              )}
            </g>
          );
        })}
      </svg>
      <div className="chart-legend">
        <span><i className="cum-swatch cum-swatch--current" />{thisYear}</span>
        <span><i className="cum-swatch cum-swatch--previous" />{thisYear - 1}</span>
        {years.some((y) => y < thisYear - 1) && <span><i className="cum-swatch cum-swatch--older" />earlier years</span>}
      </div>
    </>
  );
}
