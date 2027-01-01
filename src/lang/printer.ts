import type { BinaryOp, DataValue, Expr, Program, Stmt, TypeExpr } from "./ast";
import type { Source } from "./source";

const WIDTH = 72;

const POWER: Readonly<Record<BinaryOp, number>> = {
  implies: 10, or: 20, and: 30,
  "==": 50, "!=": 50, "<": 50, "<=": 50, ">": 50, ">=": 50,
  "+": 60, "-": 60, "*": 70, "/": 70, mod: 70,
};

const quote = (s: string): string => `"${s.replace(/["\\]/g, "\\$&")}"`;

function power(e: Expr): number {
  switch (e.kind) {
    case "binary":
      return POWER[e.op];
    case "unary":
      return e.op === "not" ? 40 : 80;
    case "aggregate":
    case "if":
      return 0;
    default:
      return 100;
  }
}

/** Expressions that swallow everything to their right, so they need parentheses unless they come last. */
const isOpenEnded = (e: Expr): boolean =>
  e.kind === "aggregate" ||
  e.kind === "if" ||
  (e.kind === "binary" && isOpenEnded(e.right)) ||
  (e.kind === "unary" && isOpenEnded(e.operand));

const isNumericAggregate = (e: Expr): boolean =>
  e.kind === "aggregate" && (e.op === "sum" || e.op === "min" || e.op === "max") && !(e.body && isOpenEnded(e.body));

export function printExpr(e: Expr): string {
  const wrap = (child: Expr, needed: boolean): string => (needed ? `(${printExpr(child)})` : printExpr(child));
  switch (e.kind) {
    case "number":
      return e.raw;
    case "bool":
      return String(e.value);
    case "string":
      return quote(e.value);
    case "name":
      return e.name;
    case "index":
      return `${e.target.name}[${e.args.map(printExpr).join(", ")}]`;
    case "call":
      return `${e.callee.text}(${e.args.map(printExpr).join(", ")})`;
    case "range":
      return `${printExpr(e.lo)}..${printExpr(e.hi)}`;
    case "unary": {
      const tight = e.operand.kind !== "aggregate" && e.operand.kind !== "if" && power(e.operand) < power(e);
      return (e.op === "not" ? "not " : "-") + wrap(e.operand, tight || (e.op === "-" && e.operand.kind === "unary"));
    }
    case "if":
      return `if ${printExpr(e.cond)} then ${printExpr(e.then)} else ${printExpr(e.else)}`;
    case "binary": {
      const p = POWER[e.op];
      const rightAssoc = e.op === "implies";
      const leftOpen = isOpenEnded(e.left) && !(isNumericAggregate(e.left) && p <= 60);
      const left = wrap(e.left, leftOpen || (!isNumericAggregate(e.left) && (rightAssoc || p === 50 ? power(e.left) <= p : power(e.left) < p)));
      const rightOpen = e.right.kind === "aggregate" || e.right.kind === "if";
      const right = wrap(e.right, !rightOpen && (rightAssoc ? power(e.right) < p : power(e.right) <= p));
      return `${left} ${e.op} ${right}`;
    }
    case "aggregate": {
      const binders = e.binders.map((b) => {
        const names = b.names.map((n) => n.text).join(", ");
        return `${b.tuple ? `(${names})` : names} in ${printExpr(b.source)}`;
      });
      const head = `${e.op} ${binders.join(", ")}${e.where ? ` where ${printExpr(e.where)}` : ""}`;
      if (!e.body) return head;
      const closed = e.op === "all" || e.op === "any";
      const open = e.body.kind === "aggregate" || e.body.kind === "if";
      return `${head}: ${wrap(e.body, !closed && !open && power(e.body) < 70)}`;
    }
  }
}

function printType(t: TypeExpr): string {
  switch (t.kind) {
    case "named":
      return t.name;
    case "tuple":
      return `(${t.items.map(printType).join(", ")})`;
    case "rows":
      return `${t.form}<${t.items.map(printType).join(", ")}>`;
    case "map": {
      const from = t.from.map(printType).join(", ");
      return `${t.from.length === 1 ? from : `(${from})`} -> ${printType(t.to)}`;
    }
  }
}

/** Print on one line if it fits, otherwise fill lines with as many items as fit. */
function fill(open: string, items: string[], close: string, column: number): string {
  const flat = `${open}${items.join(", ")}${close}`;
  if (column + flat.length <= WIDTH) return flat;
  const lines: string[] = [];
  let line = " ";
  for (const item of items) {
    if (line.trim() !== "" && line.length + item.length + 2 > WIDTH) {
      lines.push(line);
      line = " ";
    }
    line += ` ${item},`;
  }
  lines.push(line);
  return `${open}\n${lines.join("\n")}\n${close}`;
}

function printData(v: DataValue, column: number): string {
  switch (v.kind) {
    case "expr":
      return printExpr(v.expr);
    case "tuple":
      return `(${v.items.map((i) => printData(i, 0)).join(", ")})`;
    case "list":
      return fill("[", v.items.map((i) => printData(i, 0)), "]", column);
    case "map": {
      const entries = v.entries.map((e) => `${printData(e.key, 0)}: ${printData(e.value, 0)}`);
      if (v.fallback) entries.push(`else: ${printData(v.fallback, 0)}`);
      return fill("{", entries, "}", column);
    }
  }
}

export function printStatement(s: Stmt): string {
  switch (s.kind) {
    case "problem":
      return `problem ${s.name.text}`;
    case "set": {
      const head = `set ${s.name.text} = `;
      if (s.value.kind === "range") return head + printExpr(s.value);
      return head + fill("[", s.value.items.map((i) => quote(i.value)), "]", head.length);
    }
    case "data": {
      const head = `data ${s.name.text}: ${printType(s.type)} = `;
      return head + printData(s.value, head.length);
    }
    case "let":
      return `let ${s.name.text} = ${printExpr(s.value)}`;
    case "decide": {
      if (s.shape.kind === "permutation") return `decide ${s.name.text}: permutation of ${s.shape.of.text}`;
      const from = s.shape.from.map((n) => n.text).join(", ");
      const keys = s.shape.from.length === 1 ? from : `(${from})`;
      return `decide ${s.name.text}: ${keys} -> ${s.shape.distinct ? "distinct " : ""}${s.shape.to.text}`;
    }
    case "hard":
      return `hard ${s.name ? `${s.name.text}: ` : ""}${printExpr(s.expr)}`;
    case "soft": {
      const head = [s.name?.text, s.weight ? `weight ${printExpr(s.weight)}` : undefined].filter(Boolean).join(" ");
      return `soft ${head ? `${head}: ` : ""}${printExpr(s.expr)}`;
    }
    case "objective":
      return `${s.sense} ${printExpr(s.expr)}`;
    case "show":
      return `show ${s.target.text} as ${s.view.text}${s.using ? `(${s.using.text})` : ""}`;
    case "solve": {
      const args = s.args.map((a) => `${a.name.text} = ${printExpr(a.value)}`).join(", ");
      return `solve with ${s.backend.text}${args ? `(${args})` : ""}`;
    }
  }
}

/**
 * Canonical layout of a program. Blank lines between statements survive (at most one), and so does
 * every comment: one written inside a statement moves to the line above that statement.
 */
export function format(program: Program, source: Source): string {
  const out: string[] = [];
  let comment = 0;
  let previousLine = 0;
  const blankBefore = (offset: number): void => {
    if (out.length > 0 && source.position(offset).line > previousLine + 1) out.push("");
  };
  const commentsBefore = (limit: number): void => {
    for (let c = program.comments[comment]; c && c.span.start < limit; c = program.comments[++comment]) {
      blankBefore(c.span.start);
      out.push(`#${c.text}`);
      previousLine = source.position(c.span.start).line;
    }
  };
  for (const s of program.statements) {
    commentsBefore(s.span.start);
    blankBefore(s.span.start);
    const endLine = source.position(s.span.end).line;
    commentsBefore(s.span.end);
    let text = printStatement(s);
    const trailing = program.comments[comment];
    if (trailing && !trailing.ownLine && source.position(trailing.span.start).line === endLine) {
      text += `  #${trailing.text}`;
      comment++;
    }
    out.push(text);
    previousLine = endLine;
  }
  commentsBefore(Infinity);
  return out.length === 0 ? "" : `${out.join("\n")}\n`;
}
