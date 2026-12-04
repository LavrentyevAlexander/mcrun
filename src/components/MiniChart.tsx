// Small SVG line / bar charts for the analytics tabs. One y-axis per chart; text
// uses the chart text tokens, colour only marks identity. Hover: a per-slot
// <title> tooltip (same pattern as the other charts).

export interface LineSeries {
  label: string;
  values: (number | null)[];
  /** CSS class for the stroke (e.g. "cum-line--current"). */
  className: string;
  /** Draw dots instead of (or as well as) a line. */
  dots?: boolean;
  line?: boolean;
}

interface Band { from: number; to: number; className: string }
interface RefLine { y: number; label: string }

interface LineChartProps {
  labels: string[];
  series: LineSeries[];
  /** Hover text per slot. */
  titles: (i: number) => string;
  /** Axis tick text for slot i, or null for no tick. */
  tick: (i: number) => string | null;
  yFormat: (v: number) => string;
  /** Lower values drawn higher (pace: faster is up). */
  invert?: boolean;
  yMin?: number;
  yMax?: number;
  bands?: Band[];
  refLines?: RefLine[];
  height?: number;
  /** Allowed y tick steps (e.g. PACE_STEPS); default 1-2-2.5-5 × 10ⁿ. */
  ySteps?: number[];
}

/** Narrower viewBox on phones so 11px labels stay readable when scaled down. */
function chartWidth(): number {
  return typeof window !== "undefined" && window.innerWidth < 640 ? 400 : 620;
}

/** Tick steps that read well on a pace axis (seconds). */
export const PACE_STEPS = [5, 10, 15, 20, 30, 60, 120, 300];

function niceTicks(lo: number, hi: number, count = 4, steps?: number[]): number[] {
  const span = hi - lo || 1;
  const raw = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = (steps ?? [1, 2, 2.5, 5, 10].map((m) => m * mag)).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Number(v.toFixed(6)));
  return out;
}

export function LineChart({
  labels, series, titles, tick, yFormat, invert, yMin, yMax, bands = [], refLines = [], height = 240, ySteps,
}: LineChartProps) {
  const n = labels.length;
  if (n < 2) return null;
  const W = chartWidth(), H = height;
  const PAD = { top: 14, right: 16, bottom: 30, left: 52 };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null))
    .concat(refLines.map((r) => r.y));
  if (!all.length) return null;
  let lo = yMin ?? Math.min(...all), hi = yMax ?? Math.max(...all);
  if (yMin === undefined || yMax === undefined) {
    const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.05 || 1;
    if (yMin === undefined) lo -= pad;
    if (yMax === undefined) hi += pad;
  }
  const toX = (i: number) => PAD.left + (i / (n - 1)) * plotW;
  const frac = (v: number) => (v - lo) / (hi - lo);
  const toY = (v: number) => invert ? PAD.top + frac(v) * plotH : PAD.top + plotH - frac(v) * plotH;
  const clampY = (v: number) => toY(Math.min(hi, Math.max(lo, v)));
  const slotW = plotW / (n - 1);

  const segments = (values: (number | null)[]) => {
    const out: string[] = [];
    let cur: string[] = [];
    values.forEach((v, i) => {
      if (v === null) { if (cur.length > 1) out.push(cur.join(" ")); cur = []; return; }
      cur.push(`${toX(i).toFixed(1)},${toY(v).toFixed(1)}`);
    });
    if (cur.length > 1) out.push(cur.join(" "));
    return out;
  };

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="yearly-chart mini-chart" role="img">
      {bands.map((b, i) => {
        const y1 = clampY(b.from), y2 = clampY(b.to);
        return <rect key={i} x={PAD.left} y={Math.min(y1, y2)} width={plotW} height={Math.abs(y2 - y1)} className={b.className} />;
      })}
      {niceTicks(lo, hi, 4, ySteps).map((v) => (
        <g key={v}>
          <line x1={PAD.left} y1={toY(v)} x2={PAD.left + plotW} y2={toY(v)} className="chart-grid" strokeWidth="1" strokeDasharray="4 3" />
          <text x={PAD.left - 8} y={toY(v)} textAnchor="end" dominantBaseline="middle" fontSize="11" className="chart-label">{yFormat(v)}</text>
        </g>
      ))}
      {refLines.map((r) => (
        <g key={r.label}>
          <line x1={PAD.left} y1={toY(r.y)} x2={PAD.left + plotW} y2={toY(r.y)} className="chart-ref" strokeWidth="1.5" strokeDasharray="6 4" />
          <text x={PAD.left + 4} y={toY(r.y) - 5} fontSize="11" className="chart-value chart-ref-label">{r.label}</text>
        </g>
      ))}
      <line x1={PAD.left} y1={PAD.top + plotH} x2={PAD.left + plotW} y2={PAD.top + plotH} className="chart-axis" strokeWidth="1" />
      {series.map((s) => (
        <g key={s.label}>
          {s.line !== false && segments(s.values).map((pts, k) => (
            <polyline key={k} points={pts} fill="none" className={s.className} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          ))}
          {s.dots && s.values.map((v, i) => v === null ? null : (
            <circle key={i} cx={toX(i)} cy={toY(v)} r="4" className={`mini-dot ${s.className}`} />
          ))}
        </g>
      ))}
      {labels.map((l, i) => {
        const t = tick(i);
        return t === null ? null : (
          <text key={l + i} x={toX(i)} y={H - 10} textAnchor="middle" fontSize="11" className="chart-label">{t}</text>
        );
      })}
      {labels.map((l, i) => (
        <rect key={`h${l}${i}`} x={toX(i) - slotW / 2} y={PAD.top} width={slotW} height={plotH} fill="transparent">
          <title>{titles(i)}</title>
        </rect>
      ))}
    </svg>
  );
}

interface BarChartProps {
  labels: string[];
  values: (number | null)[];
  /** CSS class per bar (fill colour). */
  barClass: (i: number) => string;
  titles: (i: number) => string;
  tick: (i: number) => string | null;
  yFormat: (v: number) => string;
  refLines?: RefLine[];
  height?: number;
}

export function BarChart({ labels, values, barClass, titles, tick, yFormat, refLines = [], height = 220 }: BarChartProps) {
  const n = labels.length;
  if (!n) return null;
  const W = chartWidth(), H = height;
  const PAD = { top: 14, right: 16, bottom: 30, left: 52 };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const hi = Math.max(...values.map((v) => v ?? 0), ...refLines.map((r) => r.y)) * 1.1 || 1;
  const toY = (v: number) => PAD.top + plotH - (v / hi) * plotH;
  const slot = plotW / n;
  const barW = Math.max(4, slot - 6);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="yearly-chart mini-chart" role="img">
      {niceTicks(0, hi).map((v) => (
        <g key={v}>
          <line x1={PAD.left} y1={toY(v)} x2={PAD.left + plotW} y2={toY(v)} className="chart-grid" strokeWidth="1" strokeDasharray="4 3" />
          <text x={PAD.left - 8} y={toY(v)} textAnchor="end" dominantBaseline="middle" fontSize="11" className="chart-label">{yFormat(v)}</text>
        </g>
      ))}
      {values.map((v, i) => {
        if (v === null || v <= 0) return null;
        const x = PAD.left + i * slot + (slot - barW) / 2;
        const h = Math.max(1, toY(0) - toY(v));
        const r = Math.min(4, barW / 2, h);
        // Rounded top, square base on the axis.
        const d = `M${x},${toY(0)} V${toY(v) + r} Q${x},${toY(v)} ${x + r},${toY(v)} H${x + barW - r} Q${x + barW},${toY(v)} ${x + barW},${toY(v) + r} V${toY(0)} Z`;
        return <path key={i} d={d} className={barClass(i)} />;
      })}
      {refLines.map((r) => (
        <g key={r.label}>
          <line x1={PAD.left} y1={toY(r.y)} x2={PAD.left + plotW} y2={toY(r.y)} className="chart-ref" strokeWidth="1.5" strokeDasharray="6 4" />
          <text x={PAD.left + 4} y={toY(r.y) - 5} fontSize="11" className="chart-value chart-ref-label">{r.label}</text>
        </g>
      ))}
      <line x1={PAD.left} y1={toY(0)} x2={PAD.left + plotW} y2={toY(0)} className="chart-axis" strokeWidth="1" />
      {labels.map((l, i) => {
        const t = tick(i);
        return t === null ? null : (
          <text key={l + i} x={PAD.left + i * slot + slot / 2} y={H - 10} textAnchor="middle" fontSize="11" className="chart-label">{t}</text>
        );
      })}
      {labels.map((l, i) => (
        <rect key={`h${l}${i}`} x={PAD.left + i * slot} y={PAD.top} width={slot} height={plotH} fill="transparent">
          <title>{titles(i)}</title>
        </rect>
      ))}
    </svg>
  );
}

/** "2026-11-30" → "30 Nov". */
export function shortDay(iso: string): string {
  return new Date(iso.slice(0, 10) + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** "2026-11" → "Nov 26". */
export function shortMonth(ym: string): string {
  return new Date(ym + "-01T00:00:00").toLocaleDateString("en-GB", { month: "short", year: "2-digit" });
}
