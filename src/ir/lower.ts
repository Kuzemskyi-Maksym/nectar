import type { AggregateExpr, CallExpr, Expr, IndexExpr, NameExpr, SoftStmt } from "../lang/ast";
import type { CheckedProgram } from "../lang/checker";
import { printExpr } from "../lang/printer";
import type { Span } from "../lang/source";
import type { DataSymbol, DecisionSymbol, LocalSymbol, SetSymbol, Sym } from "../lang/types";
import { Bounds } from "./bounds";
import { num, type BinOp, type Decision, type FoldOp, type IR, type Loop, type Model, type Table, type Term, type UnOp } from "./ir";

const FALLBACK_BIG_M = 1e9;

/** Turn a checked program (one without errors) into the numeric model the solvers work on. */
export function lower(program: CheckedProgram): Model {
  return new Lowering(program).model();
}

class Lowering {
  private readonly decisions: Decision[];
  private readonly tables: Table[] = [];
  private readonly tableIndex = new Map<DataSymbol, number>();
  private readonly slots = new Map<LocalSymbol, number>();
  private readonly slotNames: string[] = [];
  private readonly bounds: Bounds;

  constructor(private readonly program: CheckedProgram) {
    this.decisions = program.decisions.map((d) => ({
      name: d.name,
      encoding: d.shape === "map" ? "assign" : "order",
      length: d.length,
      size: d.to?.size ?? 2,
      offset: d.to?.lo ?? 0,
      numeric: d.to !== undefined && !d.to.labels,
    }));
    this.bounds = new Bounds(this.decisions, this.tables);
  }

  model(): Model {
    const { program } = this;
    const hard = program.hard.map((h): Term => ({ label: h.name?.text ?? printExpr(h.expr), span: h.span, expr: this.broken(h.expr, true) }));
    const soft = program.soft.map((s): Term => ({ label: s.name?.text ?? printExpr(s.expr), span: s.span, expr: this.softTerm(s) }));
    const sense = program.objective?.sense === "maximize" ? -1 : 1;
    let objective = program.objective ? this.expr(program.objective.expr) : num(0);
    program.soft.forEach((s, i) => {
      if (program.implicitSoft.has(s)) objective = this.bin(sense === 1 ? "+" : "-", objective, soft[i]?.expr ?? num(0), s.span);
    });
    const spread = this.bounds.of(objective);
    const width = spread.hi - spread.lo;
    let bigM = Number.isFinite(width) ? 1000 : FALLBACK_BIG_M;
    while (Number.isFinite(width) && bigM <= width) bigM *= 10;
    return {
      name: program.name,
      decisions: this.decisions,
      tables: this.tables,
      slots: this.slotNames.length,
      slotNames: this.slotNames,
      hard,
      soft,
      objective,
      sense,
      bigM,
      solver: program.solver,
    };
  }

  // -------------------------------------------------------------- small builders

  private bin(op: BinOp, a: IR, b: IR, span: Span): IR {
    if (a.k === "num" && b.k === "num") {
      if (op === "+") return num(a.v + b.v);
      if (op === "-") return num(a.v - b.v);
      if (op === "*") return num(a.v * b.v);
    }
    if (a.k === "num" && a.v === 0 && op === "+") return b;
    if (b.k === "num" && b.v === 0 && (op === "+" || op === "-")) return a;
    if (op === "*" && a.k === "num" && a.v === 1) return b;
    return { k: "bin", op, a, b, span };
  }

  private un(op: UnOp, a: IR): IR {
    if (op === "-" && a.k === "num") return num(-a.v);
    return { k: "un", op, a };
  }

  private slot(symbol: LocalSymbol | undefined): number {
    const slot = this.slotNames.length;
    this.slotNames.push(symbol?.name ?? "_");
    if (symbol) this.slots.set(symbol, slot);
    return slot;
  }

  private table(symbol: DataSymbol): number {
    let index = this.tableIndex.get(symbol);
    if (index === undefined) {
      index = this.tables.length;
      this.tables.push({ name: symbol.name, cells: symbol.cells, stride: symbol.stride });
      this.tableIndex.set(symbol, index);
    }
    return index;
  }

  /** Flat index from one expression per key set, checking only what cannot be proved. */
  private flat(sets: readonly SetSymbol[], args: readonly Expr[], name: string): IR {
    let at = num(0);
    sets.forEach((set, i) => {
      const arg = args[i] as Expr;
      const inside = this.checked(this.expr(arg), set.lo, set.lo + set.size - 1, name, arg.span);
      const index = this.bin("-", inside, num(set.lo), arg.span);
      at = this.bin("+", this.bin("*", at, num(set.size), arg.span), index, arg.span);
      if (i === 0) at = index;
    });
    return at;
  }

  private checked(a: IR, lo: number, hi: number, name: string, span: Span): IR {
    const known = this.bounds.of(a);
    if (known.int && known.lo >= lo && known.hi <= hi) return a;
    return { k: "check", a, lo, hi, what: name, span };
  }

  // -------------------------------------------------------------- expressions

  private ref(e: NameExpr): Sym {
    const symbol = this.program.refs.get(e);
    if (!symbol) throw new Error(`internal error: unresolved name ${e.name}`);
    return symbol;
  }

  private decision(e: Expr | undefined): DecisionSymbol {
    const symbol = e?.kind === "name" ? this.ref(e) : undefined;
    if (symbol?.kind !== "decision") throw new Error("internal error: expected a decision");
    return symbol;
  }

  private expr(e: Expr): IR {
    switch (e.kind) {
      case "number":
        return num(e.value);
      case "bool":
        return num(e.value ? 1 : 0);
      case "string":
        return num(this.program.members.get(e) ?? 0);
      case "name": {
        const symbol = this.ref(e);
        switch (symbol.kind) {
          case "local":
            return { k: "local", slot: this.slots.get(symbol) ?? 0 };
          case "let":
            return this.expr(symbol.expr);
          case "soft":
            return this.softTerm(symbol.stmt);
          case "data":
            return num(symbol.cells[0] ?? 0);
          default:
            throw new Error(`internal error: ${symbol.kind} ${e.name} used as a value`);
        }
      }
      case "unary":
        return this.un(e.op, this.expr(e.operand));
      case "if":
        return { k: "if", c: this.expr(e.cond), a: this.expr(e.then), b: this.expr(e.else) };
      case "binary": {
        const a = this.expr(e.left);
        const b = this.expr(e.right);
        switch (e.op) {
          case "implies":
            return this.bin("or", this.un("not", a), b, e.span);
          case "!=":
            return this.un("not", this.bin("==", a, b, e.span));
          case ">":
            return this.bin("<", b, a, e.span);
          case ">=":
            return this.bin("<=", b, a, e.span);
          default:
            return this.bin(e.op, a, b, e.span);
        }
      }
      case "index":
        return this.index(e);
      case "call":
        return this.call(e);
      case "aggregate":
        return e.op === "count"
          ? this.fold("sum", e, () => num(1))
          : this.fold(e.op, e, () => this.expr(e.body as Expr));
      case "range":
        throw new Error("internal error: range used as a value");
    }
  }

  private index(e: IndexExpr): IR {
    const symbol = this.ref(e.target);
    if (symbol.kind === "decision") {
      const at =
        symbol.shape === "permutation"
          ? this.bin("-", this.checked(this.expr(e.args[0] as Expr), 1, symbol.length, symbol.name, e.span), num(1), e.span)
          : this.flat(symbol.from, e.args, symbol.name);
      return { k: "cell", d: symbol.index, at };
    }
    if (symbol.kind !== "data" || symbol.type.k !== "map") throw new Error("internal error: bad index target");
    return { k: "table", t: this.table(symbol), at: this.flat(symbol.type.from, e.args, symbol.name), stride: symbol.stride, offset: 0 };
  }

  /** The two coordinates of a point-valued expression. */
  private point(e: Expr): [IR, IR] {
    if (e.kind === "if") {
      const c = this.expr(e.cond);
      const [ax, ay] = this.point(e.then);
      const [bx, by] = this.point(e.else);
      return [{ k: "if", c, a: ax, b: bx }, { k: "if", c, a: ay, b: by }];
    }
    if (e.kind === "name") {
      const symbol = this.ref(e);
      if (symbol.kind === "let") return this.point(symbol.expr);
      if (symbol.kind === "data") return [num(symbol.cells[0] ?? 0), num(symbol.cells[1] ?? 0)];
    }
    const at = e.kind === "index" ? this.index(e) : undefined;
    if (at?.k !== "table") throw new Error("internal error: expected a point");
    return [at, { ...at, offset: 1 }];
  }

  private call(e: CallExpr): IR {
    const arg = e.args[0] as Expr;
    switch (e.callee.text) {
      case "abs":
      case "floor":
      case "ceil":
      case "sqrt":
        return this.un(e.callee.text, this.expr(arg));
      case "penalty":
        return this.expr(arg);
      case "min":
      case "max": {
        const op = e.callee.text;
        if (e.args.length === 1) return this.values(op, arg);
        return e.args.map((a) => this.expr(a)).reduce((a, b) => this.bin(op, a, b, e.span));
      }
      case "sum":
        return this.values("sum", arg);
      case "distance": {
        const [ax, ay] = this.point(arg);
        const [bx, by] = this.point(e.args[1] as Expr);
        const dx = this.bin("-", ax, bx, e.span);
        const dy = this.bin("-", ay, by, e.span);
        return this.un("sqrt", this.bin("+", this.bin("*", dx, dx, e.span), this.bin("*", dy, dy, e.span), e.span));
      }
      case "size": {
        const set = this.ref(arg as NameExpr);
        return num(set.kind === "set" ? set.size : 0);
      }
      case "used":
        return { k: "used", d: this.decision(arg).index };
      case "all_different": {
        const d = this.decision(arg);
        return this.bin("==", { k: "used", d: d.index }, num(d.length), e.span);
      }
      case "position":
        return { k: "position", d: this.decision(arg).index, a: this.expr(e.args[1] as Expr) };
      default:
        throw new Error(`internal error: unknown function ${e.callee.text}`);
    }
  }

  /** `sum(f)`, `min(f)` or `max(f)` over every value of a table or decision. */
  private values(op: "sum" | "min" | "max", arg: Expr): IR {
    const symbol = this.ref(arg as NameExpr);
    const slot = this.slot(undefined);
    const at: IR = { k: "local", slot };
    let size: number;
    let body: IR;
    if (symbol.kind === "decision") {
      size = symbol.length;
      body = { k: "cell", d: symbol.index, at };
    } else if (symbol.kind === "data") {
      size = symbol.cells.length;
      body = { k: "table", t: this.table(symbol), at, stride: 1, offset: 0 };
    } else throw new Error("internal error: expected a table");
    const loop: Loop = { k: "range", slot, lo: num(0), hi: num(size - 1) };
    this.bounds.enter(loop);
    return { k: "fold", op, loops: [loop], where: undefined, body };
  }

  private fold(op: FoldOp, e: AggregateExpr, body: () => IR): IR {
    const loops = e.binders.map((binder) => {
      const slots = (): number[] => binder.names.map((n) => this.slot(this.program.refs.get(n) as LocalSymbol));
      const { source } = binder;
      const loop = this.loop(source, slots);
      this.bounds.enter(loop);
      return loop;
    });
    const where = e.where ? this.expr(e.where) : undefined;
    return { k: "fold", op, loops, where, body: body() };
  }

  private loop(source: Expr, slots: () => number[]): Loop {
    if (source.kind === "range") {
      const lo = this.expr(source.lo);
      const hi = this.expr(source.hi);
      return { k: "range", slot: slots()[0] ?? 0, lo, hi };
    }
    if (source.kind === "call") {
      if (source.callee.text === "pairs") {
        const set = this.ref(source.args[0] as NameExpr) as SetSymbol;
        return { k: "pairs", slots: slots(), lo: set.lo, size: set.size };
      }
      return { k: "legs", slots: slots(), d: this.decision(source.args[0]).index, closed: source.callee.text === "cycle" };
    }
    const symbol = this.ref(source as NameExpr);
    if (symbol.kind === "set") return { k: "range", slot: slots()[0] ?? 0, lo: num(symbol.lo), hi: num(symbol.lo + symbol.size - 1) };
    return { k: "rows", slots: slots(), t: this.table(symbol as DataSymbol) };
  }

  // -------------------------------------------------------------- constraints

  private softTerm(s: SoftStmt): IR {
    const weight = this.program.weights.get(s) ?? 1;
    const isCondition = this.program.types.get(s.expr)?.k === "bool";
    return this.bin("*", num(weight), isCondition ? this.broken(s.expr, false) : this.expr(s.expr), s.span);
  }

  /**
   * How badly a condition is broken: 0 when it holds, at least 1 when it does not.
   *
   * Hard constraints are graded, so the search can tell "nearly fits" from "far off".
   * Soft constraints count broken instances, so that a weight keeps its plain meaning.
   */
  private broken(e: Expr, graded: boolean, negated = false): IR {
    const plain = (): IR => (negated ? this.expr(e) : this.un("not", this.expr(e)));
    switch (e.kind) {
      case "unary":
        return e.op === "not" ? this.broken(e.operand, graded, !negated) : plain();
      case "name": {
        const symbol = this.ref(e);
        return symbol.kind === "let" ? this.broken(symbol.expr, graded, negated) : plain();
      }
      case "aggregate":
        // "All of them" breaks once per failing instance; so does "not any of them".
        if ((e.op === "all" && !negated) || (e.op === "any" && negated)) {
          return this.fold("sum", e, () => this.broken(e.body as Expr, graded, negated));
        }
        return plain();
      case "binary": {
        const { op, left, right, span } = e;
        if (op === "and" || op === "or" || op === "implies") {
          const a = this.broken(left, graded, op === "implies" ? !negated : negated);
          const b = this.broken(right, graded, negated);
          return this.bin((op === "and") !== negated ? "+" : "min", a, b, span);
        }
        if (!graded || this.program.types.get(left)?.k !== "number") return plain();
        const a = this.expr(left);
        const b = this.expr(right);
        const wanted = negated ? NEGATED[op] : op;
        switch (wanted) {
          case "==":
            return this.bin("gap==", a, b, span);
          case "<=":
            return this.bin("gap<=", a, b, span);
          case "<":
            return this.bin("gap<", a, b, span);
          case ">=":
            return this.bin("gap<=", b, a, span);
          case ">":
            return this.bin("gap<", b, a, span);
          default:
            return this.bin("==", a, b, span);
        }
      }
      case "call":
        if (graded && !negated && e.callee.text === "all_different") {
          const d = this.decision(e.args[0]);
          return this.bin("-", num(d.length), { k: "used", d: d.index }, e.span);
        }
        return plain();
      default:
        return plain();
    }
  }
}

const NEGATED: Readonly<Record<string, string>> = { "==": "!=", "!=": "==", "<": ">=", ">=": "<", ">": "<=", "<=": ">" };
