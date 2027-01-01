import type { Decision, Model } from "../ir/ir";
import { Evaluator, type State } from "./eval";

/** Number of candidate solutions. May be Infinity for large problems. */
export function searchSpace(model: Model): number {
  let total = 1;
  for (const d of model.decisions) {
    // An ordering picks `length` different values one after another; an assignment picks freely.
    for (let i = 0; i < d.length; i++) total *= d.encoding === "assign" ? d.size : d.size - i;
  }
  return total;
}

/**
 * Try every candidate. The result is a proven optimum, which makes this the referee for the
 * bee colony in the tests. Ties go to the first candidate in lexicographic order.
 */
export class BruteForce {
  readonly total: number;
  evaluations = 0;
  best: State;
  bestCost = Infinity;

  private readonly evaluator: Evaluator;
  private readonly places: { d: number; cell: number }[] = [];
  private readonly state: State;

  constructor(
    private readonly model: Model,
    evaluator = new Evaluator(model),
    /** Called whenever a better candidate turns up. */
    private readonly onBest: () => void = () => undefined,
  ) {
    this.evaluator = evaluator;
    this.total = searchSpace(model);
    this.state = model.decisions.map((d) => Int32Array.from({ length: d.encoding === "assign" ? d.length : d.size }, (_, i) => (d.encoding === "assign" ? 0 : i)));
    this.best = this.state.map((c) => c.slice());
    model.decisions.forEach((d, i) => {
      for (let cell = 0; cell < d.length; cell++) this.places.push({ d: i, cell });
    });
  }

  /** Evaluate up to `budget` more candidates. Returns true when all have been tried. */
  run(budget = Infinity): boolean {
    const stop = this.evaluations + budget;
    while (this.evaluations < stop) {
      const cost = this.evaluator.cost(this.state);
      this.evaluations++;
      if (cost < this.bestCost) {
        this.bestCost = cost;
        this.best = this.state.map((c) => c.slice());
        this.onBest();
      }
      if (!this.advance()) return true;
    }
    return false;
  }

  /** Step to the next candidate, like an odometer whose last wheel turns fastest. */
  private advance(): boolean {
    for (let p = this.places.length - 1; p >= 0; p--) {
      const { d, cell } = this.places[p] as { d: number; cell: number };
      const decision = this.model.decisions[d] as Decision;
      const cells = this.state[d] as Int32Array;
      const value = cells[cell] as number;
      if (decision.encoding === "assign") {
        if (value + 1 < decision.size) {
          cells[cell] = value + 1;
          return true;
        }
        cells[cell] = 0;
        continue;
      }
      // The unused tail is kept sorted; take the next larger value from it, if there is one.
      let next = cell + 1;
      while (next < cells.length && (cells[next] as number) < value) next++;
      if (next < cells.length) {
        cells[cell] = cells[next] as number;
        cells[next] = value;
        return true;
      }
      cells.copyWithin(cell, cell + 1);
      cells[cells.length - 1] = value;
    }
    return false;
  }
}
