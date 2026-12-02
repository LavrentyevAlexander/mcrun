import type { LoadPoint } from "../utils";

// Form (TSB) zones, as commonly used with the Banister/Coggan model.
function formZone(tsb: number): string {
  if (tsb > 25) return "detraining";
  if (tsb > 5) return "fresh";
  if (tsb > -10) return "neutral";
  if (tsb > -30) return "productive";
  return "overreaching";
}

const fmt = (iso: string) =>
  new Date(iso + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/** Fitness (CTL) and fatigue (ATL) lines, with form (TSB) in its own panel below. */
export default function LoadChart({ series }: { series: LoadPoint[] }) {
  if (series.length < 2) return null;

  const W = 620, H = 380;
  const PAD = { top: 20, right: 64, bottom: 32, left: 52 };
  const GAP = 28;
  const plotW = W - PAD.left - PAD.right;
  const topH = 200;
  const botH = H - PAD.top - PAD.bottom - topH - GAP;
  const topBottom = PAD.top + topH;
  const botTop = topBottom + GAP;

  const n = series.length;
  const toX = (i: number) => PAD.left + (i / (n - 1)) * plotW;

  const yMax = Math.ceil(Math.max(...series.map((p) => Math.max(p.ctl, p.atl)), 10) / 10) * 10;
  const toY = (v: number) => PAD.top + topH - (v / yMax) * topH;

  const tsbAbs = Math.ceil(Math.max(...series.map((p) => Math.abs(p.tsb)), 10) / 10) * 10;
  const zeroY = botTop + botH / 2;
  const toTsbY = (v: number) => zeroY - (v / tsbAbs) * (botH / 2);

  const line = (pick: (p: LoadPoint) => number, y: (v: number) => number) =>
    series.map((p, i) => `${toX(i).toFixed(1)},${y(pick(p)).toFixed(1)}`).join(" ");
  const tsbArea = `${toX(0)},${zeroY} ${line((p) => p.tsb, toTsbY)} ${toX(n - 1)},${zeroY}`;

  const gridSteps = 4;
  const grid = Array.from({ length: gridSteps + 1 }, (_, i) => Math.round((yMax / gridSteps) * i));
  const monthTicks = series
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => p.date.endsWith("-01"));

  const last = series[n - 1];
  const slotW = plotW / (n - 1);

  // Keep the end labels at least 13px apart when the lines finish close together.
  let ctlLabelY = toY(last.ctl), atlLabelY = toY(last.atl);
  const MIN_SEP = 13;
  if (Math.abs(ctlLabelY - atlLabelY) < MIN_SEP) {
    const mid = (ctlLabelY + atlLabelY) / 2;
    const upper = mid - MIN_SEP / 2, lower = mid + MIN_SEP / 2;
    [ctlLabelY, atlLabelY] = last.ctl >= last.atl ? [upper, lower] : [lower, upper];
  }

  return (
    <>
      <p className="chart-caption">
        Fitness <b>{Math.round(last.ctl)}</b> · Fatigue <b>{Math.round(last.atl)}</b> · Form{" "}
        <b>{last.tsb > 0 ? "+" : ""}{Math.round(last.tsb)}</b> ({formZone(last.tsb)})
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} className="yearly-chart">
        {grid.map((v) => (
          <g key={v}>
            <line x1={PAD.left} y1={toY(v)} x2={PAD.left + plotW} y2={toY(v)}
              className="chart-grid" style={v === 0 ? { stroke: "transparent" } : undefined}
              strokeWidth="1" strokeDasharray="4 3" />
            <text x={PAD.left - 8} y={toY(v)} textAnchor="end" dominantBaseline="middle" fontSize="11" className="chart-label">{v}</text>
          </g>
        ))}
        <line x1={PAD.left} y1={topBottom} x2={PAD.left + plotW} y2={topBottom} className="chart-axis" strokeWidth="1.5" />

        <polyline points={line((p) => p.atl, toY)} fill="none" className="cum-line--previous" strokeWidth="2" strokeLinejoin="round" />
        <polyline points={line((p) => p.ctl, toY)} fill="none" className="cum-line--current" strokeWidth="2" strokeLinejoin="round" />
        <text x={toX(n - 1) + 8} y={ctlLabelY} dominantBaseline="middle" fontSize="11" fontWeight="600" className="chart-value">Fitness</text>
        <text x={toX(n - 1) + 8} y={atlLabelY} dominantBaseline="middle" fontSize="11" fontWeight="600" className="chart-value">Fatigue</text>

        {/* Form panel */}
        <text x={PAD.left - 8} y={toTsbY(tsbAbs)} textAnchor="end" dominantBaseline="middle" fontSize="11" className="chart-label">+{tsbAbs}</text>
        <text x={PAD.left - 8} y={zeroY} textAnchor="end" dominantBaseline="middle" fontSize="11" className="chart-label">0</text>
        <text x={PAD.left - 8} y={toTsbY(-tsbAbs)} textAnchor="end" dominantBaseline="middle" fontSize="11" className="chart-label">−{tsbAbs}</text>
        <polygon points={tsbArea} className="load-tsb-area" />
        <polyline points={line((p) => p.tsb, toTsbY)} fill="none" className="load-tsb-line" strokeWidth="1.5" strokeLinejoin="round" />
        <line x1={PAD.left} y1={zeroY} x2={PAD.left + plotW} y2={zeroY} className="chart-axis" strokeWidth="1" />
        <text x={toX(n - 1) + 8} y={toTsbY(last.tsb)} dominantBaseline="middle" fontSize="11" fontWeight="600" className="chart-value">Form</text>

        {monthTicks.map(({ p, i }) => (
          <g key={p.date}>
            <line x1={toX(i)} y1={botTop + botH} x2={toX(i)} y2={botTop + botH + 4} className="chart-axis" />
            <text x={toX(i)} y={botTop + botH + 18} textAnchor="middle" fontSize="11" className="chart-label">
              {new Date(p.date + "T00:00:00").toLocaleDateString("en-GB", { month: "short" })}
            </text>
          </g>
        ))}

        {/* Per-day hover targets spanning both panels */}
        {series.map((p, i) => (
          <rect key={p.date} x={toX(i) - slotW / 2} y={PAD.top} width={slotW} height={botTop + botH - PAD.top} fill="transparent">
            <title>{`${fmt(p.date)} — fitness ${p.ctl.toFixed(1)}, fatigue ${p.atl.toFixed(1)}, form ${p.tsb > 0 ? "+" : ""}${p.tsb.toFixed(1)}`}</title>
          </rect>
        ))}
      </svg>
      <div className="chart-legend">
        <span><i className="cum-swatch cum-swatch--current" />Fitness (CTL, 42 d)</span>
        <span><i className="cum-swatch cum-swatch--previous" />Fatigue (ATL, 7 d)</span>
        <span><i className="cum-swatch load-swatch-tsb" />Form (TSB = CTL − ATL)</span>
      </div>
    </>
  );
}
