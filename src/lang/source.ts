/** Half-open range of character offsets into the source text. */
export interface Span {
  readonly start: number;
  readonly end: number;
}

export interface Position {
  /** 1-based line number. */
  readonly line: number;
  /** 1-based column number. */
  readonly col: number;
}

export const join = (a: Span, b: Span): Span => ({ start: a.start, end: Math.max(a.end, b.end) });

/** A source file with a line index, so offsets can be shown as line:col. */
export class Source {
  private readonly lineStarts: number[] = [0];

  constructor(
    readonly text: string,
    readonly name = "input.nec",
  ) {
    for (let i = 0; i < text.length; i++) if (text[i] === "\n") this.lineStarts.push(i + 1);
  }

  position(offset: number): Position {
    let lo = 0;
    let hi = this.lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((this.lineStarts[mid] ?? 0) <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, col: offset - (this.lineStarts[lo] ?? 0) + 1 };
  }

  /** Text of a 1-based line, without its line break. */
  line(line: number): string {
    const start = this.lineStarts[line - 1] ?? this.text.length;
    const end = this.lineStarts[line] ?? this.text.length + 1;
    return this.text.slice(start, end - 1).replace(/\r$/, "");
  }
}
