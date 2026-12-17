/**
 * Classifier (SUC-05, SUC-07, ADR-002): implements the Reader port with rules C-00 to C-10.
 * Conservative by design: when in doubt, a block is read-only.
 */
import type { AdmonitionLabel, Block, ListKind, ReadContext, Reader } from "./document.ts";
import { endsGroup, isDirective, needsLineGuard, startsBlockSyntax } from "./block-syntax.ts";
import { decodeLine } from "./escapes.ts";
import { readInline, runText } from "./inline.ts";
import { P, setextLevel } from "./patterns.ts";
import { SourceLines } from "./source-lines.ts";

export const classifier: Reader = { read: classify, contextAt };

/** REQ-084: a larger block is read-only. */
export const MAX_BLOCK_BYTES = 64 * 1024;

const encoder = new TextEncoder();

function utf8Length(text: string): number {
  return text.length * 3 <= MAX_BLOCK_BYTES ? text.length : encoder.encode(text).length;
}

/**
 * Reads a whole document; with `context`, a region that starts at a block in that state. A region
 * skips C-00, which looks at the whole document.
 */
export function classify(source: string, context?: ReadContext): Block[] {
  const lines = new SourceLines(source);
  if (context === undefined && isWholeDocumentUnsupported(lines)) {
    return [{ kind: "unsupported", range: lines.range(0, lines.lastNonBlank()) }];
  }
  return new Scan(lines, context).run();
}

/** Lines the scan handles before it looks for the header (see `Scan.step`). */
const BEFORE_HEADER = [P.PREPROC, P.INCLUDE, P.COMMENT, P.DELIM];

/** SUC-07: the scan's state when it reaches block `index`. */
export function contextAt(source: string, blocks: readonly Block[], index: number): ReadContext {
  const afterHeader = blocks.slice(0, index).some((b) => {
    const first = source.slice(b.range.start, b.range.end).replace(/^\ufeff/, "").split("\n", 1)[0];
    return !BEFORE_HEADER.some((p) => p.test(first.trimEnd()));
  });
  let inPartIntro = false;
  for (let i = index - 1; i >= 0; i--) {
    const b = blocks[i];
    if (b.kind === "heading") {
      inPartIntro = b.level === 0;
      break;
    }
  }
  let inList = false;
  for (let i = index - 1; i >= 0 && blocks[i].kind === "unsupported"; i--) {
    if (holdsListLine(blockLines(source, blocks[i]))) {
      inList = true;
      break;
    }
  }
  return { afterHeader, inPartIntro, inList };
}

function blockLines(source: string, b: Block): string[] {
  return source.slice(b.range.start, b.range.end).split("\n").map((l) => l.trimEnd());
}

/**
 * C-10: whether Asciidoctor may still be inside a list after this unsupported block: it holds a
 * list, description list or callout line outside a delimited block. Read-only blocks after it keep
 * that state; any other block ends it, because a comment, a paragraph or a simple list ends a list.
 */
function holdsListLine(lines: readonly string[]): boolean {
  if (lines.some((l) => P.DELIM.test(l))) return false;
  return lines.some((l) => P.LIST.test(l) || P.DLIST.test(l) || P.CALLOUT.test(l));
}

/** C-00: man pages and compat mode give plain-looking text a special meaning (SPEC-02). */
function isWholeDocumentUnsupported(lines: SourceLines): boolean {
  const n = lines.normalised;
  if (n.slice(0, 50).some((l) => P.MANPAGE.test(l))) return true;
  if (n.some((l) => P.COMPAT.test(l))) return true;
  const first = n.findIndex((l) => l !== "" && !P.COMMENT.test(l));
  return first >= 0 && setextLevel(n[first], n[first + 1]) === 0;
}

type Item = Extract<Block, { kind: "item" }>;

function listKind(symbol: string): ListKind {
  return symbol.startsWith(".") ? "numbered" : "bulleted";
}

/**
 * C-10: the first item is at level 1; all items share its kind; a level-1 item uses its marker,
 * because Asciidoctor nests an item with any other marker; each item is at most one level deeper
 * than the item before it.
 */
function fits(item: Item, first: Item, before: Item | null): boolean {
  if (item.list !== first.list || first.level !== 1) return false;
  if (item.level === 1 && item.marker.trimEnd() !== first.marker.trimEnd()) return false;
  return before === null || item.level <= before.level + 1;
}

/** Lines after a blank line that Asciidoctor still adds to the list before them (C-10). */
export function attachesToList(line: string): boolean {
  return /^\s/.test(line) || P.LIST.test(line) || P.DLIST.test(line) || P.CONT.test(line) ||
    isDirective(line);
}

class Scan {
  private readonly blocks: Block[] = [];
  private readonly n: string[];
  private i = 0;
  private metaStart: number | null = null;
  private headerChecked = false;
  /** After a level-0 title: in a book, blocks before the next section form the part intro. */
  private inPartIntro = false;
  /** C-10: Asciidoctor may still be inside a list here (see `holdsListLine`). */
  private inList = false;

  constructor(private readonly lines: SourceLines, context?: ReadContext) {
    this.n = lines.normalised;
    this.headerChecked = context?.afterHeader ?? false;
    this.inPartIntro = context?.inPartIntro ?? false;
    this.inList = context?.inList ?? false;
  }

  run(): Block[] {
    while (this.i < this.n.length) {
      if (this.lines.isBlank(this.i)) this.i++;
      else {
        const before = this.blocks.length;
        this.step(this.n[this.i]);
        for (const b of this.blocks.slice(before)) {
          this.inList = b.kind === "unsupported" &&
            (this.inList || holdsListLine(this.n.slice(b.range.startLine, b.range.endLine + 1)));
        }
      }
    }
    if (this.metaStart !== null) this.pushHidden(this.metaStart, this.lines.lastNonBlank());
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
    if (P.ITEM.test(line)) return this.list();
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
    const end = this.endOfGroup(this.i, endsGroup);
    const groupLines = this.n.slice(this.i, end + 1);
    const label = groupLines[0].match(P.ADMONITION_MARKER);
    if (label !== null && this.admonition(groupLines, label[0], end)) return;
    if (
      this.metaStart !== null || groupLines.some(startsBlockSyntax) ||
      this.touchesDirective(this.i, end) || this.followsEmptyTerm(this.i) || this.inPartIntro
    ) {
      return this.pushBlock("unsupported", this.i, end);
    }
    const range = this.lines.range(this.i, end);
    const small = utf8Length(this.lines.source.slice(range.start, range.end)) <= MAX_BLOCK_BYTES;
    const content = small ? readInline(groupLines) : null;
    const text = content ? runText(content.runs) : groupLines.map(decodeLine).join(" ");
    this.blocks.push({ kind: "paragraph", range, content, text });
    this.i = end + 1;
  }

  /**
   * C-15: an admonition paragraph, if its text after the marker passes C-08 and C-09 as a
   * paragraph would; false leaves the group to C-08, which makes it read-only.
   */
  private admonition(groupLines: string[], marker: string, end: number): boolean {
    const textLines = [groupLines[0].slice(marker.length), ...groupLines.slice(1)];
    if (
      this.metaStart !== null || textLines.some(startsBlockSyntax) ||
      this.touchesDirective(this.i, end) || this.followsEmptyTerm(this.i) || this.inPartIntro
    ) {
      return false;
    }
    const range = this.lines.range(this.i, end);
    if (utf8Length(this.lines.source.slice(range.start, range.end)) > MAX_BLOCK_BYTES) return false;
    const content = readInline(textLines);
    if (content === null) return false;
    const label = marker.slice(0, marker.indexOf(":")) as AdmonitionLabel;
    this.blocks.push({
      kind: "admonition",
      range,
      label,
      marker,
      content,
      text: runText(content.runs),
    });
    this.i = end + 1;
    return true;
  }

  /**
   * C-10: a simple list becomes one item block per item. A list that is not simple becomes one
   * unsupported block, because Asciidoctor reads all of it as one list: a later part of it must not
   * look like a list of its own.
   */
  private list(): void {
    const span = this.listSpan();
    const lines = this.lines.range(this.i, span.end);
    const items = span.simple && this.metaStart === null && !this.inPartIntro && !this.inList &&
        !this.followsEmptyTerm(this.i) && !this.followsDirective(this.i) &&
        utf8Length(this.lines.source.slice(lines.start, lines.end)) <= MAX_BLOCK_BYTES
      ? span.items.map(([start, end]) => this.item(start, end))
      : [null];
    if (!items.every((item, k) => item !== null && fits(item, items[0]!, items[k - 1] ?? null))) {
      return this.pushBlock("unsupported", this.i, span.end);
    }
    for (const item of items) this.blocks.push(item!);
    this.i = span.end + 1;
  }

  /**
   * C-10: the item lines of the list at the current line, each with its continuation lines, across
   * blank lines up to a line that ends the list. `simple` is false if a line in between is neither,
   * or if Asciidoctor would attach the block after a blank line to the list. Like a C-08 group, the
   * span ends before a delimiter, a conditional or an include, which C-01 to C-03 read.
   */
  private listSpan(): { items: [number, number][]; end: number; simple: boolean } {
    const items: [number, number][] = [];
    let simple = true;
    let j = this.i;
    while (true) {
      for (; j < this.n.length && !this.lines.isBlank(j); j++) {
        const line = this.n[j];
        if (endsGroup(line)) return { items, end: j - 1, simple: false };
        if (P.ITEM.test(line)) items.push([j, j]);
        else if (needsLineGuard(line)) simple = false;
        else items[items.length - 1][1] = j;
      }
      const end = j - 1;
      while (j < this.n.length && this.lines.isBlank(j)) j++;
      if (j === this.n.length || !P.ITEM.test(this.n[j]) && !attachesToList(this.n[j])) {
        return { items, end, simple };
      }
      if (!P.ITEM.test(this.n[j])) simple = false;
      if (isDirective(this.n[j])) return { items, end, simple };
    }
  }

  /** C-10: one item, or null if the inline reader refuses its text, as it refuses a checkbox. */
  private item(start: number, end: number): Extract<Block, { kind: "item" }> | null {
    const first = this.n[start];
    const marker = first.match(P.ITEM)![1];
    const textLines = [first.slice(marker.length), ...this.n.slice(start + 1, end + 1)];
    const content = readInline(textLines);
    if (content === null) return null;
    const symbol = marker.trimEnd();
    return {
      kind: "item",
      range: this.lines.range(start, end),
      list: listKind(symbol),
      level: symbol.length,
      marker,
      content,
      text: runText(content.runs),
    };
  }

  /** C-08: a description list term without text takes the next block, across blank lines and comments. */
  private followsEmptyTerm(start: number): boolean {
    let j = start - 1;
    while (j >= 0 && (this.lines.isBlank(j) || P.COMMENT.test(this.n[j]))) j--;
    return j >= 0 && P.EMPTY_TERM.test(this.n[j]);
  }

  /**
   * C-10: a directive or include before a list, across blank lines, may hide a list that this one
   * continues in Asciidoctor.
   */
  private followsDirective(start: number): boolean {
    let j = start - 1;
    while (j >= 0 && this.lines.isBlank(j)) j--;
    return isDirective(this.n[j]);
  }

  /** Asciidoctor removes directives before parsing; a paragraph continues across them. */
  private touchesDirective(start: number, end: number): boolean {
    return isDirective(this.n[start - 1]) || isDirective(this.n[end + 1]);
  }

  private endOfGroup(start: number, stopsBefore: (line: string) => boolean): number {
    let j = start + 1;
    while (j < this.n.length && !this.lines.isBlank(j) && !stopsBefore(this.n[j])) j++;
    return j - 1;
  }

  private pushHeading(start: number, end: number, level: number, text: string): void {
    this.inPartIntro = level === 0;
    const from = this.takeMeta(start);
    const content = utf8Length(text) <= MAX_BLOCK_BYTES ? readInline([text]) : null;
    this.blocks.push({
      kind: "heading",
      range: this.lines.range(from, end),
      level,
      text,
      titleLine: start,
      atx: start === end,
      content,
    });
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
}
