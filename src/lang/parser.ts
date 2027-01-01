import type {
  AggregateOp,
  BinaryOp,
  Binder,
  DataValue,
  Expr,
  MapEntry,
  Name,
  Program,
  Stmt,
  StringExpr,
  TypeExpr,
} from "./ast";
import { didYouMean, type Diagnostic } from "./diagnostics";
import { lex, STATEMENT_KEYWORDS, type Token } from "./lexer";
import { join, type Span } from "./source";

/** Unwinds to the statement loop, which then skips to the next statement. */
class ParseFailure extends Error {
  constructor(readonly diagnostic: Diagnostic) {
    super(diagnostic.message);
  }
}

/** Binding powers of the infix operators; a higher number binds tighter. */
const INFIX: Readonly<Record<string, number>> = {
  implies: 10,
  or: 20,
  and: 30,
  "==": 50,
  "!=": 50,
  "<": 50,
  "<=": 50,
  ">": 50,
  ">=": 50,
  "+": 60,
  "-": 60,
  "*": 70,
  "/": 70,
  mod: 70,
};
const NOT_POWER = 40;
const COMPARISON_POWER = 50;
const PRODUCT_POWER = 70;
const MINUS_POWER = 80;

const STATEMENTS: ReadonlySet<string> = new Set(STATEMENT_KEYWORDS);
const AGGREGATES: ReadonlySet<string> = new Set(["all", "any", "sum", "count", "min", "max"]);

export interface ParseResult {
  readonly program: Program;
  readonly diagnostics: Diagnostic[];
}

export function parse(text: string): ParseResult {
  const { tokens, comments, diagnostics } = lex(text);
  const parser = new Parser(tokens, diagnostics);
  return { program: { statements: parser.program(), comments }, diagnostics };
}

class Parser {
  private pos = 0;
  /** Inside the `where` of an aggregate whose `:` is still to come. */
  private awaitingBody = 0;

  constructor(
    private readonly tokens: Token[],
    private readonly diagnostics: Diagnostic[],
  ) {}

  // -------------------------------------------------------------- token helpers

  private peek(ahead = 0): Token {
    return this.tokens[Math.min(this.pos + ahead, this.tokens.length - 1)] as Token;
  }

  private next(): Token {
    const token = this.peek();
    if (token.kind !== "eof") this.pos++;
    return token;
  }

  private previousEnd(): number {
    return this.tokens[this.pos - 1]?.span.end ?? 0;
  }

  private spanFrom(start: number): Span {
    return { start, end: this.previousEnd() };
  }

  private at(text: string, ahead = 0): boolean {
    const token = this.peek(ahead);
    return token.text === text && token.kind !== "string" && token.kind !== "eof";
  }

  private accept(text: string): boolean {
    if (!this.at(text)) return false;
    this.pos++;
    return true;
  }

  private fail(code: string, message: string, span: Span, extra: Partial<Diagnostic> = {}): never {
    throw new ParseFailure({ severity: "error", code, message, span, ...extra });
  }

  private describe(token: Token): string {
    if (token.kind === "eof") return "the end of the file";
    if (token.kind === "string") return `the string "${token.text}"`;
    return token.kind === "keyword" ? `the keyword \`${token.text}\`` : `\`${token.text}\``;
  }

  private expect(text: string, context: string, help?: string): Token {
    if (this.at(text)) return this.next();
    const found = this.peek();
    return this.fail("N101", `expected \`${text}\` ${context}, found ${this.describe(found)}`, found.span, {
      label: `expected \`${text}\``,
      ...(help === undefined ? {} : { help }),
    });
  }

  private name(what: string): Name {
    const token = this.peek();
    if (token.kind === "ident") {
      this.next();
      return { text: token.text, span: token.span };
    }
    return this.fail("N101", `expected ${what}, found ${this.describe(token)}`, token.span, {
      label: "expected a name",
      ...(token.kind === "keyword" ? { help: `\`${token.text}\` is a reserved word; pick another name` } : {}),
    });
  }

  /** Comma-separated items up to a closing token; a trailing comma is allowed. */
  private list<T>(close: string, context: string, item: () => T): T[] {
    const items: T[] = [];
    while (!this.at(close)) {
      items.push(item());
      if (!this.accept(",")) break;
    }
    this.expect(close, context, `separate items with commas and close with \`${close}\``);
    return items;
  }

  // -------------------------------------------------------------- statements

  program(): Stmt[] {
    const statements: Stmt[] = [];
    while (this.peek().kind !== "eof") {
      const before = this.pos;
      try {
        statements.push(this.statement());
      } catch (error) {
        if (!(error instanceof ParseFailure)) throw error;
        this.diagnostics.push(error.diagnostic);
        this.awaitingBody = 0;
        if (this.pos === before) this.pos++;
        while (this.peek().kind !== "eof" && !this.atStatement()) this.pos++;
      }
    }
    return statements;
  }

  private atStatement(): boolean {
    const token = this.peek();
    return token.kind === "keyword" && STATEMENTS.has(token.text);
  }

  private statement(): Stmt {
    const token = this.peek();
    const start = token.span.start;
    if (!this.atStatement()) {
      const guess = token.kind === "ident" ? didYouMean(token.text, STATEMENT_KEYWORDS) : undefined;
      return this.fail("N100", `expected a statement, found ${this.describe(token)}`, token.span, {
        label: "a statement cannot start here",
        help:
          guess === undefined
            ? `statements start with one of: ${STATEMENT_KEYWORDS.join(", ")}`
            : `did you mean \`${guess}\`?`,
        ...(guess === undefined ? {} : { fix: guess }),
      });
    }
    this.next();
    switch (token.text) {
      case "problem":
        return { kind: "problem", name: this.name("a problem name"), span: this.spanFrom(start) };
      case "set":
        return this.set(start);
      case "data": {
        const name = this.name("a data name");
        this.expect(":", "after the data name", "every data table states its type, e.g. `data price: Items -> number = {...}`");
        const type = this.type();
        this.expect("=", "after the type");
        const value = this.dataValue();
        return { kind: "data", name, type, value, span: this.spanFrom(start) };
      }
      case "let": {
        const name = this.name("a name");
        this.expect("=", "after the name");
        const value = this.expression();
        return { kind: "let", name, value, span: this.spanFrom(start) };
      }
      case "decide":
        return this.decide(start);
      case "hard": {
        const name = this.peek().kind === "ident" && this.at(":", 1) ? this.name("a name") : undefined;
        if (name) this.next();
        const expr = this.expression();
        return { kind: "hard", name, expr, span: this.spanFrom(start) };
      }
      case "soft":
        return this.soft(start);
      case "minimize":
      case "maximize": {
        const expr = this.expression();
        return { kind: "objective", sense: token.text, expr, span: this.spanFrom(start) };
      }
      case "show": {
        const target = this.name("the decision to show");
        this.expectWord("as", "after the decision name");
        const view = this.name("a view");
        let using: Name | undefined;
        if (this.accept("(")) {
          using = this.name("a data table");
          this.expect(")", "after the data table");
        }
        return { kind: "show", target, view, using, span: this.spanFrom(start) };
      }
      default:
        return this.solve(start);
    }
  }

  private expectWord(word: string, context: string): void {
    if (this.peek().kind === "ident" && this.peek().text === word) this.next();
    else this.expect(word, context);
  }

  private set(start: number): Stmt {
    const name = this.name("a set name");
    this.expect("=", "after the set name");
    const from = this.peek().span.start;
    if (this.accept("[")) {
      const items = this.list("]", "at the end of the set", (): StringExpr => {
        const token = this.peek();
        if (token.kind !== "string") {
          this.fail("N101", `expected a string, found ${this.describe(token)}`, token.span, {
            label: "set members are strings",
            help: token.kind === "ident" ? `add quotes: "${token.text}"` : "for a set of numbers write a range, e.g. `1..6`",
            ...(token.kind === "ident" ? { fix: `"${token.text}"` } : {}),
          });
        }
        this.next();
        return { kind: "string", value: token.text, span: token.span };
      });
      const value = { kind: "labels" as const, items, span: this.spanFrom(from) };
      return { kind: "set", name, value, span: this.spanFrom(start) };
    }
    const value = this.iterable();
    if (value.kind !== "range") {
      this.fail("N102", "a set is a list of strings or a range of whole numbers", value.span, {
        help: 'write `set S = ["a", "b"]` or `set S = 1..6`',
      });
    }
    return { kind: "set", name, value, span: this.spanFrom(start) };
  }

  private decide(start: number): Stmt {
    const name = this.name("a decision name");
    this.expect(":", "after the decision name", "write `decide slot: Exams -> Slots`");
    if (this.at("permutation")) {
      this.next();
      this.expectWord("of", "after `permutation`");
      const of = this.name("a set name");
      return { kind: "decide", name, shape: { kind: "permutation", of }, span: this.spanFrom(start) };
    }
    const from = this.accept("(")
      ? this.list(")", "after the decision's keys", () => this.name("a set name"))
      : [this.name("a set name")];
    this.expect("->", "between what is decided and its possible values", "write `decide slot: Exams -> Slots`");
    const distinct = this.at("distinct") && this.peek(1).kind === "ident";
    if (distinct) this.next();
    if (this.peek().kind === "number") {
      this.fail("N102", "the values of a decision must be a named set", this.peek().span, {
        help: "declare the range first: `set Slots = 1..6`, then write `-> Slots`",
      });
    }
    const to = this.name("a set name");
    return { kind: "decide", name, shape: { kind: "map", from, distinct, to }, span: this.spanFrom(start) };
  }

  private soft(start: number): Stmt {
    let name: Name | undefined;
    if (this.peek().kind === "ident" && (this.at(":", 1) || (this.at("weight", 1) && !this.at(":", 2)))) {
      name = this.name("a name");
    }
    let weight: Expr | undefined;
    // `soft weight 2: ...` has a weight and no name; a call such as `soft penalty(...)` has neither.
    if (this.at("weight") && !this.at("[", 1)) {
      this.next();
      weight = this.expression();
    }
    if (name || weight) this.expect(":", "before the soft constraint", "write `soft gaps weight 2: ...`");
    const expr = this.expression();
    return { kind: "soft", name, weight, expr, span: this.spanFrom(start) };
  }

  private solve(start: number): Stmt {
    this.expectWord("with", "after `solve`");
    const backend = this.name("a solver name");
    const args = this.accept("(")
      ? this.list(")", "after the solver settings", () => {
          const name = this.name("a setting name");
          this.expect("=", "after the setting name");
          return { name, value: this.expression() };
        })
      : [];
    return { kind: "solve", backend, args, span: this.spanFrom(start) };
  }

  // -------------------------------------------------------------- types and data

  private type(): TypeExpr {
    const start = this.peek().span.start;
    const simple = this.simpleType();
    if (!this.accept("->")) return simple;
    const from = simple.kind === "tuple" ? simple.items : [simple];
    return { kind: "map", from, to: this.simpleType(), span: this.spanFrom(start) };
  }

  private simpleType(): TypeExpr {
    const start = this.peek().span.start;
    if (this.accept("(")) {
      const items = this.list(")", "after the tuple type", () => this.simpleType());
      return { kind: "tuple", items, span: this.spanFrom(start) };
    }
    const name = this.name("a type");
    if ((name.text === "pairs" || name.text === "tuples") && this.accept("<")) {
      const items = this.list(">", "after the element types", () => this.simpleType());
      return { kind: "rows", form: name.text, items, span: this.spanFrom(start) };
    }
    return { kind: "named", name: name.text, span: name.span };
  }

  private dataValue(): DataValue {
    const start = this.peek().span.start;
    if (this.accept("[")) {
      const items = this.list("]", "at the end of the list", () => this.dataValue());
      return { kind: "list", items, span: this.spanFrom(start) };
    }
    if (this.accept("{")) {
      const entries: MapEntry[] = [];
      let fallback: DataValue | undefined;
      while (!this.at("}")) {
        if (this.accept("else")) {
          this.expect(":", "after `else`");
          fallback = this.dataValue();
        } else {
          const key = this.dataValue();
          this.expect(":", "between a key and its value");
          entries.push({ key, value: this.dataValue() });
        }
        if (!this.accept(",")) break;
      }
      this.expect("}", "at the end of the table", "separate entries with commas and close with `}`");
      return { kind: "map", entries, fallback, span: this.spanFrom(start) };
    }
    if (this.at("(")) {
      const save = this.pos;
      this.next();
      const items = this.list(")", "at the end of the tuple", () => this.dataValue());
      if (items.length > 1) return { kind: "tuple", items, span: this.spanFrom(start) };
      this.pos = save;
    }
    const expr = this.expression();
    return { kind: "expr", expr, span: expr.span };
  }

  // -------------------------------------------------------------- expressions (Pratt)

  /** An expression, optionally followed by `..` and an upper bound. */
  private iterable(): Expr {
    const lo = this.expression(COMPARISON_POWER);
    if (!this.accept("..")) return lo;
    const hi = this.expression(COMPARISON_POWER);
    return { kind: "range", lo, hi, span: join(lo.span, hi.span) };
  }

  private expression(minPower = 0): Expr {
    let left = this.prefix();
    for (;;) {
      const token = this.peek();
      const power = token.kind === "punct" || token.kind === "keyword" ? INFIX[token.text] : undefined;
      if (power === undefined || power <= minPower) return left;
      this.next();
      // `implies` groups to the right, everything else to the left.
      const right = this.expression(token.text === "implies" ? power - 1 : power);
      left = { kind: "binary", op: token.text as BinaryOp, left, right, span: join(left.span, right.span) };
      const following = this.peek();
      if (power === COMPARISON_POWER && following.kind === "punct" && INFIX[following.text] === COMPARISON_POWER) {
        this.fail("N103", "comparisons cannot be chained", following.span, {
          label: "second comparison",
          help: "join two comparisons with `and`, or put the inner expression in parentheses, e.g. `(count s in S where room[s] == r) <= 3`",
        });
      }
    }
  }

  private prefix(): Expr {
    const token = this.peek();
    const start = token.span.start;
    if (AGGREGATES.has(token.text) && token.kind !== "string") {
      if (this.binderFollows()) return this.aggregate();
      if (token.kind === "keyword" && !(token.text === "sum" && this.at("(", 1))) {
        this.fail("N104", `\`${token.text}\` needs something to range over`, token.span, {
          help: `write \`${token.text} x in S${token.text === "count" ? " where ..." : ": ..."}\``,
        });
      }
    }
    this.next();
    switch (token.kind) {
      case "number":
        return { kind: "number", value: Number(token.text.replaceAll("_", "")), raw: token.text, span: token.span };
      case "string":
        return { kind: "string", value: token.text, span: token.span };
      case "ident":
        return this.postfix(token);
      case "keyword":
        if (token.text === "sum") return this.postfix(token);
        if (token.text === "true" || token.text === "false") {
          return { kind: "bool", value: token.text === "true", span: token.span };
        }
        if (token.text === "not") {
          const operand = this.expression(NOT_POWER);
          return { kind: "unary", op: "not", operand, span: this.spanFrom(start) };
        }
        if (token.text === "if") {
          const cond = this.expression();
          this.expect("then", "after the condition");
          const then = this.expression();
          this.expect("else", "after the `then` branch", "an `if` always needs both branches");
          const otherwise = this.expression();
          return { kind: "if", cond, then, else: otherwise, span: this.spanFrom(start) };
        }
        break;
      case "punct":
        if (token.text === "-") {
          const operand = this.expression(MINUS_POWER);
          return { kind: "unary", op: "-", operand, span: this.spanFrom(start) };
        }
        if (token.text === "(") {
          const inner = this.expression();
          this.expect(")", "to close the parenthesis");
          return { ...inner, span: this.spanFrom(start) };
        }
        break;
      case "eof":
        break;
    }
    this.pos = Math.max(0, this.tokens.indexOf(token));
    return this.fail("N105", `expected an expression, found ${this.describe(token)}`, token.span, {
      label: "expected an expression",
    });
  }

  private postfix(token: Token): Expr {
    const start = token.span.start;
    if (this.accept("(")) {
      const args = this.list(")", "after the arguments", () => this.expression());
      return { kind: "call", callee: { text: token.text, span: token.span }, args, span: this.spanFrom(start) };
    }
    const target = { kind: "name" as const, name: token.text, span: token.span };
    if (!this.accept("[")) return target;
    const args = this.list("]", "after the index", () => this.expression());
    return { kind: "index", target, args, span: this.spanFrom(start) };
  }

  /** Is the token at the cursor followed by `x in` or `(a, b) in`? */
  private binderFollows(): boolean {
    if (this.peek(1).kind === "ident") return this.at("in", 2);
    if (!this.at("(", 1)) return false;
    let ahead = 2;
    while (this.peek(ahead).kind === "ident" || this.at(",", ahead)) ahead++;
    return this.at(")", ahead) && this.at("in", ahead + 1);
  }

  private aggregate(): Expr {
    const token = this.next();
    const op = token.text as AggregateOp;
    const binders: Binder[] = [];
    binders.push(this.binder());
    // In `max(count x in S, 2)` the comma belongs to the call, so look for another loop variable first.
    while (this.at(",") && this.binderFollows()) {
      this.next();
      binders.push(this.binder());
    }
    let where: Expr | undefined;
    if (this.accept("where")) {
      const waits = op === "count" ? 0 : 1;
      this.awaitingBody += waits;
      where = this.expression();
      this.awaitingBody -= waits;
    }
    let body: Expr | undefined;
    if (op === "count") {
      if (this.at(":") && this.awaitingBody === 0) {
        this.fail("N104", "`count` has no body", this.peek().span, {
          help: "put the condition after `where`: `count x in S where ...`",
        });
      }
    } else {
      this.expect(":", `before the body of \`${op}\``);
      // Like the sigma sign in mathematics, `sum x in S: a * b + c` means `(sum x in S: a * b) + c`.
      body = this.expression(op === "all" || op === "any" ? 0 : PRODUCT_POWER - 1);
    }
    return { kind: "aggregate", op, binders, where, body, span: this.spanFrom(token.span.start) };
  }

  private binder(): Binder {
    const start = this.peek().span.start;
    const tuple = this.accept("(");
    const names = tuple
      ? this.list(")", "after the loop variables", () => this.name("a variable name"))
      : [this.name("a variable name")];
    this.expect("in", "after the loop variable");
    const source = this.iterable();
    return { names, tuple, source, span: this.spanFrom(start) };
  }
}
