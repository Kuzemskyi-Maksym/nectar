import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { emitPython, solutionValues, solve } from "../src/index";
import { EXAMPLES, example, model } from "./helpers";

const PYTHON = process.env["PYTHON"] ?? (process.platform === "win32" ? "python" : "python3");
const dir = mkdtempSync(join(tmpdir(), "nectar-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function both(text: string, name: string): { ts: unknown; py: unknown } {
  const { compiled, model: m } = model(text);
  const path = join(dir, `${name}.py`);
  writeFileSync(path, emitPython(m, compiled.checked));
  const py: unknown = JSON.parse(execFileSync(PYTHON, [path, "--json"], { encoding: "utf8" }));
  const s = solve(m);
  const ts = {
    problem: compiled.checked.name,
    objective: s.objective,
    feasible: s.feasible,
    broken: s.broken.map((b) => b.label),
    solution: solutionValues(compiled.checked, s.state),
  };
  return { ts, py };
}

describe("generated Python", () => {
  it.concurrent.each(EXAMPLES)("%s gives exactly the same solution", (file) => {
    // Fewer cycles than in the file: the random sequences match from the first step or not at all.
    const { ts, py } = both(example(file).replace(/cycles = \d+/, "cycles = 150"), file.replace(".nec", ""));
    expect(py).toEqual(ts);
  });

  it("covers the rest of the language", () => {
    const text = `problem Corner
set S = ["x", "y", "z"]
set N = 2..6
data w: (S, N) -> number = {("x", 2): 0.1, ("y", 3): 2.5, else: 1}
data rows: tuples<S, number> = [("x", 1.5), ("z", -2)]
data lambda: S -> bool = {"x": true, else: false}
decide f: S -> distinct N
decide o: permutation of N
decide yes: (S, N) -> bool
let spread = max(f) - min(f)
hard all (a, b) in pairs(S): f[a] < f[b] or lambda[a]
hard all i in 1..4: abs(o[i] - o[i + 1]) <= 3
hard all_different(f) and used(f) == 3
hard not (any s in S: f[s] == 4 implies lambda[s])
soft near weight 1.5: all (a, b) in path(o): a < b
soft sum s in S, n in N where yes[s, n] and n != f[s]: w[s, n] / n
minimize spread mod 4 + near + position(o, 5) * 0.1 + (sum (s, k) in rows: k * f[s]) + floor(sqrt(f["y"])) - ceil(min n in N where yes["x", n]: n / 2)
  + (if yes["y", 2] then 1 else -1) + max(1, f["z"] - 3) + penalty(-f["x"] >= -3) + sum(f)
solve with bees(colony = 16, limit = 20, cycles = 200, seed = 4)`;
    const { ts, py } = both(text, "corner");
    expect(py).toEqual(ts);
  });

  it("brute force agrees too", () => {
    const text = `set A = ["a", "b", "c"]\nset N = 1..4\ndecide f: A -> distinct N\ndecide g: A -> bool
maximize (sum x in A where g[x]: f[x]) - 2 * count x in A where g[x]\nsolve with brute`;
    const { ts, py } = both(text, "brute");
    expect(py).toEqual(ts);
  });
});
