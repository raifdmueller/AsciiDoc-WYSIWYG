/**
 * Classifier (SUC-05, ADR-002): implements the Reader port with rules C-00 to C-09.
 * Conservative by design: when in doubt, a block is read-only.
 */
import type { Block, Reader } from "./document.ts";
import { ESCAPE_LINE_START, ESCAPE_PLUS, ESCAPE_WORD, P, setextLevel } from "./patterns.ts";
import { SourceLines } from "./source-lines.ts";

export const classifier: Reader = { read: classify };

export function classify(source: string): Block[] {
  const lines = new SourceLines(source);
  if (isWholeDocumentUnsupported(lines)) {
    return [{ kind: "unsupported", range: lines.range(0, lines.lastNonBlank()) }];
  }
  return new Scan(lines).run();
}

/** C-00: man pages and compat mode give plain-looking text a special meaning (SPEC-02). */
function isWholeDocumentUnsupported(lines: SourceLines): boolean {
  const n = lines.normalised;
  if (n.slice(0, 50).some((l) => P.MANPAGE.test(l))) return true;
  if (n.some((l) => P.COMPAT.test(l))) return true;
  const first = n.findIndex((l) => l !== "" && !P.COMMENT.test(l));
  return first >= 0 && setextLevel(n[first], n[first + 1]) === 0;
}

class Scan {
  private readonly blocks: Block[] = [];
  private readonly n: string[];
  private i = 0;
  private metaStart: number | null = null;
  private headerChecked = false;

  constructor(private readonly lines: SourceLines) {
    this.n = lines.normalised;
  }

  run(): Block[] {
    while (this.i < this.n.length) {
      if (this.lines.isBlank(this.i)) this.i++;
      else this.step(this.n[this.i]);
    }
    if (this.metaStart !== null) this.pushHidden(this.metaStart, this.lastMetaLine());
    return this.blocks;
  }

  private step(line: string): void {
    if (P.PREPROC.test(line)) return this.preprocessor(line);
    if (P.INCLUDE.test(line)) return this.pushBlock("unsupported", this.i, this.i);
    if (P.COMMENT.test(line)) return this.comment();
    if (P.DELIM.test(line)) return this.delimited(line);
    if (!this.headerChecked) {
      this.headerChecked = true;
      if (P.TITLE.test(line) || P.ATTR.test(line)) return this.header(line);
    }
    if (P.ATTR.test(line)) return this.attributeEntry();
    if (P.META.test(line)) {
      this.metaStart ??= this.i;
      this.i++;
      return;
    }
    if (P.SECTION.test(line)) return this.section(line);
    const level = setextLevel(line, this.n[this.i + 1]);
    if (level !== null) return this.pushHeading(this.i, this.i + 1, level, line);
    this.group();
  }

  /** C-01 */
  private preprocessor(line: string): void {
    if (P.PREPROC_SINGLE.test(line)) return this.pushBlock("unsupported", this.i, this.i);
    let depth = 1;
    let j = this.i + 1;
    for (; j < this.n.length && depth > 0; j++) {
      if (P.PREPROC.test(this.n[j]) && !P.PREPROC_SINGLE.test(this.n[j])) depth++;
      else if (P.ENDIF.test(this.n[j])) depth--;
    }
    const end = depth === 0 ? j - 1 : this.lines.lastNonBlank();
    this.pushBlock("unsupported", this.i, end);
  }

  /** C-02: a comment line; between metadata and its block it becomes part of that block. */
  private comment(): void {
    if (this.metaStart === null) this.pushHidden(this.i, this.i);
    else this.i++;
  }

  /** C-03, including `////` comment blocks. */
  private delimited(line: string): void {
    const closing = line.startsWith("```") ? "```" : line;
    let j = this.i + 1;
    while (j < this.n.length && this.n[j] !== closing) j++;
    const end = j < this.n.length ? j : this.lines.lastNonBlank();
    if (line.startsWith("////")) this.pushHidden(this.i, end);
    else this.pushBlock("unsupported", this.i, end);
  }

  /** C-04 */
  private header(line: string): void {
    const end = this.endOfGroup(this.i, () => false);
    const title = P.TITLE.test(line) ? line.replace(/^[=#]\s+/, "") : null;
    this.blocks.push({ kind: "header", range: this.lines.range(this.i, end), title });
    this.i = end + 1;
  }

  /** C-05, with continuation lines ending in ` \` (SPEC-01). */
  private attributeEntry(): void {
    let end = this.i;
    while (P.ATTR_CONTINUES.test(this.n[end]) && end + 1 < this.n.length) end++;
    this.pushHidden(this.i, end);
  }

  /** C-07 */
  private section(line: string): void {
    const marker = line.match(P.SECTION)![1];
    this.pushHeading(this.i, this.i, marker.length - 1, line.slice(marker.length).trim());
  }

  /** C-08 and C-09 */
  private group(): void {
    const end = this.endOfGroup(
      this.i,
      (l) => P.DELIM.test(l) || P.PREPROC.test(l) || P.INCLUDE.test(l),
    );
    const groupLines = this.n.slice(this.i, end + 1);
    if (
      this.metaStart !== null || groupLines.some(startsBlockSyntax) ||
      this.touchesDirective(this.i, end)
    ) {
      return this.pushBlock("unsupported", this.i, end);
    }
    const plain = !groupLines.some((l) => P.INLINE.test(withoutEscapes(l)) || P.HARDBREAK.test(l));
    const text = groupLines.map(decodeEscapes).join(" ");
    this.blocks.push({ kind: "paragraph", range: this.lines.range(this.i, end), plain, text });
    this.i = end + 1;
  }

  /** Asciidoctor removes directives before parsing; a paragraph continues across them. */
  private touchesDirective(start: number, end: number): boolean {
    const isDirective = (l: string | undefined) =>
      l !== undefined && (P.PREPROC.test(l) || P.ENDIF.test(l) || P.INCLUDE.test(l));
    return isDirective(this.n[start - 1]) || isDirective(this.n[end + 1]);
  }

  private endOfGroup(start: number, stopsBefore: (line: string) => boolean): number {
    let j = start + 1;
    while (j < this.n.length && !this.lines.isBlank(j) && !stopsBefore(this.n[j])) j++;
    return j - 1;
  }

  private pushHeading(start: number, end: number, level: number, text: string): void {
    const from = this.takeMeta(start);
    this.blocks.push({ kind: "heading", range: this.lines.range(from, end), level, text });
    this.i = end + 1;
  }

  private pushBlock(kind: "unsupported", start: number, end: number): void {
    this.blocks.push({ kind, range: this.lines.range(this.takeMeta(start), end) });
    this.i = end + 1;
  }

  private pushHidden(start: number, end: number): void {
    this.blocks.push({ kind: "hidden", range: this.lines.range(start, end) });
    this.i = end + 1;
  }

  private takeMeta(start: number): number {
    const from = this.metaStart ?? start;
    this.metaStart = null;
    return from;
  }

  private lastMetaLine(): number {
    return this.lines.lastNonBlank();
  }
}

/** C-08: lines that make a group unsupported. */
function startsBlockSyntax(line: string): boolean {
  return /^\s/.test(line) || line.startsWith("//") || P.LIST.test(line) || P.DLIST.test(line) ||
    P.ADMONITION.test(line) || P.MACRO.test(line) || P.BREAK.test(line) || P.CONT.test(line) ||
    P.SECTION.test(line) || P.ATTR.test(line) || P.META.test(line) || P.SETEXT.test(line);
}

/** VR-10: escape forms are replaced by a neutral `x` before the inline test. */
function withoutEscapes(line: string): string {
  return line.replace(ESCAPE_LINE_START, "").replace(ESCAPE_WORD, "x").replace(ESCAPE_PLUS, "x");
}

/** Display text of a line: escape forms show the characters they protect. */
function decodeEscapes(line: string): string {
  return line.replace(ESCAPE_LINE_START, "").replace(ESCAPE_WORD, "$1").replace(ESCAPE_PLUS, "+");
}
