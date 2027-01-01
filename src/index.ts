import { check, type CheckedProgram } from "./lang/checker";
import type { Diagnostic } from "./lang/diagnostics";
import { parse } from "./lang/parser";
import { format } from "./lang/printer";
import { Source } from "./lang/source";
import type { Program } from "./lang/ast";
import { lower } from "./ir/lower";
import type { Model } from "./ir/ir";

export { renderDiagnostic, didYouMean, NectarRuntimeError, type Diagnostic } from "./lang/diagnostics";
export { Source, type Span, type Position } from "./lang/source";
export { lex, STATEMENT_KEYWORDS, EXPRESSION_KEYWORDS } from "./lang/lexer";
export { parse } from "./lang/parser";
export { format } from "./lang/printer";
export { check, type CheckedProgram } from "./lang/checker";
export { BUILTINS, VIEWS } from "./lang/builtins";
export { showType, type DecisionSymbol, type SetSymbol, type Sym } from "./lang/types";
export { lower } from "./ir/lower";
export type { Model } from "./ir/ir";
export { solve, solveSteps, solutionValues, runtimeDiagnostic, keyName, valueName, memberName, type Solution, type Snapshot } from "./solve/solve";
export { searchSpace } from "./solve/brute";
export { emitPython } from "./python/emit";

export interface Compilation {
  readonly source: Source;
  readonly program: Program;
  readonly checked: CheckedProgram;
  /** Errors first, then warnings, each group in source order. */
  readonly diagnostics: readonly Diagnostic[];
  /** Absent when there are errors. */
  readonly model: Model | undefined;
}

/** The whole front end: text in, diagnostics and a solvable model out. */
export function compile(text: string, name?: string): Compilation {
  const source = new Source(text, name);
  const parsed = parse(text);
  const { checked, diagnostics } = check(parsed.program);
  // After a syntax error the checker sees holes, so its complaints would mostly be noise.
  const all = parsed.diagnostics.length > 0 ? [...parsed.diagnostics] : [...diagnostics];
  const rank = (d: Diagnostic): number => (d.severity === "error" ? 0 : 1);
  all.sort((a, b) => rank(a) - rank(b) || a.span.start - b.span.start);
  const failed = all.some((d) => d.severity === "error");
  return { source, program: parsed.program, checked, diagnostics: all, model: failed ? undefined : lower(checked) };
}

/** Reformat source text. Returns undefined when it does not parse. */
export function formatText(text: string): string | undefined {
  const { program, diagnostics } = parse(text);
  return diagnostics.length > 0 ? undefined : format(program, new Source(text));
}
