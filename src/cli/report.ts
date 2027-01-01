import type { Compilation } from "../index";
import type { DecisionSymbol } from "../lang/types";
import { keyName, memberName, valueName, type Solution } from "../solve/solve";

/** Round for display without pretending to more precision than is useful. */
export const showNumber = (v: number): string => String(Math.round(v * 1e4) / 1e4);

function columns(rows: string[][]): string[] {
  const widths = (rows[0] ?? []).map((_, c) => Math.max(...rows.map((r) => r[c]?.length ?? 0)));
  return rows.map((r) => `  ${r.map((cell, c) => cell.padEnd(widths[c] ?? 0)).join("  ")}`.trimEnd());
}

function groups(d: DecisionSymbol, cells: readonly number[]): string[] {
  const byValue = new Map<number, string[]>();
  cells.forEach((v, c) => byValue.set(v, [...(byValue.get(v) ?? []), keyName(d, c)]));
  const values = [...byValue.keys()].sort((a, b) => a - b);
  return columns(values.map((v) => [`${valueName(d, v)}:`, (byValue.get(v) ?? []).join(", ")]));
}

function decisionLines(d: DecisionSymbol, cells: readonly number[], view: string | undefined): string[] {
  if (d.shape === "permutation") {
    const names = cells.map((v) => (d.to ? memberName(d.to, v) : ""));
    const lines: string[] = [];
    let line = " ";
    names.forEach((name, i) => {
      const piece = ` ${name}${i < names.length - 1 ? " ->" : ""}`;
      if (line.length + piece.length > 96) {
        lines.push(line);
        line = " ";
      }
      line += piece;
    });
    return [...lines, line];
  }
  if (view === "groups" || view === "graph") return groups(d, cells);
  const [rowSet, colSet] = d.from;
  if (d.from.length === 2 && rowSet && colSet && colSet.size <= 14) {
    const header = ["", ...Array.from({ length: colSet.size }, (_, c) => memberName(colSet, c))];
    const body = Array.from({ length: rowSet.size }, (_, r) => [
      memberName(rowSet, r),
      ...Array.from({ length: colSet.size }, (_, c) => valueName(d, cells[r * colSet.size + c] ?? 0)),
    ]);
    return columns([header, ...body]);
  }
  return columns(cells.map((v, c) => [keyName(d, c), valueName(d, v)]));
}

export function renderSolution({ checked, model }: Compilation, s: Solution): string {
  const out: string[] = [];
  const quality = !s.feasible
    ? "NO feasible solution found"
    : s.proven
      ? "proven optimal"
      : "feasible (best found; not proven optimal)";
  out.push(`${checked.name}: ${quality}`);
  if (checked.objective || s.soft.length > 0) out.push(`objective: ${showNumber(s.objective)} (${checked.objective?.sense ?? "minimize"})`);
  for (const t of s.broken) out.push(`broken: ${t.label}`);
  for (const t of s.soft) out.push(`soft ${t.label}: ${showNumber(t.value)}`);
  checked.decisions.forEach((d, i) => {
    const view = checked.shows.find((v) => v.target.text === d.name)?.view.text;
    out.push("", d.name, ...decisionLines(d, s.state[i] ?? [], view));
  });
  const solver = model?.solver.backend === "brute" ? "brute force" : `bees, seed ${model?.solver.seed}`;
  out.push("", `${s.evaluations.toLocaleString("en-US")} candidates in ${Math.round(s.millis)} ms (${solver})`);
  return out.join("\n");
}
