import type { Expr, SoftStmt } from "./ast";
import type { Span } from "./source";

interface SymbolBase {
  readonly name: string;
  readonly span: Span;
  used: boolean;
}

/** A finite set: either labels, or the whole numbers `lo..lo + size - 1`. */
export interface SetSymbol extends SymbolBase {
  readonly kind: "set";
  readonly size: number;
  readonly labels: readonly string[] | undefined;
  readonly lo: number;
}

export interface DataSymbol extends SymbolBase {
  readonly kind: "data";
  readonly type: Type;
  /** Row-major cells. Labels are stored as indices, booleans as 0/1, tuples as consecutive cells. */
  readonly cells: readonly number[];
  /** Cells per row (rows data) or per key (map data). */
  readonly stride: number;
}

export interface LetSymbol extends SymbolBase {
  readonly kind: "let";
  readonly expr: Expr;
  readonly type: Type;
  readonly varies: boolean;
}

export interface DecisionSymbol extends SymbolBase {
  readonly kind: "decision";
  readonly index: number;
  readonly type: Type;
  /** `map`: each key gets any value. `distinct`: no value twice. `permutation`: an ordering of `to`. */
  readonly shape: "map" | "distinct" | "permutation";
  /** Key sets; empty for a permutation. */
  readonly from: readonly SetSymbol[];
  /** The value set, or undefined for a yes/no decision. */
  readonly to: SetSymbol | undefined;
  /** Number of cells to decide. */
  readonly length: number;
}

export interface SoftSymbol extends SymbolBase {
  readonly kind: "soft";
  readonly stmt: SoftStmt;
}

export interface LocalSymbol extends SymbolBase {
  readonly kind: "local";
  readonly type: Type;
}

export type Sym = SetSymbol | DataSymbol | LetSymbol | DecisionSymbol | SoftSymbol | LocalSymbol;

export type Type =
  | { readonly k: "number" }
  | { readonly k: "bool" }
  | { readonly k: "elem"; readonly set: SetSymbol }
  | { readonly k: "tuple"; readonly items: readonly Type[] }
  | { readonly k: "rows"; readonly items: readonly Type[] }
  | { readonly k: "map"; readonly from: readonly SetSymbol[]; readonly to: Type }
  | { readonly k: "permutation"; readonly of: SetSymbol }
  | { readonly k: "set"; readonly set: SetSymbol }
  /** Already reported; silences follow-up errors. */
  | { readonly k: "error" };

export const NUMBER: Type = { k: "number" };
export const BOOL: Type = { k: "bool" };
export const ERROR: Type = { k: "error" };

/** Members of a labelled set have their own type; members of a range are plain numbers. */
export const memberType = (set: SetSymbol): Type => (set.labels ? { k: "elem", set } : NUMBER);

export function sameType(a: Type, b: Type): boolean {
  if (a.k === "error" || b.k === "error") return true;
  if (a.k === "elem" && b.k === "elem") return a.set === b.set;
  if (a.k === "tuple" && b.k === "tuple") {
    return a.items.length === b.items.length && a.items.every((t, i) => sameType(t, b.items[i] ?? ERROR));
  }
  return a.k === b.k && (a.k === "number" || a.k === "bool");
}

export function showType(t: Type): string {
  switch (t.k) {
    case "number":
      return "number";
    case "bool":
      return "bool";
    case "elem":
      return t.set.name;
    case "tuple":
      return `(${t.items.map(showType).join(", ")})`;
    case "rows":
      return `tuples<${t.items.map(showType).join(", ")}>`;
    case "map": {
      const from = t.from.map((s) => s.name).join(", ");
      return `${t.from.length === 1 ? from : `(${from})`} -> ${showType(t.to)}`;
    }
    case "permutation":
      return `permutation of ${t.of.name}`;
    case "set":
      return "set";
    case "error":
      return "unknown";
  }
}

/** Number of cells one value of this type occupies in a data table. */
export const cellsOf = (t: Type): number => (t.k === "tuple" ? t.items.reduce((n, i) => n + cellsOf(i), 0) : 1);
