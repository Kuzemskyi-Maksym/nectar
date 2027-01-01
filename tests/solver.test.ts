import { describe, expect, it } from "vitest";
import { solutionValues, solve } from "../src/index";
import { BruteForce } from "../src/solve/brute";
import { Evaluator } from "../src/solve/eval";
import { EXAMPLES, example, model } from "./helpers";

/** Smallest cost over all candidates, and the cost the bees reach on the same model. */
function compare(text: string): { bees: number; optimum: number } {
  const m = model(text).model;
  const referee = new BruteForce(m);
  referee.run();
  const evaluator = new Evaluator(m);
  const found = solve({ ...m, solver: { ...m.solver, backend: "bees" } });
  const state = m.decisions.map((d, i) => {
    const cells = [...(found.state[i] ?? [])];
    for (let v = 0; cells.length < d.size && d.encoding === "order"; v++) if (!cells.includes(v)) cells.push(v);
    return Int32Array.from(cells);
  });
  return { bees: evaluator.cost(state), optimum: referee.bestCost };
}

describe("language semantics", () => {
  const value = (expression: string, prelude = ""): number =>
    solve(model(`set One = 1..1\ndecide d: One -> One\n${prelude}\nminimize ${expression} + 0 * d[1]\nsolve with brute`).model).objective;

  it.each([
    ["7 mod 3 + (-7) mod 3", 3],
    ["if 1 < 2 and not (2 < 1) then 5 else 6", 5],
    ["penalty(0.1 + 0.2 == 0.3)", 1],
    ["sum i in 1..4 where i != 2: i * i", 26],
    ["sum i in 1..3, j in i..3: 1", 6],
    ["max i in 1..0: i", 0],
    ["min i in 2..5: i * i", 4],
    ["count i in 1..9 where i mod 3 == 0", 3],
    ["penalty(all i in 1..3: i < 3) + 2 * penalty(any i in 1..3: i == 3)", 2],
    ["min(4, 2, 3) + max(4, 9) + abs(-1) + floor(2.7) + ceil(2.1) + sqrt(16)", 21],
    ["penalty(false implies false) + penalty(true implies false)", 1],
    ["sum (a, b) in pairs(S): a * b", 11],
    ["sum (a, b, n) in t: (n + penalty(a == b))", 8],
    ["sum(w) + max(w) + size(S) + w[2]", 24],
    ["distance(p, q[1])", 5],
  ])("%s = %d", (expression, expected) => {
    const prelude =
      "set S = 1..3\ndata w: S -> number = {1: 3, 2: 4, else: 5}\ndata t: tuples<S, S, number> = [(1, 1, 3), (1, 2, 4)]\ndata p: (number, number) = (0, 0)\ndata q: S -> (number, number) = {1: (3, 4), else: (0, 0)}";
    expect(value(expression, prelude)).toBe(expected);
  });

  const BASE = 'set P = ["a", "b", "c"]\nset N = 1..3\ndecide f: P -> N\n';
  it("adds a soft constraint exactly once, mentioned or not", () => {
    const soft = 'soft s weight 2: f["a"] == 9 - 6 - f["a"] * 0 + 5\n';
    expect(solve(model(`${BASE}${soft}minimize 10 + s\nsolve with brute`).model).objective).toBe(12);
    expect(solve(model(`${BASE}${soft}minimize 10\nsolve with brute`).model).objective).toBe(12);
    expect(solve(model(`${BASE}${soft}maximize 10\nsolve with brute`).model).objective).toBe(8);
  });

  it("counts one penalty per broken instance of a soft `all`", () => {
    const text = `${BASE}hard all p in P: f[p] == 1\nsoft weight 5: all p in P: f[p] != 1\nsolve with brute`;
    expect(solve(model(text).model).objective).toBe(15);
  });

  it("prefers any feasible solution over every infeasible one", () => {
    const text = `${BASE}hard f["a"] == 3\nminimize 100000 * f["a"]\nsolve with brute`;
    const s = solve(model(text).model);
    expect([s.feasible, s.objective]).toEqual([true, 300000]);
  });

  it("says so when the constraints contradict each other", () => {
    const s = solve(model(`${BASE}hard low: f["a"] < 2\nhard high: f["a"] > 2\nsolve with brute`).model);
    expect(s.feasible).toBe(false);
    expect(s.broken).toHaveLength(1);
  });

  it("keeps `distinct` and `permutation` decisions free of repeats", () => {
    const text = 'set P = ["a", "b", "c"]\nset N = 1..6\ndecide f: P -> distinct N\ndecide o: permutation of P\nminimize sum(f) + 3 * position(o, "b")';
    const { compiled, model: m } = model(text);
    const s = solve(m);
    expect(s.objective).toBe(9);
    const values = solutionValues(compiled.checked, s.state) as { f: Record<string, number>; o: string[] };
    expect(Object.values(values.f).sort()).toEqual([1, 2, 3]);
    expect(values.o[0]).toBe("b");
  });
});

describe("bee colony", () => {
  it("gives the same answer for the same seed", () => {
    const m = model(example("dorm.nec")).model;
    const strip = (s: ReturnType<typeof solve>): unknown => ({ ...s, millis: 0 });
    expect(strip(solve(m))).toEqual(strip(solve(m)));
  });

  it("finds the optimum of 40 random assignment problems", () => {
    let seed = 99;
    const rnd = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 40; i++) {
      const cost = Array.from({ length: 20 }, (_, c) => `(${1 + Math.floor(c / 4)}, ${1 + (c % 4)}): ${rnd(50)}`).join(", ");
      const clash = Array.from({ length: 4 }, () => `(${1 + rnd(4)}, 5)`).join(", ");
      const text = `set J = 1..5\nset M = 1..4\ndata cost: (J, M) -> number = {${cost}}\ndata clash: pairs<J> = [${clash}]
decide on: J -> M\nhard all (a, b) in clash: on[a] != on[b]\nsoft weight 7: all m in M: (count j in J where on[j] == m) <= 2
minimize sum j in J: cost[j, on[j]]\nsolve with bees(colony = 20, cycles = 300, seed = ${i})`;
      const { bees, optimum } = compare(text);
      expect(bees, text).toBeCloseTo(optimum, 9);
    }
  });

  it("finds the shortest of all round trips through 7 random points", () => {
    let seed = 5;
    const rnd = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 10; i++) {
      const at = Array.from({ length: 7 }, (_, c) => `${c + 1}: (${rnd(100)}, ${rnd(100)})`).join(", ");
      const text = `set C = 1..7\ndata at: C -> (number, number) = {${at}}\ndecide t: permutation of C
minimize sum (a, b) in cycle(t): distance(at[a], at[b])\nsolve with bees(colony = 20, cycles = 300, seed = ${i})`;
      const { bees, optimum } = compare(text);
      expect(bees).toBeCloseTo(optimum, 9);
    }
  });
});

describe("examples", () => {
  it.each(EXAMPLES)("%s compiles cleanly and is solved", (file) => {
    const { compiled, model: m } = model(example(file));
    expect(compiled.diagnostics).toEqual([]);
    expect(solve(m).feasible).toBe(true);
  });

  // These recompute the answer without any Nectar evaluation code.
  it("exams: independent check of the schedule", () => {
    const { compiled, model: m } = model(example("exams.nec"));
    const s = solve(m);
    const { day } = solutionValues(compiled.checked, s.state) as { day: Record<string, number> };
    const conflicts = [["Math", "Physics"], ["Math", "Programming"], ["Physics", "English"], ["Programming", "Databases"], ["Statistics", "Math"], ["Statistics", "Databases"], ["History", "English"], ["Databases", "English"]] as const;
    const gap = ([a, b]: readonly [string, string]): number => Math.abs((day[a] ?? 0) - (day[b] ?? 0));
    expect(conflicts.every((c) => gap(c) > 0)).toBe(true);
    expect(s.objective).toBe(Math.max(...Object.values(day)) + 2 * conflicts.filter((c) => gap(c) < 2).length);
  });

  it("knapsack: dynamic programming agrees that the packing is optimal", () => {
    const weight = [60, 25, 40, 20, 15, 25, 15, 50, 10, 8, 6, 30, 22, 2, 35, 9];
    const value = [50, 22, 45, 12, 15, 8, 24, 48, 30, 6, 14, 20, 10, 16, 9, 7];
    const best = new Array<number>(201).fill(0);
    weight.forEach((w, i) => {
      for (let c = 200; c >= w; c--) best[c] = Math.max(best[c] ?? 0, (best[c - w] ?? 0) + (value[i] ?? 0));
    });
    // The extra rule "a stove needs food" is satisfied by this optimum, so the plain DP bound applies.
    expect(solve(model(example("knapsack.nec")).model).objective).toBe(best[200]);
  });
});
