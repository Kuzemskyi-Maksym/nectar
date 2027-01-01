import { NectarRuntimeError } from "../lang/diagnostics";
import type { Span } from "../lang/source";
import { EPS, type FoldOp, type IR, type Loop, type Model } from "../ir/ir";

/** One candidate solution: an array of value indices per decision. */
export type State = Int32Array[];

interface Env {
  state: State;
  readonly locals: Float64Array;
}

type Code = (env: Env) => number;
/** Runs `step` for each binding of the loop variables until it returns false; returns false if stopped. */
type Visit = (env: Env, step: () => boolean) => boolean;

export const floorMod = (a: number, b: number): number => a - b * Math.floor(a / b);

/** Translate IR into nested closures. This is several times faster than walking the tree. */
function compile(e: IR, model: Model): Code {
  const go = (x: IR): Code => compile(x, model);
  switch (e.k) {
    case "num": {
      const { v } = e;
      return () => v;
    }
    case "local": {
      const { slot } = e;
      return (env) => env.locals[slot] as number;
    }
    case "cell": {
      const { d } = e;
      const at = go(e.at);
      const offset = model.decisions[d]?.offset ?? 0;
      return (env) => ((env.state[d] as Int32Array)[at(env)] as number) + offset;
    }
    case "table": {
      const { stride, offset } = e;
      const cells = Float64Array.from(model.tables[e.t]?.cells ?? []);
      const at = go(e.at);
      if (stride === 1) return (env) => cells[at(env)] as number;
      return (env) => cells[at(env) * stride + offset] as number;
    }
    case "bin":
      return binary(e.op, go(e.a), go(e.b), e.span);
    case "un": {
      const a = go(e.a);
      switch (e.op) {
        case "-":
          return (env) => -a(env);
        case "not":
          return (env) => 1 - a(env);
        case "abs":
          return (env) => Math.abs(a(env));
        case "floor":
          return (env) => Math.floor(a(env));
        case "ceil":
          return (env) => Math.ceil(a(env));
        case "sqrt":
          return (env) => Math.sqrt(Math.max(0, a(env)));
      }
      break;
    }
    case "if": {
      const c = go(e.c);
      const a = go(e.a);
      const b = go(e.b);
      return (env) => (c(env) !== 0 ? a(env) : b(env));
    }
    case "check": {
      const a = go(e.a);
      const { lo, hi, what, span } = e;
      return (env) => {
        const v = a(env);
        if (v >= lo && v <= hi && Number.isInteger(v)) return v;
        throw new NectarRuntimeError(`index ${v} is outside \`${what}\`, which is defined for ${lo}..${hi}`, span, "shorten the loop, or add a `where` condition");
      };
    }
    case "position": {
      const a = go(e.a);
      const { d } = e;
      const offset = model.decisions[d]?.offset ?? 0;
      return (env) => (env.state[d] as Int32Array).indexOf(a(env) - offset) + 1;
    }
    case "used": {
      const { d } = e;
      const length = model.decisions[d]?.length ?? 0;
      const stamps = new Int32Array(model.decisions[d]?.size ?? 0);
      let stamp = 0;
      return (env) => {
        const cells = env.state[d] as Int32Array;
        stamp++;
        let count = 0;
        for (let i = 0; i < length; i++) {
          const v = cells[i] as number;
          if (stamps[v] !== stamp) {
            stamps[v] = stamp;
            count++;
          }
        }
        return count;
      };
    }
    case "fold":
      return fold(e, model);
  }
}

function binary(op: string, a: Code, b: Code, span: Span): Code {
  switch (op) {
    case "+":
      return (env) => a(env) + b(env);
    case "-":
      return (env) => a(env) - b(env);
    case "*":
      return (env) => a(env) * b(env);
    case "/":
    case "mod":
      return (env) => {
        const x = a(env);
        const y = b(env);
        if (y === 0) throw new NectarRuntimeError("division by zero", span, "guard it: `if y == 0 then ... else x / y`");
        return op === "/" ? x / y : floorMod(x, y);
      };
    case "min":
      return (env) => Math.min(a(env), b(env));
    case "max":
      return (env) => Math.max(a(env), b(env));
    case "==":
      return (env) => (Math.abs(a(env) - b(env)) <= EPS ? 1 : 0);
    case "<=":
      return (env) => (a(env) <= b(env) + EPS ? 1 : 0);
    case "<":
      return (env) => (a(env) < b(env) - EPS ? 1 : 0);
    case "and":
      return (env) => (a(env) !== 0 && b(env) !== 0 ? 1 : 0);
    case "or":
      return (env) => (a(env) !== 0 || b(env) !== 0 ? 1 : 0);
    case "gap==":
      return (env) => {
        const gap = Math.abs(a(env) - b(env));
        return gap <= EPS ? 0 : 1 + gap;
      };
    case "gap<=":
      return (env) => {
        const gap = a(env) - b(env);
        return gap <= EPS ? 0 : 1 + gap;
      };
    default: // gap<
      return (env) => {
        const gap = a(env) - b(env);
        return gap < -EPS ? 0 : 1 + gap;
      };
  }
}

function visitor(loop: Loop, model: Model): Visit {
  switch (loop.k) {
    case "range": {
      const lo = compile(loop.lo, model);
      const hi = compile(loop.hi, model);
      const { slot } = loop;
      return (env, step) => {
        const last = hi(env);
        for (let i = lo(env); i <= last; i++) {
          env.locals[slot] = i;
          if (!step()) return false;
        }
        return true;
      };
    }
    case "rows": {
      const table = model.tables[loop.t];
      const cells = Float64Array.from(table?.cells ?? []);
      const stride = table?.stride ?? 1;
      const { slots } = loop;
      return (env, step) => {
        for (let row = 0; row < cells.length; row += stride) {
          for (let c = 0; c < slots.length; c++) env.locals[slots[c] as number] = cells[row + c] as number;
          if (!step()) return false;
        }
        return true;
      };
    }
    case "pairs": {
      const [a, b] = loop.slots as [number, number];
      const end = loop.lo + loop.size;
      return (env, step) => {
        for (let i = loop.lo; i < end; i++) {
          for (let j = i + 1; j < end; j++) {
            env.locals[a] = i;
            env.locals[b] = j;
            if (!step()) return false;
          }
        }
        return true;
      };
    }
    case "legs": {
      const [a, b] = loop.slots as [number, number];
      const decision = model.decisions[loop.d];
      const n = decision?.length ?? 0;
      const offset = decision?.offset ?? 0;
      const last = loop.closed ? n : n - 1;
      return (env, step) => {
        const cells = env.state[loop.d] as Int32Array;
        for (let i = 0; i < last; i++) {
          env.locals[a] = (cells[i] as number) + offset;
          env.locals[b] = (cells[i + 1 === n ? 0 : i + 1] as number) + offset;
          if (!step()) return false;
        }
        return true;
      };
    }
  }
}

function fold(e: Extract<IR, { k: "fold" }>, model: Model): Code {
  const visits = e.loops.map((l) => visitor(l, model));
  const where = e.where ? compile(e.where, model) : undefined;
  const body = compile(e.body, model);
  // The IR is a tree, so one fold never runs inside itself and can keep its running total here.
  let total = 0;
  let seen = false;
  let env: Env;

  const steps: Record<FoldOp, () => boolean> = {
    sum: () => {
      total += body(env);
      return true;
    },
    min: () => {
      const v = body(env);
      total = seen ? Math.min(total, v) : v;
      return (seen = true);
    },
    max: () => {
      const v = body(env);
      total = seen ? Math.max(total, v) : v;
      return (seen = true);
    },
    all: () => (total = body(env) !== 0 ? 1 : 0) === 1,
    any: () => (total = body(env) !== 0 ? 1 : 0) === 0,
  };
  const step = steps[e.op];
  const leaf = where === undefined ? step : (): boolean => where(env) === 0 || step();
  const run = visits.reduceRight<() => boolean>((inner, visit) => () => visit(env, inner), leaf);
  const start = e.op === "all" ? 1 : 0;

  return (given) => {
    env = given;
    total = start;
    seen = false;
    run();
    return total;
  };
}

export interface Score {
  /** What the search minimises: the objective in "smaller is better" form plus hard-constraint penalties. */
  readonly cost: number;
  /** The objective as written in the program. */
  readonly objective: number;
  /** Total hard-constraint breakage; 0 means feasible. */
  readonly broken: number;
}

export class Evaluator {
  private readonly env: Env;
  private readonly objective: Code;
  private readonly hard: Code[];
  private readonly soft: Code[];

  constructor(private readonly model: Model) {
    this.env = { state: [], locals: new Float64Array(model.slots) };
    this.objective = compile(model.objective, model);
    this.hard = model.hard.map((t) => compile(t.expr, model));
    this.soft = model.soft.map((t) => compile(t.expr, model));
  }

  score(state: State): Score {
    this.env.state = state;
    const objective = this.objective(this.env);
    let broken = 0;
    for (const h of this.hard) broken += h(this.env);
    return { cost: this.model.sense * objective + this.model.bigM * broken, objective, broken };
  }

  cost(state: State): number {
    this.env.state = state;
    const objective = this.objective(this.env);
    let broken = 0;
    for (const h of this.hard) broken += h(this.env);
    return this.model.sense * objective + this.model.bigM * broken;
  }

  /** Value of every hard and soft term, for the report. */
  terms(state: State): { hard: number[]; soft: number[] } {
    this.env.state = state;
    return { hard: this.hard.map((h) => h(this.env)), soft: this.soft.map((s) => s(this.env)) };
  }
}
