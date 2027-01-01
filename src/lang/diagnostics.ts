import type { Source, Span } from "./source";

export type Severity = "error" | "warning";

export interface Diagnostic {
  readonly severity: Severity;
  /** Stable code, listed in docs/language-spec.md. */
  readonly code: string;
  readonly message: string;
  readonly span: Span;
  /** Short text printed right after the ^^^ underline. */
  readonly label?: string;
  /** Actionable advice. */
  readonly help?: string;
  /** A second place in the source worth showing. */
  readonly related?: { readonly span: Span; readonly label: string };
  /** Replacement text for `span`; editors offer it as a quick fix. */
  readonly fix?: string;
}

/** Raised while a program is running (bad index, division by zero). */
export class NectarRuntimeError extends Error {
  constructor(
    message: string,
    readonly span: Span,
    readonly help?: string,
  ) {
    super(message);
    this.name = "NectarRuntimeError";
  }

  toDiagnostic(): Diagnostic {
    return {
      severity: "error",
      code: "N400",
      message: this.message,
      span: this.span,
      ...(this.help === undefined ? {} : { help: this.help }),
    };
  }
}

const COLORS = { red: 31, yellow: 33, blue: 34, cyan: 36, bold: 1 } as const;

/** Render a diagnostic in the style of rustc: header, location, source line, underline, advice. */
export function renderDiagnostic(source: Source, d: Diagnostic, color = false): string {
  const paint = (name: keyof typeof COLORS, text: string): string =>
    color ? `\u001b[${COLORS[name]}m${text}\u001b[0m` : text;
  const main = d.severity === "error" ? "red" : "yellow";
  const pos = source.position(d.span.start);
  const width = String(Math.max(pos.line, d.related ? source.position(d.related.span.start).line : 0)).length;
  const pad = " ".repeat(width);
  const bar = paint("blue", "|");

  const snippet = (span: Span, mark: string, label: string, tone: keyof typeof COLORS): string[] => {
    const at = source.position(span.start);
    const text = source.line(at.line);
    const room = Math.max(1, text.length - at.col + 1);
    const length = Math.max(1, Math.min(span.end - span.start, room));
    const indent = text.slice(0, at.col - 1).replace(/[^\t]/g, " ").padEnd(at.col - 1);
    return [
      `${paint("blue", String(at.line).padStart(width))} ${bar} ${text}`.trimEnd(),
      `${pad} ${bar} ${indent}${paint(tone, mark.repeat(length) + (label ? ` ${label}` : ""))}`,
    ];
  };

  const out = [
    `${paint(main, `${d.severity}[${d.code}]`)}: ${paint("bold", d.message)}`,
    `${pad}${paint("blue", "-->")} ${source.name}:${pos.line}:${pos.col}`,
    `${pad} ${bar}`,
    ...snippet(d.span, "^", d.label ?? "", main),
  ];
  if (d.related) out.push(...snippet(d.related.span, "-", d.related.label, "blue"));
  if (d.help) out.push(`${pad} ${bar}`, `${pad} ${paint("cyan", "= help:")} ${d.help}`);
  return out.join("\n");
}

/** Edit distance where swapping two neighbouring letters costs one. */
export function editDistance(a: string, b: string): number {
  const rows: number[][] = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  const at = (i: number, j: number): number => rows[i]?.[j] ?? 0;
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    rows.push(row);
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      let best = Math.min(at(i - 1, j) + 1, (row[j - 1] ?? 0) + 1, at(i - 1, j - 1) + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, at(i - 2, j - 2) + 1);
      row.push(best);
    }
  }
  return at(a.length, b.length);
}

/** Closest candidate to a misspelled name, or undefined when nothing is close enough. */
export function didYouMean(name: string, candidates: Iterable<string>): string | undefined {
  const wanted = name.toLowerCase();
  const allowed = Math.max(1, Math.floor(name.length / 3));
  let best: string | undefined;
  let bestDistance = allowed + 1;
  for (const candidate of candidates) {
    const distance = editDistance(wanted, candidate.toLowerCase());
    if (distance < bestDistance && candidate !== name) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}
