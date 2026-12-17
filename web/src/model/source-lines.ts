/**
 * Line table of a raw source (BR-13): patterns see normalised lines, ranges point into the raw text.
 * Normalised = without byte order mark, carriage return and trailing whitespace.
 */
import type { SourceRange } from "./document.ts";

export class SourceLines {
  readonly normalised: string[];
  private readonly starts: number[];
  private readonly raw: string[];

  constructor(readonly source: string) {
    this.raw = source.split("\n");
    this.starts = [];
    let offset = 0;
    for (const line of this.raw) {
      this.starts.push(offset);
      offset += line.length + 1;
    }
    const bom = source.startsWith("\ufeff");
    this.normalised = this.raw.map((l, i) => (i === 0 && bom ? l.slice(1) : l).replace(/\s+$/, ""));
  }

  get count(): number {
    return this.normalised.length;
  }

  isBlank(i: number): boolean {
    return this.normalised[i] === "";
  }

  lastNonBlank(): number {
    let i = this.count - 1;
    while (i > 0 && this.isBlank(i)) i--;
    return i;
  }

  /** The raw lines from `startLine` to `endLine` without carriage returns, joined by `\n`. */
  text(startLine: number, endLine: number): string {
    return this.raw.slice(startLine, endLine + 1).map((l) => l.replace(/\r$/, "")).join("\n");
  }

  /** The offset of line `i`'s first character in the raw source. */
  lineStart(i: number): number {
    return this.starts[i];
  }

  range(startLine: number, endLine: number): SourceRange {
    const bomShift = startLine === 0 && this.source.startsWith("\ufeff") ? 1 : 0;
    const last = this.raw[endLine];
    const end = this.starts[endLine] + last.length - (last.endsWith("\r") ? 1 : 0);
    return { startLine, endLine, start: this.starts[startLine] + bomShift, end };
  }
}
