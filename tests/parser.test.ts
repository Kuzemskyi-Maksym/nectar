import { describe, expect, it } from "vitest";
import type { Expr } from "../src/lang/ast";
import { parse } from "../src/lang/parser";
import { format, printExpr } from "../src/lang/printer";
import { Source } from "../src/lang/source";
import { EXAMPLES, example } from "./helpers";

/** AST without positions, so golden files show structure only. */
const shape = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value, (key, v: unknown) => (key === "span" || key === "comments" ? undefined : v)));

function expr(text: string): Expr {
  const { program, diagnostics } = parse(`let x = ${text}`);
  expect(diagnostics, text).toEqual([]);
  const [s] = program.statements;
  if (s?.kind !== "let") throw new Error("expected a let");
  return s.value;
}

/** Fully parenthesised form, to see how operators group. */
function group(e: Expr): string {
  switch (e.kind) {
    case "binary":
      return `(${group(e.left)} ${e.op} ${group(e.right)})`;
    case "unary":
      return `(${e.op} ${group(e.operand)})`;
    case "aggregate":
      return `{${e.op}${e.where ? ` where ${group(e.where)}` : ""}${e.body ? `: ${group(e.body)}` : ""}}`;
    default:
      return printExpr(e);
  }
}

describe("parser", () => {
  it.each(EXAMPLES)("golden AST of %s", async (file) => {
    const { program, diagnostics } = parse(example(file));
    expect(diagnostics).toEqual([]);
    await expect(`${JSON.stringify(shape(program), null, 1)}\n`).toMatchFileSnapshot(`golden/ast/${file}.json`);
  });

  it.each([
    ["1 + 2 * 3", "(1 + (2 * 3))"],
    ["1 - 2 - 3", "((1 - 2) - 3)"],
    ["-a * b", "((- a) * b)"],
    ["not a == b and c", "((not (a == b)) and c)"],
    ["a implies b implies c", "(a implies (b implies c))"],
    ["a or b and c implies d", "((a or (b and c)) implies d)"],
    ["a + 7 mod 3", "(a + (7 mod 3))"],
    ["sum i in S: a * b + c", "({sum: (a * b)} + c)"],
    ["sum i in S: a <= c", "({sum: a} <= c)"],
    ["all i in S: a and b", "{all: (a and b)}"],
    ["(count i in S where a == b) <= c", "({count where (a == b)} <= c)"],
    ["max(a, b) + max i in S: c", "(max(a, b) + {max: c})"],
  ])("%s groups as %s", (text, grouped) => {
    expect(group(expr(text))).toBe(grouped);
  });

  it("recovers after an error and reports the next one too", () => {
    const { program, diagnostics } = parse("set A = [1]\nlet b = 2\nlet c = * 3\nlet d = 4");
    expect(diagnostics.map((d) => d.code)).toEqual(["N101", "N105"]);
    expect(program.statements.map((s) => s.kind)).toEqual(["let", "let"]);
  });
});

describe("formatter", () => {
  const format1 = (text: string): string => format(parse(text).program, new Source(text));

  it.each(EXAMPLES)("%s is already formatted", (file) => {
    expect(format1(example(file))).toBe(example(file));
  });

  it("keeps comments and single blank lines", () => {
    const text = "#top\n\n\nset   A=1..3 # why\nlet b = [\n"; // the broken last line is dropped by this direct call only
    expect(format1(text)).toBe("#top\n\nset A = 1..3  # why\n");
    expect(format1('set A = [\n  "x", # first\n  "y"]\n# end')).toBe('# first\nset A = ["x", "y"]\n# end\n');
  });

  it("keeps the meaning of random expressions and is stable", () => {
    let seed = 1;
    const rnd = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    const span = { start: 0, end: 0 };
    const ops = ["implies", "or", "and", "==", "<", "+", "-", "*", "/", "mod"] as const;
    const make = (depth: number): Expr => {
      const pick = depth === 0 ? rnd(2) : rnd(9);
      const name = (text: string): { text: string; span: typeof span } => ({ text, span });
      if (pick === 0) return { kind: "number", value: 7, raw: "7", span };
      if (pick === 1) return { kind: "name", name: "abc"[rnd(3)] ?? "a", span };
      if (pick <= 4) return { kind: "binary", op: ops[rnd(ops.length)] ?? "+", left: make(depth - 1), right: make(depth - 1), span };
      if (pick === 5) return { kind: "unary", op: rnd(2) ? "-" : "not", operand: make(depth - 1), span };
      if (pick === 6) return { kind: "if", cond: make(depth - 1), then: make(depth - 1), else: make(depth - 1), span };
      if (pick === 7) return { kind: "call", callee: name("max"), args: [make(depth - 1), make(depth - 1)], span };
      const op = (["all", "any", "sum", "count", "min", "max"] as const)[rnd(6)] ?? "sum";
      const binders = [{ names: [name("i")], tuple: false, source: { kind: "name" as const, name: "S", span }, span }];
      return { kind: "aggregate", op, binders, where: rnd(2) ? make(depth - 1) : undefined, body: op === "count" ? undefined : make(depth - 1), span };
    };
    for (let i = 0; i < 3000; i++) {
      const tree = make(4);
      const text = printExpr(tree);
      const again = expr(text);
      expect(shape(again), text).toEqual(shape(tree));
      expect(printExpr(again)).toBe(text);
    }
  });
});
