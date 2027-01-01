import type { Decision, Model } from "../ir/ir";
import { Evaluator, type State } from "./eval";
import { Rng } from "./rng";

/**
 * Artificial Bee Colony for discrete problems, written from the published description:
 *
 *   D. Karaboga, "An idea based on honey bee swarm for numerical optimization",
 *   Technical Report TR06, Erciyes University, 2005.
 *
 * The three phases are Karaboga's. Two things are adapted to discrete problems:
 *  - a neighbour is made by a small change that suits the encoding (see `neighbour`);
 *  - costs are shifted and scaled before the fitness formula 1 / (1 + cost), because with large
 *    penalties the raw formula would give every food source the same fitness.
 *
 * src/python/runtime.ts holds a Python version that mirrors this file step by step, including the order of random draws.
 * A change here needs the same change there; tests/python.test.ts compares the two.
 */

export interface Progress {
  readonly cycle: number;
  readonly cycles: number;
  readonly bestCost: number;
  readonly best: State;
}

interface Source {
  state: State;
  cost: number;
  /** Failed attempts to improve this source since its last success. */
  trials: number;
}

const clone = (state: State): State => state.map((cells) => cells.slice());

export class BeeColony {
  readonly cycles: number;
  readonly limit: number;
  evaluations = 0;
  best: State;
  bestCost: number;

  private readonly rng: Rng;
  private readonly evaluator: Evaluator;
  private readonly decisions: readonly Decision[];
  private readonly cells: number;
  private readonly sources: Source[] = [];

  constructor(model: Model, evaluator = new Evaluator(model)) {
    const { colony, limit, cycles, seed } = model.solver;
    this.rng = new Rng(seed);
    this.evaluator = evaluator;
    this.decisions = model.decisions;
    this.cells = model.decisions.reduce((n, d) => n + d.length, 0);
    this.cycles = cycles;
    // Half the colony are employed bees, one per food source; the other half are onlookers.
    const count = Math.max(2, Math.floor(colony / 2));
    // Without an explicit limit, use sources * dimensions, the usual choice in the literature.
    this.limit = limit ?? count * this.cells;
    for (let i = 0; i < count; i++) this.sources.push(this.scout());
    const first = this.sources[0] as Source;
    this.best = clone(first.state);
    this.bestCost = first.cost;
    for (const s of this.sources) this.remember(s);
  }

  /** One full cycle: employed bees, onlookers, then at most one scout. */
  cycle(): void {
    const { sources, rng } = this;
    for (let i = 0; i < sources.length; i++) this.forage(i);

    const fitness = this.fitness();
    const total = fitness.reduce((a, b) => a + b, 0);
    for (let n = 0; n < sources.length; n++) {
      let pick = rng.next() * total;
      let i = 0;
      while (i < sources.length - 1 && pick >= (fitness[i] as number)) pick -= fitness[i++] as number;
      this.forage(i);
    }

    let worn = 0;
    for (let i = 1; i < sources.length; i++) {
      if ((sources[i] as Source).trials > (sources[worn] as Source).trials) worn = i;
    }
    if ((sources[worn] as Source).trials > this.limit) {
      const fresh = this.scout();
      sources[worn] = fresh;
      this.remember(fresh);
    }
  }

  private remember(s: Source): void {
    if (s.cost < this.bestCost) {
      this.bestCost = s.cost;
      this.best = clone(s.state);
    }
  }

  private evaluate(state: State): number {
    this.evaluations++;
    return this.evaluator.cost(state);
  }

  /** A random new food source. */
  private scout(): Source {
    const { rng } = this;
    const state = this.decisions.map((d) => {
      if (d.encoding === "assign") return Int32Array.from({ length: d.length }, () => rng.int(d.size));
      const order = Int32Array.from({ length: d.size }, (_, i) => i);
      for (let i = d.size - 1; i > 0; i--) swap(order, i, rng.int(i + 1));
      return order;
    });
    return { state, cost: this.evaluate(state), trials: 0 };
  }

  /** Fitness per source: 1 for the best, 1/2 for an average one, towards 0 for bad ones. */
  private fitness(): number[] {
    let low = Infinity;
    let sum = 0;
    for (const s of this.sources) {
      low = Math.min(low, s.cost);
      sum += s.cost;
    }
    const scale = sum / this.sources.length - low;
    return this.sources.map((s) => (scale > 0 ? 1 / (1 + (s.cost - low) / scale) : 1));
  }

  /** Try a neighbour of source i and keep it if it is no worse. Only real progress resets the counter. */
  private forage(i: number): void {
    const source = this.sources[i] as Source;
    let other = this.rng.int(this.sources.length - 1);
    if (other >= i) other++;
    const candidate = this.neighbour(source.state, (this.sources[other] as Source).state);
    const cost = this.evaluate(candidate);
    if (cost < source.cost) source.trials = 0;
    else source.trials++;
    if (cost <= source.cost) {
      source.state = candidate;
      source.cost = cost;
      this.remember(source);
    }
  }

  private neighbour(state: State, partner: State): State {
    const { rng } = this;
    const next = state.slice();
    // Usually one change; sometimes two or three, to step out of small dead ends.
    let moves = 1;
    while (moves < 3 && rng.next() < 0.3) moves++;
    for (let m = 0; m < moves; m++) {
      let j = rng.int(this.cells);
      let d = 0;
      while (j >= (this.decisions[d] as Decision).length) j -= (this.decisions[d++] as Decision).length;
      const decision = this.decisions[d] as Decision;
      if (next[d] === state[d]) next[d] = (state[d] as Int32Array).slice();
      const cells = next[d] as Int32Array;
      if (decision.encoding === "assign") this.moveAssign(decision, cells, partner[d] as Int32Array, j);
      else this.moveOrder(decision, cells, partner[d] as Int32Array, j);
    }
    return next;
  }

  private moveAssign(d: Decision, x: Int32Array, partner: Int32Array, j: number): void {
    const { rng } = this;
    const old = x[j] as number;
    const theirs = partner[j] as number;
    const r = rng.next();
    if (d.size < 2) return;
    if (r < 0.25) {
      if (d.numeric) {
        // Karaboga's update v = x + phi * (x - x_k), rounded and clamped to the domain.
        const phi = 2 * rng.next() - 1;
        x[j] = Math.min(d.size - 1, Math.max(0, Math.floor(old + phi * (old - theirs) + 0.5)));
      } else x[j] = theirs;
    } else if (r < 0.5) {
      const k = rng.int(d.length);
      x[j] = x[k] as number;
      x[k] = old;
    }
    // A change that changed nothing becomes a random new value.
    if (x[j] === old) x[j] = (old + 1 + rng.int(d.size - 1)) % d.size;
  }

  private moveOrder(d: Decision, x: Int32Array, partner: Int32Array, j: number): void {
    const { rng } = this;
    const r = rng.next();
    if (d.size < 2) return;
    let k = rng.int(d.size - 1);
    if (k >= j) k++;
    if (r < 0.2) {
      // Take over the partner's choice for this place.
      const p = x.indexOf(partner[j] as number);
      swap(x, j, p === j ? k : p);
    } else if (r < 0.5 || d.length < d.size) {
      swap(x, j, k);
    } else if (r < 0.8) {
      // Reverse a stretch, which is the 2-opt move for tours.
      for (let a = Math.min(j, k), b = Math.max(j, k); a < b; a++, b--) swap(x, a, b);
    } else {
      // Take one entry out and insert it elsewhere.
      const v = x[j] as number;
      const step = j < k ? 1 : -1;
      for (let i = j; i !== k; i += step) x[i] = x[i + step] as number;
      x[k] = v;
    }
  }
}

function swap(x: Int32Array, a: number, b: number): void {
  const t = x[a] as number;
  x[a] = x[b] as number;
  x[b] = t;
}
