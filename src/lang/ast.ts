import type { Comment } from "./lexer";
import type { Span } from "./source";

export interface Name {
  readonly text: string;
  readonly span: Span;
}

interface Node {
  readonly span: Span;
}

// ---------------------------------------------------------------- expressions

export type BinaryOp = "implies" | "or" | "and" | "==" | "!=" | "<" | "<=" | ">" | ">=" | "+" | "-" | "*" | "/" | "mod";
export type AggregateOp = "all" | "any" | "sum" | "count" | "min" | "max";

export interface Binder extends Node {
  /** One name, or several to take a tuple apart. */
  readonly names: Name[];
  /** True when written with parentheses, as in `(a, b)`. */
  readonly tuple: boolean;
  readonly source: Expr;
}

export interface NumberExpr extends Node { readonly kind: "number"; readonly value: number; readonly raw: string }
export interface BoolExpr extends Node { readonly kind: "bool"; readonly value: boolean }
export interface StringExpr extends Node { readonly kind: "string"; readonly value: string }
export interface NameExpr extends Node { readonly kind: "name"; readonly name: string }
export interface IndexExpr extends Node { readonly kind: "index"; readonly target: NameExpr; readonly args: Expr[] }
export interface CallExpr extends Node { readonly kind: "call"; readonly callee: Name; readonly args: Expr[] }
export interface UnaryExpr extends Node { readonly kind: "unary"; readonly op: "-" | "not"; readonly operand: Expr }
export interface BinaryExpr extends Node { readonly kind: "binary"; readonly op: BinaryOp; readonly left: Expr; readonly right: Expr }
export interface IfExpr extends Node { readonly kind: "if"; readonly cond: Expr; readonly then: Expr; readonly else: Expr }
export interface RangeExpr extends Node { readonly kind: "range"; readonly lo: Expr; readonly hi: Expr }
export interface AggregateExpr extends Node {
  readonly kind: "aggregate";
  readonly op: AggregateOp;
  readonly binders: Binder[];
  readonly where: Expr | undefined;
  /** Absent for `count`. */
  readonly body: Expr | undefined;
}

export type Expr =
  | NumberExpr
  | BoolExpr
  | StringExpr
  | NameExpr
  | IndexExpr
  | CallExpr
  | UnaryExpr
  | BinaryExpr
  | IfExpr
  | RangeExpr
  | AggregateExpr;

// ---------------------------------------------------------------- types and data

export type TypeExpr =
  | (Node & { readonly kind: "named"; readonly name: string })
  | (Node & { readonly kind: "tuple"; readonly items: TypeExpr[] })
  | (Node & { readonly kind: "rows"; readonly form: "pairs" | "tuples"; readonly items: TypeExpr[] })
  | (Node & { readonly kind: "map"; readonly from: TypeExpr[]; readonly to: TypeExpr });

export interface MapEntry {
  readonly key: DataValue;
  readonly value: DataValue;
}

export type DataValue =
  | (Node & { readonly kind: "list"; readonly items: DataValue[] })
  | (Node & { readonly kind: "tuple"; readonly items: DataValue[] })
  | (Node & { readonly kind: "map"; readonly entries: MapEntry[]; readonly fallback: DataValue | undefined })
  | (Node & { readonly kind: "expr"; readonly expr: Expr });

// ---------------------------------------------------------------- statements

export interface ProblemStmt extends Node { readonly kind: "problem"; readonly name: Name }
export interface SetStmt extends Node {
  readonly kind: "set";
  readonly name: Name;
  readonly value: (Node & { readonly kind: "labels"; readonly items: StringExpr[] }) | RangeExpr;
}
export interface DataStmt extends Node { readonly kind: "data"; readonly name: Name; readonly type: TypeExpr; readonly value: DataValue }
export interface LetStmt extends Node { readonly kind: "let"; readonly name: Name; readonly value: Expr }
export interface DecideStmt extends Node {
  readonly kind: "decide";
  readonly name: Name;
  readonly shape:
    | { readonly kind: "map"; readonly from: Name[]; readonly distinct: boolean; readonly to: Name }
    | { readonly kind: "permutation"; readonly of: Name };
}
export interface HardStmt extends Node { readonly kind: "hard"; readonly name: Name | undefined; readonly expr: Expr }
export interface SoftStmt extends Node {
  readonly kind: "soft";
  readonly name: Name | undefined;
  readonly weight: Expr | undefined;
  readonly expr: Expr;
}
export interface ObjectiveStmt extends Node { readonly kind: "objective"; readonly sense: "minimize" | "maximize"; readonly expr: Expr }
export interface ShowStmt extends Node {
  readonly kind: "show";
  readonly target: Name;
  readonly view: Name;
  readonly using: Name | undefined;
}
export interface SolveStmt extends Node {
  readonly kind: "solve";
  readonly backend: Name;
  readonly args: { readonly name: Name; readonly value: Expr }[];
}

export type Stmt =
  | ProblemStmt
  | SetStmt
  | DataStmt
  | LetStmt
  | DecideStmt
  | HardStmt
  | SoftStmt
  | ObjectiveStmt
  | ShowStmt
  | SolveStmt;

export interface Program {
  readonly statements: Stmt[];
  readonly comments: Comment[];
}
