import { NectarRuntimeError, type Diagnostic } from "../lang/diagnostics";
import type { CheckedProgram } from "../lang/checker";
import type { DecisionSymbol, SetSymbol } from "../lang/types";
import type { Model } from "../ir/ir";
import { BeeColony } from "./abc";
import { BruteForce, searchSpace } from "./brute";
import { Evaluator, type State } from "./eval";

export interface HistoryPoint {
  readonly cycle: number;
  /** Objective of the best candidate so far. */
  readonly objective: number;
  /** Hard-constraint breakage of that candidate; 0 means feasible. */
  readonly broken: number;
}

export interface TermReport {
  readonly label: string;
  readonly value: number;
}

export interface Solution {
  readonly objective: number;
  readonly feasible: boolean;
  /** True only when every candidate was tried. */
  readonly proven: boolean;
  /** Hard constraints that are still broken. */
  readonly broken: readonly TermReport[];
  /** Every soft constraint with its weighted penalty. */
  readonly soft: readonly TermReport[];
  /** Value index per decision cell. */
  readonly state: readonly (readonly number[])[];
  readonly history: readonly HistoryPoint[];
  readonly evaluations: number;
  readonly millis: number;
}

export interface Snapshot {
  /** From 0 to 1. */
  readonly progress: number;
  readonly history: readonly HistoryPoint[];
  readonly state: readonly (readonly number[])[];
}

const freeze = (model: Model, state: State): number[][] => state.map((cells, d) => Array.from(cells.subarray(0, model.decisions[d]?.length)));

/**
 * Run the solver the program asks for. Yields a snapshot now and then, so a caller can show
 * progress or stop early, and returns the solution. Throws NectarRuntimeError on a bad index etc.
 */
export function* solveSteps(model: Model, sliceMillis = 50): Generator<Snapshot, Solution> {
  const started = performance.now();
  const evaluator = new Evaluator(model);
  const history: HistoryPoint[] = [];
  let lastCost = Infinity;
  const record = (cycle: number, best: State, cost: number): void => {
    if (cost >= lastCost) return;
    lastCost = cost;
    const { objective, broken } = evaluator.score(best);
    history.push({ cycle, objective, broken });
  };

  let best: State;
  let evaluations: number;
  let end: number;
  const proven = model.solver.backend === "brute";
  let slice = performance.now();
  if (proven) {
    const total = searchSpace(model);
    if (total > model.solver.max) {
      throw new NectarRuntimeError(
        `brute force would need ${total < 1e15 ? total.toLocaleString("en-US") : total.toExponential(1)} candidates; the limit is ${model.solver.max.toLocaleString("en-US")}`,
        model.solver.span,
        "use `solve with bees(...)`, or raise the limit with `solve with brute(max = ...)`",
      );
    }
    const search: BruteForce = new BruteForce(model, evaluator, () => record(search.evaluations, search.best, search.bestCost));
    while (!search.run(2000)) {
      if (performance.now() - slice >= sliceMillis) {
        yield { progress: search.evaluations / total, history, state: freeze(model, search.best) };
        slice = performance.now();
      }
    }
    ({ best, evaluations } = search);
    end = search.evaluations;
  } else {
    const colony = new BeeColony(model, evaluator);
    record(0, colony.best, colony.bestCost);
    for (let c = 1; c <= colony.cycles; c++) {
      colony.cycle();
      record(c, colony.best, colony.bestCost);
      if (performance.now() - slice >= sliceMillis) {
        yield { progress: c / colony.cycles, history, state: freeze(model, colony.best) };
        slice = performance.now();
      }
    }
    ({ best, evaluations } = colony);
    end = colony.cycles;
  }

  const { objective, broken } = evaluator.score(best);
  history.push({ cycle: end, objective, broken });
  const terms = evaluator.terms(best);
  return {
    objective,
    feasible: broken === 0,
    proven,
    broken: model.hard.map((t, i) => ({ label: t.label, value: terms.hard[i] ?? 0 })).filter((t) => t.value !== 0),
    soft: model.soft.map((t, i) => ({ label: t.label, value: terms.soft[i] ?? 0 })),
    state: freeze(model, best),
    history,
    evaluations,
    millis: performance.now() - started,
  };
}

export function solve(model: Model): Solution {
  const steps = solveSteps(model, Infinity);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/** Name of a set member for output. */
export const memberName = (set: SetSymbol, index: number): string => set.labels?.[index] ?? String(set.lo + index);

/** Name of a decided value for output. */
export const valueName = (d: DecisionSymbol, value: number): string => (d.to ? memberName(d.to, value) : value ? "yes" : "no");

/** Name of the key belonging to a cell of a decision. */
export function keyName(d: DecisionSymbol, cell: number): string {
  if (d.shape === "permutation") return String(cell + 1);
  const parts: string[] = [];
  for (let i = d.from.length - 1; i >= 0; i--) {
    const set = d.from[i] as SetSymbol;
    parts.unshift(memberName(set, cell % set.size));
    cell = Math.floor(cell / set.size);
  }
  return parts.join(", ");
}

/** Plain-object form of a solution: decision name -> key -> value (or a list for a permutation). */
export function solutionValues(program: CheckedProgram, state: readonly (readonly number[])[]): Record<string, unknown> {
  const raw = (d: DecisionSymbol, v: number): string | number | boolean => (d.to ? (d.to.labels?.[v] ?? d.to.lo + v) : v === 1);
  return Object.fromEntries(
    program.decisions.map((d, i): [string, unknown] => {
      const cells = state[i] ?? [];
      if (d.shape === "permutation") return [d.name, cells.map((v) => raw(d, v))];
      return [d.name, Object.fromEntries(cells.map((v, c) => [keyName(d, c), raw(d, v)]))];
    }),
  );
}

export const runtimeDiagnostic = (error: unknown): Diagnostic => {
  if (error instanceof NectarRuntimeError) return error.toDiagnostic();
  throw error;
};
