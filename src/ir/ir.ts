import type { SolverConfig } from "../lang/checker";
import type { Span } from "../lang/source";

/**
 * The intermediate representation: a flat optimisation problem with no names or types left.
 *
 * Every value is a number. Members of a labelled set are their index, booleans are 0 and 1.
 * Both solvers and the Python backend read this form and nothing else.
 */
export type IR =
  | { readonly k: "num"; readonly v: number }
  | { readonly k: "local"; readonly slot: number }
  /** Value of a decision cell: state[d][at] + offset. */
  | { readonly k: "cell"; readonly d: number; readonly at: IR }
  /** table[t][at * stride + offset] */
  | { readonly k: "table"; readonly t: number; readonly at: IR; readonly stride: number; readonly offset: number }
  | { readonly k: "bin"; readonly op: BinOp; readonly a: IR; readonly b: IR; readonly span: Span }
  | { readonly k: "un"; readonly op: UnOp; readonly a: IR }
  | { readonly k: "if"; readonly c: IR; readonly a: IR; readonly b: IR }
  /** `a` itself, after checking that it is a whole number in lo..hi. */
  | { readonly k: "check"; readonly a: IR; readonly lo: number; readonly hi: number; readonly what: string; readonly span: Span }
  /** Position (from 1) of a value in a permutation. */
  | { readonly k: "position"; readonly d: number; readonly a: IR }
  /** Number of different values among the decided cells. */
  | { readonly k: "used"; readonly d: number }
  | { readonly k: "fold"; readonly op: FoldOp; readonly loops: readonly Loop[]; readonly where: IR | undefined; readonly body: IR };

export type BinOp =
  | "+" | "-" | "*" | "/" | "mod" | "min" | "max"
  | "==" | "<" | "<=" | "and" | "or"
  /** How badly `a <= b`, `a < b` or `a == b` is broken: 0 when it holds, otherwise 1 + the gap. */
  | "gap<=" | "gap<" | "gap==";
export type UnOp = "-" | "not" | "abs" | "floor" | "ceil" | "sqrt";
export type FoldOp = "sum" | "min" | "max" | "all" | "any";

export type Loop =
  | { readonly k: "range"; readonly slot: number; readonly lo: IR; readonly hi: IR }
  | { readonly k: "rows"; readonly slots: readonly number[]; readonly t: number }
  | { readonly k: "pairs"; readonly slots: readonly number[]; readonly lo: number; readonly size: number }
  | { readonly k: "legs"; readonly slots: readonly number[]; readonly d: number; readonly closed: boolean };

/** One block of the solution vector. */
export interface Decision {
  readonly name: string;
  /**
   * `assign`: `length` independent cells, each in 0..size-1.
   * `order`: a permutation of 0..size-1 of which the first `length` entries count.
   */
  readonly encoding: "assign" | "order";
  readonly length: number;
  readonly size: number;
  /** Added to the stored index to get the value the program sees. */
  readonly offset: number;
  /** Are the values numbers, so that "a bit more" means something? */
  readonly numeric: boolean;
}

export interface Table {
  readonly name: string;
  readonly cells: readonly number[];
  readonly stride: number;
}

export interface Term {
  readonly label: string;
  readonly span: Span;
  readonly expr: IR;
}

export interface Model {
  readonly name: string;
  readonly decisions: readonly Decision[];
  readonly tables: readonly Table[];
  /** Number of loop-variable slots an evaluator must provide. */
  readonly slots: number;
  /** Source names of the slots, for readable generated code. */
  readonly slotNames: readonly string[];
  /** Each term is 0 when the constraint holds and at least 1 when it does not. */
  readonly hard: readonly Term[];
  /** Weighted penalties, for reporting. */
  readonly soft: readonly Term[];
  /** What the user asked for, in the user's own direction. */
  readonly objective: IR;
  readonly sense: 1 | -1;
  /** Larger than any possible difference between two objective values. */
  readonly bigM: number;
  readonly solver: SolverConfig;
}

export const num = (v: number): IR => ({ k: "num", v });
/** Tolerance of numeric comparisons. */
export const EPS = 1e-9;
