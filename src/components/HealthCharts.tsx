import type { DailyHealth } from "../types";
import type { HeavyKind, LoadPoint } from "../utils";
import { baselineBand, clockMinutesFrom18, rollingMean, SHORT_NIGHT_SEC } from "../utils";

// Shared geometry: every Health chart uses the same width and plot inset so
// stacked charts line up night-for-night.
const W = 620;
const PAD = { left: 52, right: 64 };
const PLOT_W = W - PAD.left - PAD.right;

const fmtDay = (iso: string) =>
  new Date(iso + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const fmtHM = (sec: number) => `${Math.floor(sec / 3600)}h ${String(Math.round((sec % 3600) / 60)).padStart(2, "0")}m`;
const fmtClock = (minFrom18: number) => {
  const m = Math.round(minFrom18 + 18 * 60) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

function xScale(n: number) {
  const slot = PLOT_W / n;
  return { slot, x: (i: number) => PAD.left + slot * (i + 0.5) };
}

/** Polyline point strings, broken at missing values. */
function segments(values: (number | null)[], x: (i: number) => number, y: (v: number) => number): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  values.forEach((v, i) => {
    if (v === null) {
      if (cur.length) out.push(cur.join(" "));
      cur = [];
    } else cur.push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  });
  if (cur.length) out.push(cur.join(" "));
  return out;
}

/** Date labels under the last panel: weekly for short ranges, monthly otherwise. */
function DateTicks({ nights, x, y }: { nights: { date: string }[]; x: (i: number) => number; y: number }) {
  const monthly = nights.length > 45;
  const ticks = nights
    .map((n, i) => ({ date: n.date, i }))
    .filter(({ date }) => monthly
      ? date.endsWith("-01")
      : new Date(date + "T00:00:00").getDay() === 1);
  return (
    <>
      {ticks.map(({ date, i }) => (
        <g key={date}>
          <line x1={x(i)} y1={y} x2={x(i)} y2={y + 4} className="chart-axis" />
          <text x={x(i)} y={y + 16} textAnchor="middle" fontSize="11" className="chart-label">
            {monthly
              ? new Date(date + "T00:00:00").toLocaleDateString("en-GB", { month: "short" })
              : fmtDay(date)}
          </text>
        </g>
      ))}
    </>
  );
}

const STAGES = [
  { key: "deep_sec", label: "Deep", cls: "sleep-deep" },
  { key: "rem_sec", label: "REM", cls: "sleep-rem" },
  { key: "light_sec", label: "Light", cls: "sleep-light" },
  { key: "awake_sec", label: "Awake", cls: "sleep-awake" },
] as const;

/** Nightly sleep, stacked by stage, with the 7-night average of time asleep. */
export function SleepDurationChart({ nights }: { nights: DailyHealth[] }) {
  const n = nights.length;
  if (n < 2) return null;
  const H = 240, TOP = 14, BOTTOM = 26, plotH = H - TOP - BOTTOM;
  const { slot, x } = xScale(n);
  const total = (d: DailyHealth) => STAGES.reduce((s, st) => s + (d[st.key] ?? 0), 0);
  const maxH = Math.max(10, Math.ceil(Math.max(...nights.map(total)) / 3600));
  const y = (sec: number) => TOP + plotH - (sec / (maxH * 3600)) * plotH;
  const barW = Math.max(1, slot * 0.72);
  const avg = rollingMean(nights.map((d) => d.sleep_sec || null), 7);
  const gap = slot >= 6; // 1px surface gap between stage segments when bars are wide enough

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="yearly-chart" role="img" aria-label="Sleep duration by stage per night">
      {Array.from({ length: Math.floor(maxH / 2) + 1 }, (_, k) => k * 2).map((h) => (
        <g key={h}>
          {h > 0 && <line x1={PAD.left} y1={y(h * 3600)} x2={PAD.left + PLOT_W} y2={y(h * 3600)} className="chart-grid" strokeDasharray="4 3" />}
          <text x={PAD.left - 8} y={y(h * 3600)} textAnchor="end" dominantBaseline="middle" fontSize="11" className="chart-label">{h}h</text>
        </g>
      ))}
      {nights.map((d, i) => {
        let acc = 0;
        return (
          <g key={d.date}>
            {STAGES.map((st) => {
              const v = d[st.key] ?? 0;
              if (!v) return null;
              const y0 = y(acc), y1 = y(acc + v);
              acc += v;
              return (
                <rect key={st.key} x={x(i) - barW / 2} y={y1} width={barW} height={Math.max(0, y0 - y1)}
                  className={st.cls} stroke={gap ? "var(--clr-bg)" : "none"} strokeWidth={gap ? 1 : 0} />
              );
            })}
          </g>
        );
      })}
      <line x1={PAD.left} y1={y(SHORT_NIGHT_SEC)} x2={PAD.left + PLOT_W} y2={y(SHORT_NIGHT_SEC)} className="chart-ref" strokeDasharray="6 4" />
      <text x={PAD.left + PLOT_W + 8} y={y(SHORT_NIGHT_SEC)} dominantBaseline="middle" fontSize="11" className="chart-label">7h</text>
      {segments(avg, x, y).map((pts, k) => (
        <polyline key={k} points={pts} fill="none" className="health-avg-line" strokeWidth="2" strokeLinejoin="round" />
      ))}
      {avg[n - 1] !== null && (
        <text x={PAD.left + PLOT_W + 8} y={y(avg[n - 1]!) - 12} fontSize="11" fontWeight="600" className="chart-value">7-night avg</text>
      )}
      <line x1={PAD.left} y1={TOP + plotH} x2={PAD.left + PLOT_W} y2={TOP + plotH} className="chart-axis" strokeWidth="1.5" />
      <DateTicks nights={nights} x={x} y={TOP + plotH} />
      {nights.map((d, i) => (
        <rect key={d.date} x={x(i) - slot / 2} y={TOP} width={slot} height={plotH} fill="transparent">
          <title>{d.sleep_sec
            ? `${fmtDay(d.date)} — asleep ${fmtHM(d.sleep_sec)}\n` +
              STAGES.map((st) => `${st.label} ${fmtHM(d[st.key] ?? 0)}`).join(" · ") +
              (avg[i] !== null ? `\n7-night avg ${fmtHM(avg[i]!)}` : "")
            : `${fmtDay(d.date)} — no sleep data`}</title>
        </rect>
      ))}
    </svg>
  );
}

export function SleepStageLegend() {
  return (
    <div className="chart-legend">
      {STAGES.map((st) => <span key={st.key}><i className={`sleep-swatch ${st.cls}`} />{st.label}</span>)}
      <span><i className="cum-swatch health-swatch-avg" />Asleep, 7-night avg</span>
    </div>
  );
}

/** Sleep score above, bedtime → wake-up window below: shows how regular the schedule is. */
export function SleepScheduleChart({ nights }: { nights: DailyHealth[] }) {
  const n = nights.length;
  if (n < 2) return null;
  const H = 300, TOP = 14, SCORE_H = 80, GAP = 26, BOTTOM = 26;
  const winTop = TOP + SCORE_H + GAP, winH = H - winTop - BOTTOM;
  const { slot, x } = xScale(n);

  const scoreY = (v: number) => TOP + SCORE_H - (v / 100) * SCORE_H;
  const starts = nights.map((d) => clockMinutesFrom18(d.sleep_start));
  const ends = nights.map((d) => clockMinutesFrom18(d.sleep_end));
  const known = [...starts, ...ends].filter((v): v is number => v !== null);
  if (!known.length) return null;
  const lo = Math.floor((Math.min(...known) - 30) / 120) * 120;
  const hi = Math.ceil((Math.max(...known) + 30) / 120) * 120;
  const winY = (m: number) => winTop + ((m - lo) / (hi - lo)) * winH; // evening at the top
  const barW = Math.max(1.5, Math.min(slot * 0.6, 8));
  const median = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b);
    return s.length ? s[Math.floor(s.length / 2)] : null;
  };
  const medStart = median(starts.filter((v): v is number => v !== null));
  const medEnd = median(ends.filter((v): v is number => v !== null));
  const scores = nights.map((d) => d.sleep_score);

  return (
    <>
      <p className="chart-caption">
        {medStart !== null && <>Typical bedtime <b>{fmtClock(medStart)}</b></>}
        {medEnd !== null && <> · wake-up <b>{fmtClock(medEnd)}</b></>}
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} className="yearly-chart" role="img" aria-label="Sleep score and sleep schedule per night">
        {[0, 50, 100].map((v) => (
          <g key={v}>
            <line x1={PAD.left} y1={scoreY(v)} x2={PAD.left + PLOT_W} y2={scoreY(v)} className="chart-grid" strokeDasharray="4 3" />
            <text x={PAD.left - 8} y={scoreY(v)} textAnchor="end" dominantBaseline="middle" fontSize="11" className="chart-label">{v}</text>
          </g>
        ))}
        {segments(scores, x, scoreY).map((pts, k) => (
          <polyline key={k} points={pts} fill="none" className="health-score-line" strokeWidth="2" strokeLinejoin="round" />
        ))}
        {n <= 45 && scores.map((v, i) => v !== null && (
          <circle key={i} cx={x(i)} cy={scoreY(v)} r="2.5" className="health-score-dot" />
        ))}
        <text x={PAD.left + PLOT_W + 8} y={TOP + SCORE_H / 2} dominantBaseline="middle" fontSize="11" fontWeight="600" className="chart-value">Score</text>

        {Array.from({ length: (hi - lo) / 120 + 1 }, (_, k) => lo + k * 120).map((m) => (
          <g key={m}>
            <line x1={PAD.left} y1={winY(m)} x2={PAD.left + PLOT_W} y2={winY(m)} className="chart-grid" strokeDasharray="4 3" />
            <text x={PAD.left - 8} y={winY(m)} textAnchor="end" dominantBaseline="middle" fontSize="11" className="chart-label">{fmtClock(m)}</text>
          </g>
        ))}
        {nights.map((d, i) => {
          const s = starts[i], e = ends[i];
          if (s === null || e === null || e <= s) return null;
          return <rect key={d.date} x={x(i) - barW / 2} y={winY(s)} width={barW} height={winY(e) - winY(s)} rx={Math.min(2, barW / 2)} className="health-window" />;
        })}
        {medStart !== null && <line x1={PAD.left} y1={winY(medStart)} x2={PAD.left + PLOT_W} y2={winY(medStart)} className="chart-ref" strokeDasharray="6 4" />}
        {medEnd !== null && <line x1={PAD.left} y1={winY(medEnd)} x2={PAD.left + PLOT_W} y2={winY(medEnd)} className="chart-ref" strokeDasharray="6 4" />}
        {medStart !== null && <text x={PAD.left + PLOT_W + 8} y={winY(medStart)} dominantBaseline="middle" fontSize="11" fontWeight="600" className="chart-value">Bed</text>}
        {medEnd !== null && <text x={PAD.left + PLOT_W + 8} y={winY(medEnd)} dominantBaseline="middle" fontSize="11" fontWeight="600" className="chart-value">Wake</text>}
        <line x1={PAD.left} y1={winTop + winH} x2={PAD.left + PLOT_W} y2={winTop + winH} className="chart-axis" strokeWidth="1.5" />
        <DateTicks nights={nights} x={x} y={winTop + winH} />

        {nights.map((d, i) => (
          <rect key={d.date} x={x(i) - slot / 2} y={TOP} width={slot} height={winTop + winH - TOP} fill="transparent">
            <title>{`${fmtDay(d.date)} — score ${d.sleep_score ?? "—"}` +
              (starts[i] !== null && ends[i] !== null ? `\n${fmtClock(starts[i]!)} → ${fmtClock(ends[i]!)}` : "")}</title>
          </rect>
        ))}
      </svg>
    </>
  );
}

const HEAVY_SYMBOL: Record<HeavyKind, string> = { race: "▲", long: "●", intervals: "◆" };
const HEAVY_LABEL: Record<HeavyKind, string> = { race: "race", long: "long run", intervals: "intervals" };

/**
 * Recovery vs. training: HRV with its personal norm, resting HR and form (TSB)
 * as three panels on one night axis, with hard training days marked across all.
 * Separate panels rather than a second y-axis — the units don't share a scale.
 */
export function RecoveryChart({ nights, baseline, load, heavy }: {
  nights: DailyHealth[];
  /** HRV norm per night, aligned with `nights` (computed over a longer history). */
  baseline: ReturnType<typeof baselineBand>;
  load: Map<string, LoadPoint>;
  heavy: Map<string, HeavyKind>;
}) {
  const n = nights.length;
  if (n < 2) return null;
  const H = 446, TOP = 22, PANEL_GAP = 32, BOTTOM = 26;
  const hrvH = 150, rhrH = 90;
  const tsbH = H - TOP - BOTTOM - hrvH - rhrH - 2 * PANEL_GAP;
  const hrvTop = TOP, rhrTop = hrvTop + hrvH + PANEL_GAP, tsbTop = rhrTop + rhrH + PANEL_GAP;
  const { slot, x } = xScale(n);

  const hrv = nights.map((d) => d.hrv_avg);
  const rhr = nights.map((d) => d.resting_hr);
  const tsb = nights.map((d) => load.get(d.date)?.tsb ?? null);

  const range = (xs: number[], pad: number) => {
    if (!xs.length) return [0, 1];
    return [Math.floor(Math.min(...xs) - pad), Math.ceil(Math.max(...xs) + pad)];
  };
  const [hLo, hHi] = range([...hrv, ...baseline.flatMap((b) => (b ? [b.lo, b.hi] : []))].filter((v): v is number => v !== null), 3);
  const [rLo, rHi] = range(rhr.filter((v): v is number => v !== null), 2);
  const tsbAbs = Math.ceil(Math.max(10, ...tsb.map((v) => Math.abs(v ?? 0))) / 10) * 10;

  const hrvY = (v: number) => hrvTop + hrvH - ((v - hLo) / (hHi - hLo || 1)) * hrvH;
  const rhrY = (v: number) => rhrTop + rhrH - ((v - rLo) / (rHi - rLo || 1)) * rhrH;
  const tsbZero = tsbTop + tsbH / 2;
  const tsbY = (v: number) => tsbZero - (v / tsbAbs) * (tsbH / 2);

  // Norm band, broken where there isn't enough history yet.
  const bandPolys: string[] = [];
  let run: number[] = [];
  const flush = () => {
    if (run.length > 1) {
      const top = run.map((i) => `${x(i).toFixed(1)},${hrvY(baseline[i]!.hi).toFixed(1)}`);
      const bot = [...run].reverse().map((i) => `${x(i).toFixed(1)},${hrvY(baseline[i]!.lo).toFixed(1)}`);
      bandPolys.push([...top, ...bot].join(" "));
    }
    run = [];
  };
  baseline.forEach((b, i) => (b ? run.push(i) : flush()));
  flush();

  const tsbSegs = segments(tsb, x, tsbY);
  const heavyIdx = nights.map((d, i) => ({ i, kind: heavy.get(d.date) })).filter((h) => h.kind);
  const dots = n <= 45;

  const lastIdx = (xs: (number | null)[]) => { for (let i = xs.length - 1; i >= 0; i--) if (xs[i] !== null) return i; return -1; };
  const hrvLast = lastIdx(hrv), ri = lastIdx(rhr), ti = lastIdx(tsb);

  const axisLabels = (top: number, h: number, lo: number, hi: number, y: (v: number) => number) => (
    <>
      {[lo, Math.round((lo + hi) / 2), hi].map((v) => (
        <g key={v}>
          <line x1={PAD.left} y1={y(v)} x2={PAD.left + PLOT_W} y2={y(v)} className="chart-grid" strokeDasharray="4 3" />
          <text x={PAD.left - 8} y={y(v)} textAnchor="end" dominantBaseline="middle" fontSize="11" className="chart-label">{v}</text>
        </g>
      ))}
      <line x1={PAD.left} y1={top + h} x2={PAD.left + PLOT_W} y2={top + h} className="chart-axis" />
    </>
  );

  return (
    <>
      <p className="chart-caption">
        {hrvLast >= 0 && <>HRV <b>{Math.round(hrv[hrvLast]!)} ms</b>{baseline[hrvLast] && <> (norm {Math.round(baseline[hrvLast]!.lo)}–{Math.round(baseline[hrvLast]!.hi)})</>}</>}
        {ri >= 0 && <> · Resting HR <b>{rhr[ri]}</b></>}
        {ti >= 0 && <> · Form <b>{tsb[ti]! > 0 ? "+" : ""}{Math.round(tsb[ti]!)}</b></>}
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} className="yearly-chart" role="img" aria-label="HRV, resting heart rate and training form per night">
        {/* Hard training days, across all panels */}
        {heavyIdx.map(({ i, kind }) => (
          <g key={nights[i].date}>
            <line x1={x(i)} y1={hrvTop} x2={x(i)} y2={tsbTop + tsbH} className="health-heavy-line" strokeDasharray="2 3" />
            <text x={x(i)} y={hrvTop - 8} textAnchor="middle" fontSize="9" className="chart-value">{HEAVY_SYMBOL[kind!]}</text>
          </g>
        ))}

        {axisLabels(hrvTop, hrvH, hLo, hHi, hrvY)}
        {bandPolys.map((pts, k) => <polygon key={k} points={pts} className="health-hrv-band" />)}
        {segments(hrv, x, hrvY).map((pts, k) => (
          <polyline key={k} points={pts} fill="none" className="health-hrv-line" strokeWidth="2" strokeLinejoin="round" />
        ))}
        {dots && hrv.map((v, i) => v !== null && (
          <circle key={i} cx={x(i)} cy={hrvY(v)} r="2.5"
            className={baseline[i] && (v < baseline[i]!.lo || v > baseline[i]!.hi) ? "health-hrv-dot health-hrv-dot--out" : "health-hrv-dot"} />
        ))}
        {hrvLast >= 0 && <text x={PAD.left + PLOT_W + 8} y={hrvY(hrv[hrvLast]!)} dominantBaseline="middle" fontSize="11" fontWeight="600" className="chart-value">HRV</text>}

        {axisLabels(rhrTop, rhrH, rLo, rHi, rhrY)}
        {segments(rhr, x, rhrY).map((pts, k) => (
          <polyline key={k} points={pts} fill="none" className="health-rhr-line" strokeWidth="2" strokeLinejoin="round" />
        ))}
        {ri >= 0 && <text x={PAD.left + PLOT_W + 8} y={rhrY(rhr[ri]!)} dominantBaseline="middle" fontSize="11" fontWeight="600" className="chart-value">RHR</text>}

        <text x={PAD.left - 8} y={tsbY(tsbAbs)} textAnchor="end" dominantBaseline="middle" fontSize="11" className="chart-label">+{tsbAbs}</text>
        <text x={PAD.left - 8} y={tsbZero} textAnchor="end" dominantBaseline="middle" fontSize="11" className="chart-label">0</text>
        <text x={PAD.left - 8} y={tsbY(-tsbAbs)} textAnchor="end" dominantBaseline="middle" fontSize="11" className="chart-label">−{tsbAbs}</text>
        {tsbSegs.map((pts, k) => {
          const xs = pts.split(" ").map((p) => p.split(",")[0]);
          const first = xs[0], last = xs[xs.length - 1];
          return <polygon key={`a${k}`} points={`${first},${tsbZero} ${pts} ${last},${tsbZero}`} className="load-tsb-area" />;
        })}
        {tsbSegs.map((pts, k) => (
          <polyline key={k} points={pts} fill="none" className="load-tsb-line" strokeWidth="1.5" strokeLinejoin="round" />
        ))}
        <line x1={PAD.left} y1={tsbZero} x2={PAD.left + PLOT_W} y2={tsbZero} className="chart-axis" />
        {ti >= 0 && <text x={PAD.left + PLOT_W + 8} y={tsbY(tsb[ti]!)} dominantBaseline="middle" fontSize="11" fontWeight="600" className="chart-value">Form</text>}

        <DateTicks nights={nights} x={x} y={tsbTop + tsbH} />

        {nights.map((d, i) => {
          const b = baseline[i], kind = heavy.get(d.date);
          return (
            <rect key={d.date} x={x(i) - slot / 2} y={hrvTop} width={slot} height={tsbTop + tsbH - hrvTop} fill="transparent">
              <title>{[
                `${fmtDay(d.date)}${kind ? ` — ${HEAVY_LABEL[kind]} the day before waking` : ""}`,
                `HRV ${d.hrv_avg ?? "—"} ms${b ? ` (norm ${Math.round(b.lo)}–${Math.round(b.hi)})` : ""}${d.hrv_status ? `, ${d.hrv_status.toLowerCase()}` : ""}`,
                `Resting HR ${d.resting_hr ?? "—"}`,
                tsb[i] !== null ? `Form ${tsb[i]! > 0 ? "+" : ""}${tsb[i]!.toFixed(1)}` : "",
              ].filter(Boolean).join("\n")}</title>
            </rect>
          );
        })}
      </svg>
      <div className="chart-legend">
        <span><i className="cum-swatch health-swatch-hrv" />HRV, ms</span>
        <span><i className="sleep-swatch health-swatch-band" />Personal norm (28-night mean ± 1 SD)</span>
        <span><i className="cum-swatch health-swatch-rhr" />Resting HR, bpm</span>
        <span><i className="cum-swatch load-swatch-tsb" />Form (TSB)</span>
        <span>▲ race · ● long run · ◆ intervals</span>
      </div>
    </>
  );
}
