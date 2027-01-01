import { describe, expect, it } from "vitest";
import { Source } from "../src/index";
import { lex } from "../src/lang/lexer";

const texts = (s: string): string[] => lex(s).tokens.slice(0, -1).map((t) => `${t.kind}:${t.text}`);

describe("lexer", () => {
  it("separates ranges from decimals", () => {
    expect(texts("1..6 2.5 10_000")).toEqual(["number:1", "punct:..", "number:6", "number:2.5", "number:10_000"]);
  });

  it("knows keywords, names and two-character operators", () => {
    expect(texts("decide slot -> x_1 != <=")).toEqual(["keyword:decide", "ident:slot", "punct:->", "ident:x_1", "punct:!=", "punct:<="]);
  });

  it("accepts names in any script and unescapes strings", () => {
    expect(texts('кімната "a \\"b\\" \\\\"')).toEqual(["ident:кімната", 'string:a "b" \\']);
  });

  it("reports line and column", () => {
    const text = "set A = 1..2\r\n  let b";
    const token = lex(text).tokens.find((t) => t.text === "b");
    expect(new Source(text).position(token?.span.start ?? 0)).toEqual({ line: 2, col: 7 });
  });

  it("keeps comments and whether they stand alone", () => {
    const { comments } = lex("# one\nlet a = 1 # two\n");
    expect(comments.map((c) => [c.text, c.ownLine])).toEqual([[" one", true], [" two", false]]);
  });

  it.each([
    ['"abc', "N001"],
    ["3apples", "N002"],
    ["a && b", "N003"],
    ["a § b", "N003"],
  ])("rejects %s", (text, code) => {
    expect(lex(text).diagnostics.map((d) => d.code)).toEqual([code]);
  });
});
