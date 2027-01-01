import type { BinOp, Decision, IR, Loop, Table } from "./ir";

export interface Interval {
  readonly lo: number;
  readonly hi: number;
  /** Is every value in the interval known to be whole? */
  readonly int: boolean;
}

const ANY: Interval = { lo: -Infinity, hi: Infinity, int: false };
const FLAG: Interval = { lo: 0, hi: 1, int: true };

/**
 * Interval analysis over the IR. It proves most index checks unnecessary and gives the spread of
 * the objective, from which the hard-constraint penalty is derived.
 */
export class Bounds {
  private readonly slots = new Map<number, Interval>();
  private readonly tableCache = new Map<string, Interval>();

  constructor(
    private readonly decisions: readonly Decision[],
    private readonly tables: readonly Table[],
  ) {}

  /** Record what a loop's variables can be. Returns the largest possible number of steps. */
  enter(loop: Loop): number {
    switch (loop.k) {
      case "range": {
        const lo = this.of(loop.lo);
        const hi = this.of(loop.hi);
        this.slots.set(loop.slot, { lo: lo.lo, hi: Math.max(lo.lo, hi.hi), int: lo.int });
        return Math.max(0, Math.floor(hi.hi - lo.lo) + 1);
      }
      case "rows": {
        const table = this.tables[loop.t] as Table;
        loop.slots.forEach((slot, i) => this.slots.set(slot, this.column(loop.t, i)));
        return table.cells.length / table.stride;
      }
      case "pairs":
        for (const slot of loop.slots) this.slots.set(slot, { lo: loop.lo, hi: loop.lo + loop.size - 1, int: true });
        return (loop.size * (loop.size - 1)) / 2;
      case "legs": {
        const d = this.decisions[loop.d] as Decision;
        for (const slot of loop.slots) this.slots.set(slot, this.values(loop.d));
        return d.length;
      }
    }
  }

  of(e: IR): Interval {
    switch (e.k) {
      case "num":
        return { lo: e.v, hi: e.v, int: Number.isInteger(e.v) };
      case "local":
        return this.slots.get(e.slot) ?? ANY;
      case "cell":
        return this.values(e.d);
      case "table":
        return this.column(e.t, e.offset);
      case "check": {
        const a = this.of(e.a);
        return { lo: Math.max(a.lo, e.lo), hi: Math.min(a.hi, e.hi), int: true };
      }
      case "position":
        return { lo: 1, hi: this.decisions[e.d]?.length ?? 1, int: true };
      case "used":
        return { lo: 1, hi: this.decisions[e.d]?.length ?? 1, int: true };
      case "un":
        return this.unary(e.op, this.of(e.a));
      case "if":
        return hull(this.of(e.a), this.of(e.b));
      case "bin":
        return this.binary(e.op, this.of(e.a), this.of(e.b));
      case "fold": {
        let steps = 1;
        for (const loop of e.loops) steps *= this.enter(loop);
        const body = this.of(e.body);
        if (e.op === "all" || e.op === "any") return FLAG;
        // An empty fold is 0, so 0 is always possible.
        if (e.op !== "sum") return hull(body, { lo: 0, hi: 0, int: true });
        return { lo: steps === 0 ? 0 : Math.min(0, steps * body.lo), hi: steps === 0 ? 0 : Math.max(0, steps * body.hi), int: body.int };
      }
    }
  }

  private values(d: number): Interval {
    const decision = this.decisions[d] as Decision;
    return { lo: decision.offset, hi: decision.offset + decision.size - 1, int: true };
  }

  private column(t: number, offset: number): Interval {
    const key = `${t}:${offset}`;
    let found = this.tableCache.get(key);
    if (!found) {
      const table = this.tables[t] as Table;
      let lo = Infinity;
      let hi = -Infinity;
      let int = true;
      for (let i = offset; i < table.cells.length; i += table.stride) {
        const v = table.cells[i] ?? 0;
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
        int &&= Number.isInteger(v);
      }
      found = lo > hi ? { lo: 0, hi: 0, int: true } : { lo, hi, int };
      this.tableCache.set(key, found);
    }
    return found;
  }

  private unary(op: string, a: Interval): Interval {
    switch (op) {
      case "-":
        return { lo: -a.hi, hi: -a.lo, int: a.int };
      case "abs":
        return { lo: a.lo <= 0 && a.hi >= 0 ? 0 : Math.min(Math.abs(a.lo), Math.abs(a.hi)), hi: Math.max(Math.abs(a.lo), Math.abs(a.hi)), int: a.int };
      case "floor":
        return { lo: Math.floor(a.lo), hi: Math.floor(a.hi), int: true };
      case "ceil":
        return { lo: Math.ceil(a.lo), hi: Math.ceil(a.hi), int: true };
      case "sqrt":
        return { lo: Math.sqrt(Math.max(0, a.lo)), hi: Math.sqrt(Math.max(0, a.hi)), int: false };
      default:
        return FLAG;
    }
  }

  private binary(op: BinOp, a: Interval, b: Interval): Interval {
    const int = a.int && b.int;
    switch (op) {
      case "+":
        return { lo: a.lo + b.lo, hi: a.hi + b.hi, int };
      case "-":
        return { lo: a.lo - b.hi, hi: a.hi - b.lo, int };
      case "*":
        return corners(a, b, (x, y) => (x === 0 || y === 0 ? 0 : x * y), int);
      case "/":
        return b.lo <= 0 && b.hi >= 0 ? ANY : corners(a, b, (x, y) => x / y, false);
      case "mod":
        return b.lo > 0 ? { lo: 0, hi: b.hi, int } : ANY;
      case "min":
        return { lo: Math.min(a.lo, b.lo), hi: Math.min(a.hi, b.hi), int };
      case "max":
        return { lo: Math.max(a.lo, b.lo), hi: Math.max(a.hi, b.hi), int };
      case "gap<=":
      case "gap<":
      case "gap==":
        return { lo: 0, hi: 1 + Math.max(Math.abs(a.hi - b.lo), Math.abs(b.hi - a.lo)), int };
      default:
        return FLAG;
    }
  }
}

const hull = (a: Interval, b: Interval): Interval => ({ lo: Math.min(a.lo, b.lo), hi: Math.max(a.hi, b.hi), int: a.int && b.int });

function corners(a: Interval, b: Interval, f: (x: number, y: number) => number, int: boolean): Interval {
  const values = [f(a.lo, b.lo), f(a.lo, b.hi), f(a.hi, b.lo), f(a.hi, b.hi)];
  return { lo: Math.min(...values), hi: Math.max(...values), int };
}
