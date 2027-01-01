/**
 * Produces every number quoted in the README: `npm run bench` (add --write to save docs/benchmarks.md).
 *
 * For each example the bees run with 20 different seeds and the settings from the file. The true
 * optimum comes from an independent exact method: brute force where the search space allows it,
 * otherwise Held-Karp dynamic programming (for the 20-city tour).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { compile, searchSpace, solve, type Model } from "../src/index";
import { BruteForce } from "../src/solve/brute";

const SEEDS = 20;
const FILES = ["exams", "knapsack", "coloring", "dorm", "tsp"];

/** Length of the shortest round trip through all points, by dynamic programming over subsets. */
function heldKarp(points: readonly (readonly [number, number])[]): number {
  const n = points.length - 1; // the last point is the fixed start
  const dist = points.map(([ax, ay]) => points.map(([bx, by]) => Math.hypot(ax - bx, ay - by)));
  const d = (a: number, b: number): number => dist[a]?.[b] ?? 0;
  const best = new Float64Array((1 << n) * n).fill(Infinity);
  for (let i = 0; i < n; i++) best[(1 << i) * n + i] = d(n, i);
  for (let set = 1; set < 1 << n; set++) {
    for (let last = 0; last < n; last++) {
      const here = best[set * n + last] as number;
      if (here === Infinity) continue;
      for (let next = 0; next < n; next++) {
        if (set & (1 << next)) continue;
        const at = (set | (1 << next)) * n + next;
        const length = here + d(last, next);
        if (length < (best[at] as number)) best[at] = length;
      }
    }
  }
  let shortest = Infinity;
  for (let last = 0; last < n; last++) shortest = Math.min(shortest, (best[((1 << n) - 1) * n + last] as number) + d(last, n));
  return shortest;
}

function exact(name: string, model: Model): { value: number; method: string } {
  if (name === "tsp") {
    const cells = model.tables.find((t) => t.name === "at")?.cells ?? [];
    const points = Array.from({ length: cells.length / 2 }, (_, i) => [cells[2 * i] ?? 0, cells[2 * i + 1] ?? 0] as const);
    return { value: heldKarp(points), method: "Held-Karp" };
  }
  const search = new BruteForce(model);
  search.run();
  return { value: search.bestCost * model.sense, method: "brute force" };
}

const num = (v: number): string => String(Math.round(v * 100) / 100);
const big = (v: number): string => {
  if (v < 1e7) return v.toLocaleString("en-US");
  const [mantissa, exponent] = v.toExponential(1).split("e+");
  return `${mantissa} × 10^${exponent}`;
};

const rows: string[] = [];
for (const name of FILES) {
  const { model } = compile(readFileSync(`examples/${name}.nec`, "utf8"));
  if (!model) throw new Error(`${name} does not compile`);
  solve(model); // warm-up, so the JIT is not part of the measurement
  const runs = Array.from({ length: SEEDS }, (_, i) => solve({ ...model, solver: { ...model.solver, seed: i + 1 } }));
  const optimum = exact(name, model);
  const sign = model.sense;
  const feasible = runs.filter((r) => r.feasible);
  const values = feasible.map((r) => r.objective).sort((a, b) => sign * (a - b));
  const hits = values.filter((v) => Math.abs(v - optimum.value) < 1e-6).length;
  const times = runs.map((r) => r.millis).sort((a, b) => a - b);
  rows.push(
    `| \`${name}.nec\` | ${big(searchSpace(model))} | ${runs[0]?.evaluations.toLocaleString("en-US")} | ${num(optimum.value)} (${optimum.method}) | ${num(values[0] ?? NaN)} | ${num(values.at(-1) ?? NaN)} | ${hits} / ${SEEDS} | ${Math.round(times[SEEDS / 2] ?? 0)} ms |`,
  );
  console.error(`${name} done`);
}
const table = [
  "| Example | Possible solutions | Tried by the bees | True optimum (method) | Best seed | Worst seed | Optimum found | Median time |",
  "|---|--:|--:|--:|--:|--:|--:|--:|",
  ...rows,
  "",
  `Measured with \`npm run bench\`: seeds 1 to ${SEEDS}, single thread, Node ${process.version}, ${cpus()[0]?.model.trim()}.`,
].join("\n");
console.log(table);
if (process.argv.includes("--write")) writeFileSync("docs/benchmarks.md", `# Benchmark results\n\n${table}\n`);
