import type { Diagnostic } from "./diagnostics";
import type { Span } from "./source";

export type TokenKind = "ident" | "keyword" | "number" | "string" | "punct" | "eof";

export interface Token {
  readonly kind: TokenKind;
  /** Source text; for strings, the unescaped contents. */
  readonly text: string;
  readonly span: Span;
}

export interface Comment {
  /** Comment text without the leading `#`, trimmed on the right. */
  readonly text: string;
  readonly span: Span;
  /** True when nothing but whitespace precedes it on its line. */
  readonly ownLine: boolean;
}

/** Keywords that begin a statement. The parser also uses them to recover after an error. */
export const STATEMENT_KEYWORDS = [
  "problem",
  "set",
  "data",
  "let",
  "decide",
  "hard",
  "soft",
  "minimize",
  "maximize",
  "show",
  "solve",
] as const;

export const EXPRESSION_KEYWORDS = [
  "all",
  "any",
  "sum",
  "count",
  "in",
  "where",
  "if",
  "then",
  "else",
  "and",
  "or",
  "not",
  "implies",
  "mod",
  "true",
  "false",
] as const;

const KEYWORDS: ReadonlySet<string> = new Set([...STATEMENT_KEYWORDS, ...EXPRESSION_KEYWORDS]);

const PUNCTUATION = [
  "->", "==", "!=", "<=", ">=", "..",
  "<", ">", "=", "+", "-", "*", "/", "(", ")", "[", "]", "{", "}", ",", ":",
];

/** Operators from other languages that deserve a pointed hint. */
const FOREIGN: Readonly<Record<string, string>> = {
  "&&": "and",
  "||": "or",
  "//": "#",
  "!": "not",
  "%": "mod",
};

export interface LexResult {
  readonly tokens: Token[];
  readonly comments: Comment[];
  readonly diagnostics: Diagnostic[];
}

const isDigit = (c: string | undefined): boolean => c !== undefined && c >= "0" && c <= "9";
const isIdentStart = (c: string | undefined): boolean => c !== undefined && /[\p{L}_]/u.test(c);
const isIdentPart = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}_]/u.test(c);

export function lex(text: string): LexResult {
  const tokens: Token[] = [];
  const comments: Comment[] = [];
  const diagnostics: Diagnostic[] = [];
  let i = 0;
  let lineHasToken = false;

  const push = (kind: TokenKind, start: number, value = text.slice(start, i)): void => {
    tokens.push({ kind, text: value, span: { start, end: i } });
    lineHasToken = true;
  };
  const error = (code: string, message: string, start: number, extra: Partial<Diagnostic> = {}): void => {
    diagnostics.push({ severity: "error", code, message, span: { start, end: i }, ...extra });
  };
  const skipLine = (): void => {
    while (i < text.length && text[i] !== "\n") i++;
  };

  while (i < text.length) {
    const c = text[i];
    const start = i;
    if (c === "\n") {
      lineHasToken = false;
      i++;
    } else if (c === " " || c === "\t" || c === "\r" || c === "\uFEFF") {
      i++;
    } else if (c === "#") {
      skipLine();
      comments.push({
        text: text.slice(start + 1, i).trimEnd(),
        span: { start, end: i },
        ownLine: !lineHasToken,
      });
    } else if (isDigit(c)) {
      while (isDigit(text[i]) || (text[i] === "_" && isDigit(text[i + 1]))) i++;
      // `1..6` is a range, so a dot belongs to the number only when a digit follows it.
      if (text[i] === "." && isDigit(text[i + 1])) {
        i++;
        while (isDigit(text[i])) i++;
      }
      push("number", start);
      if (isIdentStart(text[i])) {
        const from = i;
        while (isIdentPart(text[i])) i++;
        error("N002", "a number cannot run straight into a name", from, {
          label: "unexpected letters",
          help: "write `2 * x` for multiplication; names cannot start with a digit",
        });
      }
    } else if (isIdentStart(c)) {
      while (isIdentPart(text[i])) i++;
      push(KEYWORDS.has(text.slice(start, i)) ? "keyword" : "ident", start);
    } else if (c === '"') {
      i++;
      let value = "";
      while (i < text.length && text[i] !== '"' && text[i] !== "\n") {
        if (text[i] === "\\" && (text[i + 1] === '"' || text[i + 1] === "\\")) i++;
        value += text.charAt(i++);
      }
      if (text[i] === '"') i++;
      else error("N001", "this string is never closed", start, { label: 'missing closing `"`' });
      push("string", start, value);
    } else {
      const foreign = Object.keys(FOREIGN).find((op) => text.startsWith(op, i) && !text.startsWith("!=", i));
      const punct = PUNCTUATION.find((p) => text.startsWith(p, i));
      if (foreign !== undefined) {
        const replacement = FOREIGN[foreign] ?? "";
        i += foreign.length;
        error("N003", `Nectar has no \`${foreign}\``, start, { help: `write \`${replacement}\` instead`, fix: replacement });
        if (foreign === "//") skipLine();
        else push(replacement === "" ? "punct" : "keyword", start, replacement);
      } else if (punct !== undefined) {
        i += punct.length;
        push("punct", start);
      } else {
        i += (text.codePointAt(i) ?? 0) > 0xffff ? 2 : 1;
        const shown = text.slice(start, i);
        error("N003", `unexpected character \`${shown}\``, start, shown === "'" ? { help: 'strings use double quotes: "Math"' } : {});
      }
    }
  }
  tokens.push({ kind: "eof", text: "", span: { start: text.length, end: text.length } });
  return { tokens, comments, diagnostics };
}
