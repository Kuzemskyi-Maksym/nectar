import type {
  AggregateExpr,
  BinaryExpr,
  CallExpr,
  DataStmt,
  DataValue,
  DecideStmt,
  Expr,
  HardStmt,
  IndexExpr,
  Name,
  NameExpr,
  ObjectiveStmt,
  Program,
  SetStmt,
  ShowStmt,
  SoftStmt,
  SolveStmt,
  Stmt,
  StringExpr,
  TypeExpr,
} from "./ast";
import { BUILTINS, VIEWS } from "./builtins";
import { didYouMean, type Diagnostic } from "./diagnostics";
import type { Span } from "./source";
import {
  BOOL,
  cellsOf,
  ERROR,
  memberType,
  NUMBER,
  sameType,
  showType,
  type DecisionSymbol,
  type LocalSymbol,
  type SetSymbol,
  type SoftSymbol,
  type Sym,
  type Type,
} from "./types";

export const MAX_SET_SIZE = 10_000;
const MAX_TABLE_CELLS = 1_000_000;

export interface SolverConfig {
  readonly backend: "bees" | "brute";
  readonly colony: number;
  /** Undefined means "derive from the problem size". */
  readonly limit: number | undefined;
  readonly cycles: number;
  readonly seed: number;
  /** Brute force refuses to start when there are more candidates than this. */
  readonly max: number;
  /** The `solve` statement, for error messages about the settings. */
  readonly span: Span;
}

export const DEFAULT_SOLVER: SolverConfig = {
  backend: "bees",
  colony: 40,
  limit: undefined,
  cycles: 1000,
  seed: 1,
  max: 5_000_000,
  span: { start: 0, end: 0 },
};

const SETTINGS: Readonly<Record<SolverConfig["backend"], Readonly<Record<string, readonly [number, number]>>>> = {
  bees: { colony: [4, 10_000], limit: [1, 1e9], cycles: [1, 1e7], seed: [0, 4294967295] },
  brute: { max: [1, 1e9] },
};

/** A program whose names and types are resolved; the input of lowering. */
export interface CheckedProgram {
  readonly name: string;
  readonly symbols: ReadonlyMap<string, Sym>;
  /** What each name in the source refers to. */
  readonly refs: ReadonlyMap<Name | NameExpr, Sym>;
  readonly types: ReadonlyMap<Expr, Type>;
  /** Index of each string literal within its set. */
  readonly members: ReadonlyMap<StringExpr, number>;
  readonly decisions: readonly DecisionSymbol[];
  readonly hard: readonly HardStmt[];
  readonly soft: readonly SoftStmt[];
  /** Soft constraints the objective does not mention; they are added to the cost automatically. */
  readonly implicitSoft: ReadonlySet<SoftStmt>;
  readonly objective: ObjectiveStmt | undefined;
  readonly weights: ReadonlyMap<SoftStmt, number>;
  readonly shows: readonly ShowStmt[];
  readonly solver: SolverConfig;
}

export interface CheckResult {
  readonly checked: CheckedProgram;
  readonly diagnostics: Diagnostic[];
}

export function check(program: Program): CheckResult {
  const checker = new Checker(program);
  return { checked: checker.run(), diagnostics: checker.diagnostics };
}

const declaredName = (s: Stmt): Name | undefined =>
  s.kind === "set" || s.kind === "data" || s.kind === "let" || s.kind === "decide" || s.kind === "soft" ? s.name : undefined;

class Checker {
  readonly diagnostics: Diagnostic[] = [];
  private readonly globals = new Map<string, Sym>();
  private readonly refs = new Map<Name | NameExpr, Sym>();
  private readonly types = new Map<Expr, Type>();
  private readonly members = new Map<StringExpr, number>();
  private readonly decisions: DecisionSymbol[] = [];
  private readonly weights = new Map<SoftStmt, number>();
  private readonly scopes: Map<string, LocalSymbol>[] = [];
  /** Loop variables whose loop has ended within the current statement, for a better "unknown name" hint. */
  private closed = new Map<string, Span>();
  /** Did the expression being checked touch a decision? */
  private varies = false;

  constructor(private readonly program: Program) {}

  run(): CheckedProgram {
    const pick = <K extends Stmt["kind"]>(kind: K): Extract<Stmt, { kind: K }>[] =>
      this.program.statements.filter((s): s is Extract<Stmt, { kind: K }> => s.kind === kind);
    let solver = DEFAULT_SOLVER;
    for (const s of this.program.statements) {
      this.closed = new Map();
      this.varies = false;
      switch (s.kind) {
        case "problem":
          break;
        case "set":
          this.set(s);
          break;
        case "data":
          this.data(s);
          break;
        case "let": {
          let type = this.infer(s.value);
          if (type.k === "set" || type.k === "map" || type.k === "permutation" || type.k === "rows") {
            type = this.error("N201", "`let` names a single value", s.value.span, { label: `this is ${this.article(type)}` });
          }
          this.declare({ kind: "let", name: s.name.text, span: s.name.span, used: false, expr: s.value, type, varies: this.varies });
          break;
        }
        case "decide":
          this.decide(s);
          break;
        case "hard":
          this.expect(s.expr, BOOL, "a hard constraint must be a condition that is true or false");
          this.warnIfConstant(s.expr, "constraint");
          break;
        case "soft":
          this.soft(s);
          break;
        case "objective":
          this.expect(s.expr, NUMBER, `\`${s.sense}\` needs a number`);
          this.warnIfConstant(s.expr, "objective");
          break;
        case "show":
          this.show(s);
          break;
        case "solve":
          solver = this.solver(s);
          break;
      }
    }
    for (const kind of ["problem", "objective", "solve"] as const) this.atMostOnce(kind, pick(kind));
    if (this.decisions.length === 0 && !this.hasErrors()) {
      const last = this.program.statements.at(-1)?.span ?? { start: 0, end: 0 };
      this.error("N207", "this program decides nothing", last, { help: "add a decision, e.g. `decide slot: Exams -> Slots`" });
    }
    this.warnUnused();
    const soft = pick("soft");
    const mentioned = new Set([...this.refs.values()].filter((r): r is SoftSymbol => r.kind === "soft").map((r) => r.stmt));
    return {
      name: pick("problem")[0]?.name.text ?? "Untitled",
      symbols: this.globals,
      refs: this.refs,
      types: this.types,
      members: this.members,
      decisions: this.decisions,
      hard: pick("hard"),
      soft,
      implicitSoft: new Set(soft.filter((s) => !mentioned.has(s))),
      objective: pick("objective")[0],
      weights: this.weights,
      shows: pick("show"),
      solver,
    };
  }

  // -------------------------------------------------------------- reporting

  private hasErrors(): boolean {
    return this.diagnostics.some((d) => d.severity === "error");
  }

  private error(code: string, message: string, span: Span, extra: Partial<Diagnostic> = {}): Type {
    this.diagnostics.push({ severity: "error", code, message, span, ...extra });
    return ERROR;
  }

  private warn(code: string, message: string, span: Span, extra: Partial<Diagnostic> = {}): void {
    this.diagnostics.push({ severity: "warning", code, message, span, ...extra });
  }

  private suggestion(name: string, candidates: Iterable<string>, fallback?: string): Partial<Diagnostic> {
    const guess = didYouMean(name, candidates);
    if (guess !== undefined) return { help: `did you mean \`${guess}\`?`, fix: guess };
    return fallback === undefined ? {} : { help: fallback };
  }

  private atMostOnce(kind: string, statements: Stmt[]): void {
    const [first, second] = statements;
    if (!first || !second) return;
    this.error("N207", `a program can have only one ${kind === "objective" ? "objective" : `\`${kind}\` statement`}`, second.span, {
      related: { span: first.span, label: "the first one is here" },
      ...(kind === "objective" ? { help: "combine both goals into one expression, or turn one into a `soft` constraint" } : {}),
    });
  }

  private warnIfConstant(expr: Expr, what: string): void {
    if (this.varies || this.hasErrors()) return;
    this.warn("N301", `this ${what} does not depend on any decision`, expr.span, {
      help: "the solver cannot influence it; mention a `decide` name",
    });
  }

  private warnUnused(): void {
    if (this.hasErrors()) return;
    for (const s of this.globals.values()) {
      if (s.used || s.kind === "soft") continue;
      this.warn("N300", `\`${s.name}\` is never used`, s.span, {
        help: s.kind === "decision" ? "no constraint or objective mentions it, so any value will do" : "remove it, or use it in a constraint",
      });
    }
  }

  // -------------------------------------------------------------- names

  private declare(symbol: Sym): void {
    const earlier = this.globals.get(symbol.name);
    if (earlier) {
      this.error("N202", `\`${symbol.name}\` is already defined`, symbol.span, {
        related: { span: earlier.span, label: "first defined here" },
      });
      return;
    }
    if (Object.hasOwn(BUILTINS, symbol.name)) {
      this.error("N202", `\`${symbol.name}\` is a built-in function`, symbol.span, { help: "pick another name" });
      return;
    }
    this.globals.set(symbol.name, symbol);
  }

  private lookup(name: string): Sym | undefined {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const local = this.scopes[i]?.get(name);
      if (local) return local;
    }
    return this.globals.get(name);
  }

  private resolve(name: Name | NameExpr): Sym | undefined {
    const text = "text" in name ? name.text : name.name;
    const symbol = this.lookup(text);
    if (symbol) {
      symbol.used = true;
      this.refs.set(name, symbol);
      return symbol;
    }
    const later = this.program.statements.map(declaredName).find((n) => n?.text === text);
    const loop = this.closed.get(text);
    if (later) {
      const own = later.span.start < name.span.start;
      this.error("N200", own ? `\`${text}\` is not usable because its definition has an error` : `\`${text}\` is used before it is defined`, name.span, {
        related: { span: later.span, label: "defined here" },
        ...(own ? {} : { help: "move the definition above this line" }),
      });
    } else if (loop) {
      this.error("N200", `\`${text}\` is out of scope here`, name.span, {
        label: "the loop has already ended",
        related: { span: loop, label: "the loop variable belongs to this loop" },
        help: "`sum x in S: a + b` means `(sum x in S: a) + b`; put the whole body in parentheses",
      });
    } else {
      const names = [...this.scopes.flatMap((s) => [...s.keys()]), ...this.globals.keys()];
      this.error("N200", `unknown name \`${text}\``, name.span, {
        label: "not defined",
        ...this.suggestion(text, Object.hasOwn(BUILTINS, text) ? [] : names, Object.hasOwn(BUILTINS, text) ? `\`${text}\` is a function: ${BUILTINS[text]?.signature}` : undefined),
      });
    }
    return undefined;
  }

  private setNamed(name: Name): SetSymbol | undefined {
    const symbol = this.lookup(name.text);
    if (symbol && symbol.kind !== "set") {
      this.error("N201", `\`${name.text}\` is not a set`, name.span, { related: { span: symbol.span, label: "defined here" } });
      return undefined;
    }
    if (!symbol && !this.program.statements.some((s) => declaredName(s)?.text === name.text)) {
      const sets = [...this.globals.values()].filter((s) => s.kind === "set").map((s) => s.name);
      this.error("N200", `unknown set \`${name.text}\``, name.span, {
        label: "not defined",
        ...this.suggestion(name.text, sets, `declare it first: \`set ${name.text} = [...]\``),
      });
      return undefined;
    }
    return this.resolve(name) as SetSymbol | undefined;
  }

  // -------------------------------------------------------------- statements

  private set(s: SetStmt): void {
    const base = { kind: "set" as const, name: s.name.text, span: s.name.span, used: false };
    if (s.value.kind === "labels") {
      const seen = new Map<string, Span>();
      for (const item of s.value.items) {
        const first = seen.get(item.value);
        if (first) {
          this.error("N205", `"${item.value}" appears twice in this set`, item.span, { related: { span: first, label: "first listed here" } });
        } else seen.set(item.value, item.span);
      }
      if (seen.size === 0) this.error("N205", "a set cannot be empty", s.value.span);
      else this.declare({ ...base, size: seen.size, labels: [...seen.keys()], lo: 0 });
      return;
    }
    const lo = this.constant(s.value.lo, "the bounds of a set");
    const hi = this.constant(s.value.hi, "the bounds of a set");
    if (lo === undefined || hi === undefined) return;
    if (!Number.isInteger(lo) || !Number.isInteger(hi)) {
      this.error("N201", "the bounds of a range must be whole numbers", s.value.span);
    } else if (hi < lo) {
      this.error("N205", `the range ${lo}..${hi} is empty`, s.value.span, { help: "write the smaller bound first" });
    } else if (hi - lo + 1 > MAX_SET_SIZE) {
      this.error("N205", `a set can have at most ${MAX_SET_SIZE} members, this one has ${hi - lo + 1}`, s.value.span);
    } else {
      this.declare({ ...base, size: hi - lo + 1, labels: undefined, lo });
    }
  }

  private decide(s: DecideStmt): void {
    const base = { kind: "decision" as const, name: s.name.text, span: s.name.span, used: false, index: this.decisions.length };
    let symbol: DecisionSymbol;
    if (s.shape.kind === "permutation") {
      const of = this.setNamed(s.shape.of);
      if (!of) return;
      symbol = { ...base, type: { k: "permutation", of }, shape: "permutation", from: [], to: of, length: of.size };
    } else {
      const shape = s.shape;
      const from = shape.from.map((n) => this.setNamed(n));
      const yesNo = shape.to.text === "bool" && !this.globals.has("bool");
      const to = yesNo ? undefined : this.setNamed(shape.to);
      if (from.some((f) => !f) || (!to && !yesNo)) return;
      const keys = from as SetSymbol[];
      const length = keys.reduce((n, k) => n * k.size, 1);
      const values = to?.size ?? 2;
      if (length > MAX_TABLE_CELLS) {
        this.error("N205", `this decision has ${length} cells; the limit is ${MAX_TABLE_CELLS}`, s.span);
        return;
      }
      if (shape.distinct && length > values) {
        this.error("N205", `${length} keys cannot all get a different value out of ${values}`, shape.to.span, {
          help: `add values to \`${shape.to.text}\`, or drop \`distinct\``,
        });
        return;
      }
      symbol = {
        ...base,
        type: { k: "map", from: keys, to: to ? memberType(to) : BOOL },
        shape: shape.distinct ? "distinct" : "map",
        from: keys,
        to,
        length,
      };
    }
    const known = this.globals.size;
    this.declare(symbol);
    if (this.globals.size > known) this.decisions.push(symbol);
  }

  private soft(s: SoftStmt): void {
    const weight = s.weight ? this.constant(s.weight, "a weight") : 1;
    if (weight !== undefined && weight < 0) {
      this.error("N201", "a weight cannot be negative", s.weight?.span ?? s.span, { help: "negate the condition instead" });
    }
    this.weights.set(s, weight ?? 1);
    this.varies = false;
    const type = this.infer(s.expr);
    if (type.k !== "bool" && type.k !== "number" && type.k !== "error") {
      this.error("N201", `a soft constraint is a condition or a number, not ${showType(type)}`, s.expr.span);
    }
    this.warnIfConstant(s.expr, "constraint");
    if (s.name) this.declare({ kind: "soft", name: s.name.text, span: s.name.span, used: false, stmt: s });
  }

  private show(s: ShowStmt): void {
    const target = this.lookup(s.target.text);
    const wasUsed = target?.used ?? false;
    const symbol = this.resolve(s.target);
    if (target) target.used = wasUsed;
    if (!Object.hasOwn(VIEWS, s.view.text)) {
      this.error("N208", `unknown view \`${s.view.text}\``, s.view.span, this.suggestion(s.view.text, Object.keys(VIEWS), `views: ${Object.keys(VIEWS).join(", ")}`));
      return;
    }
    if (!symbol) return;
    if (symbol.kind !== "decision") {
      this.error("N201", "only a decision can be shown", s.target.span, { related: { span: symbol.span, label: `this is a ${symbol.kind}` } });
      return;
    }
    const using = s.using ? this.resolve(s.using) : undefined;
    const data = using?.kind === "data" ? using.type : undefined;
    const points = (set: SetSymbol | undefined): boolean =>
      data?.k === "map" && data.from.length === 1 && data.from[0] === set && data.to.k === "tuple" && cellsOf(data.to) === 2;
    const view = s.view.text;
    let problem: string | undefined;
    if (view === "route" && (symbol.shape !== "permutation" || !points(symbol.to))) {
      problem = "`route` needs a permutation and its points, e.g. `show tour as route(at)` with `data at: Cities -> (number, number)`";
    } else if (view === "graph") {
      const ok =
        symbol.from.length === 1 && data?.k === "rows" && data.items.length === 2 && data.items.every((t) => sameType(t, memberType(symbol.from[0] as SetSymbol)));
      if (!ok) problem = "`graph` needs the edges between the keys, e.g. `show color as graph(borders)` with `data borders: pairs<Regions>`";
    } else if (view === "groups" && symbol.shape === "permutation") {
      problem = "`groups` needs a decision of the form `X -> Y`; use `table` for a permutation";
    }
    if (problem) this.error("N208", `cannot show \`${symbol.name}\` as \`${view}\``, s.view.span, { help: problem });
  }

  private solver(s: SolveStmt): SolverConfig {
    const backend = s.backend.text;
    if (backend !== "bees" && backend !== "brute") {
      this.error("N208", `unknown solver \`${backend}\``, s.backend.span, this.suggestion(backend, ["bees", "brute"], "solvers: bees, brute"));
      return DEFAULT_SOLVER;
    }
    const known = SETTINGS[backend];
    const config: Record<string, number> = {};
    for (const { name, value } of s.args) {
      const bounds = Object.hasOwn(known, name.text) ? known[name.text] : undefined;
      const n = this.constant(value, "a solver setting");
      if (!bounds) {
        this.error("N208", `\`${backend}\` has no setting \`${name.text}\``, name.span, this.suggestion(name.text, Object.keys(known), `settings: ${Object.keys(known).join(", ")}`));
      } else if (Object.hasOwn(config, name.text)) {
        this.error("N202", `\`${name.text}\` is set twice`, name.span);
      } else if (n !== undefined && (!Number.isInteger(n) || n < bounds[0] || n > bounds[1])) {
        this.error("N208", `\`${name.text}\` must be a whole number from ${bounds[0]} to ${bounds[1]}`, value.span);
      } else if (n !== undefined) config[name.text] = n;
    }
    return { ...DEFAULT_SOLVER, ...config, backend, span: s.span };
  }

  // -------------------------------------------------------------- data tables

  private typeOf(t: TypeExpr): Type {
    switch (t.kind) {
      case "named": {
        if (t.name === "number") return NUMBER;
        if (t.name === "bool") return BOOL;
        const set = this.setNamed({ text: t.name, span: t.span });
        return set ? memberType(set) : ERROR;
      }
      case "tuple":
        return { k: "tuple", items: t.items.map((i) => this.typeOf(i)) };
      case "rows": {
        const items = t.items.map((i) =>
          i.kind === "named" ? this.typeOf(i) : this.error("N201", `the columns of \`${t.form}\` are sets, \`number\` or \`bool\``, i.span),
        );
        if (items.some((i) => i.k === "error")) return ERROR;
        if (t.form === "tuples") return { k: "rows", items };
        const [item] = items;
        if (!item || items.length !== 1) return this.error("N203", "`pairs` takes one set", t.span, { help: "for columns of different kinds use `tuples<A, B>`" });
        return { k: "rows", items: [item, item] };
      }
      case "map": {
        const from = t.from.map((f) => {
          if (f.kind === "named" && f.name !== "number" && f.name !== "bool") return this.setNamed({ text: f.name, span: f.span });
          this.error("N201", "the keys of a table must be sets", f.span);
          return undefined;
        });
        const to = this.typeOf(t.to);
        if (to.k === "error" || from.some((f) => !f)) return ERROR;
        return { k: "map", from: from as SetSymbol[], to };
      }
    }
  }

  private data(s: DataStmt): void {
    const type = this.typeOf(s.type);
    if (type.k === "error") return;
    const base = { kind: "data" as const, name: s.name.text, span: s.name.span, used: false, type };
    if (type.k === "rows") {
      if (s.value.kind !== "list") {
        this.error("N201", `\`${s.name.text}\` needs a list of tuples`, s.value.span, { help: 'write `[("a", "b"), ...]`' });
        return;
      }
      const cells: number[] = [];
      for (const row of s.value.items) this.cells(row, { k: "tuple", items: type.items }, cells);
      this.declare({ ...base, cells, stride: cellsOf({ k: "tuple", items: type.items }) });
    } else if (type.k === "map") {
      this.table(s, type, base);
    } else {
      const cells: number[] = [];
      this.cells(s.value, type, cells);
      this.declare({ ...base, cells, stride: cellsOf(type) });
    }
  }

  private table(s: DataStmt, type: Extract<Type, { k: "map" }>, base: { kind: "data"; name: string; span: Span; used: boolean; type: Type }): void {
    const value = s.value;
    const total = type.from.reduce((n, f) => n * f.size, 1);
    const stride = cellsOf(type.to);
    if (total * stride > MAX_TABLE_CELLS) {
      this.error("N205", `this table has ${total * stride} cells; the limit is ${MAX_TABLE_CELLS}`, s.type.span);
      return;
    }
    if (value.kind !== "map") {
      this.error("N201", `\`${base.name}\` needs a value for every key`, value.span, { help: 'write `{"a": 1, "b": 2}`' });
      return;
    }
    const before = this.diagnostics.length;
    const rows = new Map<number, number[]>();
    const spans = new Map<number, Span>();
    for (const entry of value.entries) {
      const keys: number[] = [];
      const keyType: Type = type.from.length === 1 ? memberType(type.from[0] as SetSymbol) : { k: "tuple", items: type.from.map(memberType) };
      const row: number[] = [];
      const ok = this.cells(entry.key, keyType, keys);
      this.cells(entry.value, type.to, row);
      if (!ok) continue;
      let flat = 0;
      const indices = type.from.map((set, i) => (keys[i] ?? 0) - set.lo);
      const inside = type.from.every((set, i) => Number.isInteger(indices[i]) && (indices[i] ?? -1) >= 0 && (indices[i] ?? 0) < set.size);
      type.from.forEach((set, i) => (flat = flat * set.size + (indices[i] ?? 0)));
      const first = spans.get(flat);
      if (!inside) this.error("N204", `this key is outside \`${type.from.map((f) => f.name).join(", ")}\``, entry.key.span);
      else if (first) this.error("N205", "this key appears twice", entry.key.span, { related: { span: first, label: "first given here" } });
      else {
        rows.set(flat, row);
        spans.set(flat, entry.key.span);
      }
    }
    const fallback: number[] = [];
    if (value.fallback) this.cells(value.fallback, type.to, fallback);
    else if (rows.size < total && this.diagnostics.length === before) {
      const missing: string[] = [];
      for (let i = 0; i < total && missing.length < 3; i++) if (!rows.has(i)) missing.push(this.keyName(type.from, i));
      const rest = total - rows.size - missing.length;
      this.error("N205", `\`${base.name}\` has no value for ${missing.join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`, base.span, {
        help: "add the missing entries, or a default: `else: 0`",
      });
    }
    const cells: number[] = [];
    for (let i = 0; i < total; i++) {
      const row = rows.get(i) ?? fallback;
      for (let j = 0; j < stride; j++) cells.push(row[j] ?? 0);
    }
    this.declare({ ...base, cells, stride });
  }

  private keyName(from: readonly SetSymbol[], flat: number): string {
    const parts: string[] = [];
    for (let i = from.length - 1; i >= 0; i--) {
      const set = from[i] as SetSymbol;
      const index = flat % set.size;
      parts.unshift(set.labels ? `"${set.labels[index]}"` : String(set.lo + index));
      flat = Math.floor(flat / set.size);
    }
    return parts.length === 1 ? (parts[0] ?? "") : `(${parts.join(", ")})`;
  }

  /** Check a literal against a type and append its cells. Returns false after reporting an error. */
  private cells(value: DataValue, type: Type, out: number[]): boolean {
    if (type.k === "tuple") {
      if (value.kind !== "tuple" || value.items.length !== type.items.length) {
        this.error("N201", `expected a tuple ${showType(type)}`, value.span, {
          label: value.kind === "tuple" ? `this one has ${value.items.length} parts` : "not a tuple",
        });
        return false;
      }
      return value.items.map((item, i) => this.cells(item, type.items[i] ?? ERROR, out)).every(Boolean);
    }
    if (value.kind !== "expr") {
      this.error("N201", `expected ${showType(type)} here`, value.span);
      return false;
    }
    const expr = value.expr;
    if (type.k === "elem") {
      if (expr.kind !== "string") {
        this.error("N201", `expected a member of \`${type.set.name}\``, expr.span, { help: "members are written as strings" });
        return false;
      }
      const index = this.member(expr, type.set);
      out.push(index ?? 0);
      return index !== undefined;
    }
    if (type.k === "bool") {
      if (expr.kind !== "bool") {
        this.error("N201", "expected `true` or `false`", expr.span);
        return false;
      }
      out.push(expr.value ? 1 : 0);
      return true;
    }
    const n = this.constant(expr, "a data value");
    out.push(n ?? 0);
    return n !== undefined;
  }

  private member(expr: StringExpr, set: SetSymbol): number | undefined {
    const index = set.labels?.indexOf(expr.value) ?? -1;
    if (index >= 0) {
      this.members.set(expr, index);
      this.types.set(expr, memberType(set));
      return index;
    }
    const guess = didYouMean(expr.value, set.labels ?? []);
    const shown = (set.labels ?? []).slice(0, 6).map((l) => `"${l}"`).join(", ");
    this.error("N204", `"${expr.value}" is not a member of \`${set.name}\``, expr.span, {
      related: { span: set.span, label: "the set is defined here" },
      ...(guess === undefined
        ? { help: `members: ${shown}${set.size > 6 ? ", ..." : ""}` }
        : { help: `did you mean "${guess}"?`, fix: `"${guess}"` }),
    });
    return undefined;
  }

  /** Value of an expression that must be known before solving starts. */
  private constant(expr: Expr, what: string): number | undefined {
    const before = this.diagnostics.length;
    const value = this.fold(expr);
    if (value !== undefined && Number.isFinite(value)) return value;
    if (this.diagnostics.length === before) {
      this.error("N206", `${what} must be a constant number`, expr.span, { help: "use numbers, `+ - * /`, `size(S)` and `let` constants" });
    }
    return undefined;
  }

  private fold(e: Expr): number | undefined {
    switch (e.kind) {
      case "number":
        return e.value;
      case "unary": {
        const v = e.op === "-" ? this.fold(e.operand) : undefined;
        return v === undefined ? undefined : -v;
      }
      case "binary": {
        const a = this.fold(e.left);
        const b = this.fold(e.right);
        if (a === undefined || b === undefined) return undefined;
        switch (e.op) {
          case "+":
            return a + b;
          case "-":
            return a - b;
          case "*":
            return a * b;
          case "/":
            return a / b;
          case "mod":
            return a - b * Math.floor(a / b);
          default:
            return undefined;
        }
      }
      case "name": {
        const symbol = this.resolve(e);
        if (symbol?.kind === "let") return this.fold(symbol.expr);
        return symbol?.kind === "data" && symbol.type.k === "number" ? symbol.cells[0] : undefined;
      }
      case "call": {
        const [arg] = e.args;
        if (e.callee.text !== "size" || e.args.length !== 1 || arg?.kind !== "name") return undefined;
        return this.setNamed({ text: arg.name, span: arg.span })?.size;
      }
      default:
        return undefined;
    }
  }

  // -------------------------------------------------------------- expressions

  private infer(e: Expr, expected?: Type): Type {
    const type = this.inferUncached(e, expected);
    this.types.set(e, type);
    return type;
  }

  /** Check that an expression has the wanted type. */
  private expect(e: Expr, wanted: Type, context: string): void {
    const actual = this.infer(e, wanted);
    if (sameType(actual, wanted)) return;
    let help: string | undefined;
    if (wanted.k === "number" && actual.k === "bool") help = "turn a condition into 0 or 1 with `penalty(...)`, or filter with `where`";
    else if (wanted.k === "bool" && actual.k === "number") help = "compare it with something, e.g. `... <= 10`";
    else if (actual.k === "map" || actual.k === "permutation") help = `look up one entry with \`[...]\`, or aggregate the whole thing`;
    this.error("N201", context, e.span, { label: `this is ${this.article(actual)}`, ...(help === undefined ? {} : { help }) });
  }

  private article(t: Type): string {
    switch (t.k) {
      case "number":
        return "a number";
      case "bool":
        return "a condition";
      case "elem":
        return `a member of ${t.set.name}`;
      case "map":
        return `a table ${showType(t)}`;
      case "set":
        return `the set ${t.set.name}`;
      default:
        return `a ${showType(t)}`;
    }
  }

  private inferUncached(e: Expr, expected?: Type): Type {
    switch (e.kind) {
      case "number":
        return NUMBER;
      case "bool":
        return BOOL;
      case "string":
        if (expected?.k === "elem") return this.member(e, expected.set) === undefined ? ERROR : expected;
        if (expected?.k === "error") return ERROR;
        return this.error("N201", `it is unclear which set "${e.value}" belongs to`, e.span, {
          help: "a string is a member of a set; use it as an index or compare it with a member",
        });
      case "name": {
        const symbol = this.resolve(e);
        if (!symbol) return ERROR;
        switch (symbol.kind) {
          case "set":
            return { k: "set", set: symbol };
          case "soft":
            this.varies = true;
            return NUMBER;
          case "decision":
            this.varies = true;
            return symbol.type;
          case "let":
            this.varies ||= symbol.varies;
            return symbol.type;
          default:
            return symbol.type;
        }
      }
      case "range":
        return this.error("N201", "a range can only be looped over", e.span, { help: "write `all x in 1..5: ...`" });
      case "unary":
        if (e.op === "not") {
          this.expect(e.operand, BOOL, "`not` needs a condition");
          return BOOL;
        }
        this.expect(e.operand, NUMBER, "`-` needs a number");
        return NUMBER;
      case "if": {
        this.expect(e.cond, BOOL, "`if` needs a condition");
        const then = this.infer(e.then, expected);
        this.expect(e.else, then, `both branches of \`if\` must have the same type; the first is ${this.article(then)}`);
        return then;
      }
      case "binary":
        return this.binary(e);
      case "index":
        return this.index(e);
      case "call":
        return this.call(e);
      case "aggregate":
        return this.aggregate(e);
    }
  }

  private binary(e: BinaryExpr): Type {
    switch (e.op) {
      case "and":
      case "or":
      case "implies":
        this.expect(e.left, BOOL, `\`${e.op}\` joins conditions`);
        this.expect(e.right, BOOL, `\`${e.op}\` joins conditions`);
        return BOOL;
      case "+":
      case "-":
      case "*":
      case "/":
      case "mod":
        this.expect(e.left, NUMBER, `\`${e.op}\` needs numbers`);
        this.expect(e.right, NUMBER, `\`${e.op}\` needs numbers`);
        return NUMBER;
      case "==":
      case "!=": {
        // A string literal has no type of its own; the other side decides which set it belongs to.
        const flip = e.left.kind === "string" && e.right.kind !== "string";
        const left = this.infer(flip ? e.right : e.left);
        const right = this.infer(flip ? e.left : e.right, left);
        if (left.k === "error" || right.k === "error") return BOOL;
        const comparable = left.k === "number" || left.k === "bool" || left.k === "elem";
        if (!comparable || !sameType(left, right)) {
          this.error("N201", `cannot compare ${this.article(flip ? right : left)} with ${this.article(flip ? left : right)}`, e.span, {
            label: "these are never equal",
          });
        }
        return BOOL;
      }
      default:
        this.expect(e.left, NUMBER, `\`${e.op}\` compares numbers`);
        this.expect(e.right, NUMBER, `\`${e.op}\` compares numbers`);
        return BOOL;
    }
  }

  private index(e: IndexExpr): Type {
    const target = this.infer(e.target);
    if (target.k === "error") {
      for (const a of e.args) if (a.kind !== "string") this.infer(a);
      return ERROR;
    }
    if (target.k === "permutation") {
      if (e.args.length !== 1) return this.error("N203", "a permutation takes one index", e.span);
      this.expect(e.args[0] as Expr, NUMBER, `\`${e.target.name}\` is indexed by position, counting from 1`);
      return memberType(target.of);
    }
    if (target.k !== "map") {
      return this.error("N201", `\`${e.target.name}\` cannot be indexed`, e.target.span, { label: `this is ${this.article(target)}` });
    }
    if (e.args.length !== target.from.length) {
      const keys = target.from.map((f) => f.name).join(", ");
      return this.error("N203", `\`${e.target.name}\` takes ${target.from.length} ${target.from.length === 1 ? "key" : "keys"} (${keys}), got ${e.args.length}`, e.span);
    }
    e.args.forEach((arg, i) => {
      const set = target.from[i] as SetSymbol;
      this.expect(arg, memberType(set), `\`${e.target.name}\` is indexed by \`${set.name}\``);
      if (arg.kind === "number" && !set.labels && (arg.value < set.lo || arg.value >= set.lo + set.size || !Number.isInteger(arg.value))) {
        this.error("N204", `${arg.raw} is not in \`${set.name}\``, arg.span, { help: `it holds ${set.lo}..${set.lo + set.size - 1}` });
      }
    });
    return target.to;
  }

  private call(e: CallExpr): Type {
    const name = e.callee.text;
    const builtin = Object.hasOwn(BUILTINS, name) ? BUILTINS[name] : undefined;
    if (!builtin) {
      e.args.forEach((a) => a.kind !== "string" && this.infer(a));
      if (this.lookup(name)) return this.error("N201", `\`${name}\` is not a function`, e.callee.span, { help: `use square brackets to look something up: \`${name}[...]\`` });
      return this.error("N200", `unknown function \`${name}\``, e.callee.span, this.suggestion(name, Object.keys(BUILTINS)));
    }
    const arity = (n: number): boolean => {
      if (e.args.length === n) return true;
      this.error("N203", `\`${name}\` takes ${n} ${n === 1 ? "argument" : "arguments"}, got ${e.args.length}`, e.span, { help: builtin.signature });
      return false;
    };
    const wrong = (arg: Expr, what: string, actual: Type): Type =>
      actual.k === "error" ? ERROR : this.error("N201", `\`${name}\` needs ${what}`, arg.span, { label: `this is ${this.article(actual)}`, help: builtin.signature });
    const first = e.args[0] as Expr;
    switch (name) {
      case "abs":
      case "floor":
      case "ceil":
      case "sqrt":
        if (arity(1)) this.expect(first, NUMBER, `\`${name}\` needs a number`);
        return NUMBER;
      case "penalty":
        if (arity(1)) this.expect(first, BOOL, "`penalty` needs a condition");
        return NUMBER;
      case "min":
      case "max":
      case "sum": {
        if (name !== "sum" && e.args.length > 1) {
          for (const a of e.args) this.expect(a, NUMBER, `\`${name}\` needs numbers`);
          return NUMBER;
        }
        if (!arity(1)) return NUMBER;
        const t = this.infer(first);
        if (t.k !== "map" || t.to.k !== "number") wrong(first, "a table or decision with numeric values", t);
        return NUMBER;
      }
      case "distance": {
        const point: Type = { k: "tuple", items: [NUMBER, NUMBER] };
        if (arity(2)) for (const a of e.args) this.expect(a, point, "`distance` needs two points of type (number, number)");
        return NUMBER;
      }
      case "size": {
        if (!arity(1)) return NUMBER;
        const t = this.infer(first);
        if (t.k !== "set") wrong(first, "a set", t);
        return NUMBER;
      }
      case "used":
      case "all_different": {
        const result = name === "used" ? NUMBER : BOOL;
        if (!arity(1)) return result;
        const t = this.infer(first);
        const symbol = first.kind === "name" ? this.refs.get(first) : undefined;
        if (symbol?.kind !== "decision") wrong(first, "a decision", t);
        return result;
      }
      case "position": {
        if (!arity(2)) return NUMBER;
        const t = this.infer(first);
        if (t.k !== "permutation") wrong(first, "a permutation", t);
        else this.expect(e.args[1] as Expr, memberType(t.of), `\`position\` looks for a member of \`${t.of.name}\``);
        return NUMBER;
      }
      default:
        return this.error("N201", `\`${name}\` can only be looped over`, e.span, { help: `write \`sum (a, b) in ${name}(...): ...\`` });
    }
  }

  /** Types of the values one step of a loop produces. */
  private iterate(e: Expr): readonly Type[] {
    if (e.kind === "range") {
      this.expect(e.lo, NUMBER, "the bounds of a range are numbers");
      this.expect(e.hi, NUMBER, "the bounds of a range are numbers");
      return [NUMBER];
    }
    if (e.kind === "call" && (e.callee.text === "pairs" || e.callee.text === "path" || e.callee.text === "cycle")) {
      const name = e.callee.text;
      const arg = e.args[0];
      if (!arg || e.args.length !== 1) {
        this.error("N203", `\`${name}\` takes 1 argument, got ${e.args.length}`, e.span, { help: BUILTINS[name]?.signature ?? "" });
        return [ERROR, ERROR];
      }
      const t = this.infer(arg);
      const set = name === "pairs" ? (t.k === "set" ? t.set : undefined) : t.k === "permutation" ? t.of : undefined;
      if (!set) {
        if (t.k !== "error") {
          this.error("N201", `\`${name}\` needs a ${name === "pairs" ? "set" : "permutation"}`, arg.span, { label: `this is ${this.article(t)}` });
        }
        return [ERROR, ERROR];
      }
      return [memberType(set), memberType(set)];
    }
    const t = this.infer(e);
    if (t.k === "set") return [memberType(t.set)];
    if (t.k === "rows") return t.items;
    if (t.k !== "error") {
      this.error("N201", "this cannot be looped over", e.span, {
        label: `this is ${this.article(t)}`,
        help: t.k === "map" ? `loop over its keys: \`x in ${t.from[0]?.name}\`` : "loop over a set, a range such as `1..5`, or a list of tuples",
      });
    }
    return [ERROR];
  }

  private aggregate(e: AggregateExpr): Type {
    const locals: LocalSymbol[] = [];
    for (const binder of e.binders) {
      const types = this.iterate(binder.source);
      if (types[0]?.k !== "error" && types.length !== binder.names.length) {
        this.error("N203", `each step gives ${types.length} ${types.length === 1 ? "value" : "values"}, but ${binder.names.length} ${binder.names.length === 1 ? "name is" : "names are"} bound`, binder.span, {
          help: types.length === 1 ? "write `x in S`" : `write \`(${types.map((_, i) => "abcdefgh"[i] ?? `x${i}`).join(", ")}) in ...\``,
        });
      }
      const scope = new Map<string, LocalSymbol>();
      binder.names.forEach((name, i) => {
        const local: LocalSymbol = { kind: "local", name: name.text, span: name.span, used: false, type: types[i] ?? ERROR };
        this.refs.set(name, local);
        if (name.text === "_") return;
        const earlier = scope.get(name.text) ?? this.lookup(name.text);
        if (earlier) {
          this.error("N202", `\`${name.text}\` is already defined`, name.span, {
            related: { span: earlier.span, label: "first defined here" },
            help: "give the loop variable another name",
          });
        }
        scope.set(name.text, local);
        locals.push(local);
      });
      this.scopes.push(scope);
    }
    if (e.where) this.expect(e.where, BOOL, "`where` needs a condition");
    const logical = e.op === "all" || e.op === "any";
    if (e.body) this.expect(e.body, logical ? BOOL : NUMBER, logical ? `\`${e.op}\` needs a condition` : `\`${e.op}\` needs a number`);
    for (const binder of e.binders) {
      this.scopes.pop();
      for (const name of binder.names) this.closed.set(name.text, name.span);
    }
    for (const local of locals) {
      if (!local.used && !local.name.startsWith("_") && !this.hasErrors()) {
        this.warn("N300", `loop variable \`${local.name}\` is never used`, local.span, { help: "rename it to `_` if that is intended" });
      }
    }
    return logical ? BOOL : NUMBER;
  }
}
