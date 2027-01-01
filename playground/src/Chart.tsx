import { useState, type PointerEvent } from "react";
import type { HistoryPoint } from "../../src/solve/solve";

const W = 560;
const H = 190;
const M = { left: 52, right: 16, top: 14, bottom: 34 };
const show = (v: number): string => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en-US") : String(Math.round(v * 100) / 100));

/** Round tick values covering lo..hi. */
function ticks(lo: number, hi: number): number[] {
  const raw = (hi - lo) / 3 || 1;
  const unit = 10 ** Math.floor(Math.log10(raw));
  const step = unit * ([1, 2, 5, 10].find((m) => m * unit >= raw) ?? 10);
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(v);
  return out;
}

interface Props {
  readonly history: readonly HistoryPoint[];
  /** What the x axis counts. */
  readonly unit: string;
}

/** Best objective so far, cycle by cycle. The x axis is logarithmic because progress slows down. */
export function ConvergenceChart({ history, unit }: Props) {
  const [hover, setHover] = useState<number | undefined>();
  const feasible = history.filter((p) => p.broken === 0);
  const end = history.at(-1)?.cycle ?? 1;
  const first = feasible[0];
  const last = feasible.at(-1);
  const x = (cycle: number): number => M.left + (Math.log10(cycle + 1) / Math.log10(Math.max(end, 1) + 1)) * (W - M.left - M.right);
  const values = feasible.map((p) => p.objective);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pad = hi > lo ? (hi - lo) * 0.08 : Math.max(1, Math.abs(lo) * 0.1);
  const y = (v: number): number => H - M.bottom - ((v - lo + pad) / (hi - lo + 2 * pad)) * (H - M.top - M.bottom);
  if (!first || !last) {
    return <p className="quiet">No candidate has satisfied every hard constraint yet, so there is no progress to draw.</p>;
  }

  const path = feasible.map((p, i) => (i === 0 ? `M${x(p.cycle)} ${y(p.objective)}` : `H${x(p.cycle)}V${y(p.objective)}`)).join("");
  const decades = [0, 9, 99, 999, 9999, 99999, 999999].filter((c) => c < end).map((c) => (c === 0 ? 0 : c + 1));
  const at = hover === undefined ? undefined : feasible.findLast((p) => p.cycle <= hover);
  const move = (e: PointerEvent<SVGSVGElement>): void => {
    const box = e.currentTarget.getBoundingClientRect();
    const part = (((e.clientX - box.left) / box.width) * W - M.left) / (W - M.left - M.right);
    setHover(Math.round((Math.max(end, 1) + 1) ** Math.min(1, Math.max(0, part)) - 1));
  };
  return (
    <figure className="chart">
      <figcaption>
        Best objective so far, by {unit}
        <output>{hover !== undefined ? (at ? `${unit} ${hover.toLocaleString("en-US")}: ${show(at.objective)}` : `${unit} ${hover}: not feasible yet`) : ""}</output>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Best objective fell or rose from ${show(first.objective)} to ${show(last.objective)} after ${end} ${unit}s.`} onPointerMove={move} onPointerLeave={() => setHover(undefined)}>
        {ticks(lo - pad * 0.5, hi + pad * 0.5).map((v) => (
          <g key={v}>
            <line className="grid" x1={M.left} x2={W - M.right} y1={y(v)} y2={y(v)} />
            <text x={M.left - 8} y={y(v)} dy="0.32em" textAnchor="end">{show(v)}</text>
          </g>
        ))}
        {decades.map((c) => (
          <text key={c} x={x(c)} y={H - M.bottom + 18} textAnchor="middle">{c.toLocaleString("en-US")}</text>
        ))}
        {first.cycle > 0 && (
          <g>
            <rect className="infeasible" x={M.left} y={M.top} width={x(first.cycle) - M.left} height={H - M.top - M.bottom} />
            {x(first.cycle) - M.left > 110 && <text x={M.left + 8} y={M.top + 16}>hard rules still broken</text>}
          </g>
        )}
        <path className="line" d={path} />
        {hover !== undefined && <line className="cross" x1={x(hover)} x2={x(hover)} y1={M.top} y2={H - M.bottom} />}
        {at && hover !== undefined && <circle className="dot" cx={x(hover)} cy={y(at.objective)} r={4.5} />}
        {hover === undefined && <circle className="dot" cx={x(last.cycle)} cy={y(last.objective)} r={4.5} />}
      </svg>
    </figure>
  );
}
