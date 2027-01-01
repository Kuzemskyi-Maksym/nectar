import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STEPS } from "../playground/src/tutorial";
import { BUILTINS, compile, formatText, solve } from "../src/index";
import { EXPRESSION_KEYWORDS, STATEMENT_KEYWORDS } from "../src/lang/lexer";

const DOCS = ["README.md", ...readdirSync("docs").filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`)];
/** Complete programs are fenced as ```nectar; fragments use ```text. */
const programs = DOCS.flatMap((file) =>
  [...readFileSync(file, "utf8").replaceAll("\r\n", "\n").matchAll(/```nectar\n([\s\S]*?)```/g)].map((m, i) => ({ name: `${file} #${i + 1}`, code: m[1] ?? "" })),
);

describe("documentation", () => {
  it("contains programs to check", () => expect(programs.length).toBeGreaterThan(5));

  it.each([...programs, ...STEPS.map((s) => ({ name: `tutorial: ${s.title}`, code: s.code }))])("$name compiles, is formatted and solvable", ({ code }) => {
    const { diagnostics, model } = compile(code);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(formatText(code)).toBe(code);
    expect(model && solve(model).feasible).toBe(true);
  });

  it("the specification mentions every keyword, function and diagnostic code", () => {
    const spec = readFileSync("docs/language-spec.md", "utf8");
    for (const word of [...STATEMENT_KEYWORDS, ...EXPRESSION_KEYWORDS, ...Object.keys(BUILTINS)]) expect(spec, word).toContain(word);
    const code = ["lexer", "parser", "checker", "diagnostics"].map((f) => readFileSync(`src/lang/${f}.ts`, "utf8")).join("");
    for (const [, id] of code.matchAll(/"(N\d{3})"/g)) expect(spec).toContain(`\`${id}\``);
  });

  it("the VS Code grammar knows every keyword and function", () => {
    const grammar = readFileSync("editors/vscode/syntaxes/nectar.tmLanguage.json", "utf8");
    for (const word of [...STATEMENT_KEYWORDS, ...EXPRESSION_KEYWORDS, ...Object.keys(BUILTINS)]) expect(grammar).toMatch(new RegExp(`\\b${word}\\b`));
  });

  it("the README repeats the benchmark table exactly", () => {
    const table = readFileSync("docs/benchmarks.md", "utf8").split("\n").filter((l) => l.startsWith("|"));
    const readme = readFileSync("README.md", "utf8");
    for (const row of table) expect(readme).toContain(row.trim());
  });
});
