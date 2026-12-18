/**
 * Classifier (SUC-05, SUC-07, ADR-002): implements the Reader port with rules C-00 to C-10.
 * Conservative by design: when in doubt, a block is read-only.
 */
import {
  ADMONITION_LABELS,
  type AdmonitionLabel,
  type Block,
  type BoxKind,
  type ListKind,
  type OpenFence,
  type ReadContext,
  type Reader,
} from "./document.ts";
import { endsGroup, isDirective, needsLineGuard, startsBlockSyntax } from "./block-syntax.ts";
import { decodeLine } from "./escapes.ts";
import { parseImageAttributes } from "./image-macro.ts";
import { plainText, readInline, runText } from "./inline.ts";
import { P, setextLevel } from "./patterns.ts";
import { SourceLines } from "./source-lines.ts";
import { MAX_TABLE_BYTES, PSV_DELIMITER, readTableBody, tableMeta } from "./table-reader.ts";

export const classifier: Reader = { read: classify, contextAt };

/** REQ-084: a larger block is read-only. */
export const MAX_BLOCK_BYTES = 64 * 1024;
/** C-11: a larger box stays read-only as a whole. */
export const MAX_BOX_BYTES = 1024 * 1024;
/** BR-40: the largest editable code block, metadata and delimiters included. */
export const MAX_CODE_BYTES = 64 * 1024;
/** C-11, D-R2-8: boxes nest at most this deep. */
export const MAX_BOX_DEPTH = 2;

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
  const boxes: OpenFence[] = [];
  for (const b of blocks.slice(0, index)) {
    if (b.kind === "fence" && b.side === "open") boxes.push(b);
    if (b.kind === "fence" && b.side === "close") boxes.pop();
  }
  const context: ReadContext = { afterHeader, inPartIntro, inList };
  if (boxes.length > 0) context.boxes = boxes;
  const previous = blocks[index - 1];
  if (previous !== undefined && previous.range.endLine + 1 === blocks[index].range.startLine) {
    const last = blockLines(source, previous).at(-1) ?? "";
    if (!P.COMMENT.test(last)) context.touching = true;
  }
  return context;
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
  // Asciidoctor reads block attribute lines as metadata before it looks for a section title.
  const first = n.findIndex((l) => l !== "" && !P.COMMENT.test(l) && !/^\[.*\]$/.test(l));
  return first >= 0 && setextLevel(n[first], n[first + 1]) === 0;
}

type Item = Extract<Block, { kind: "item" }>;

/**
 * C-11: the metadata lines above a box, if they hold only comments, a block title, an anchor and
 * one attribute line in shorthand form (style, `#id`, `.role`); null for anything else.
 */
function boxMeta(
  lines: readonly string[],
): { style: string | null; title: string | null; id: string | null } | null {
  let style: string | null = null;
  let title: string | null = null;
  let id: string | null = null;
  let attributes = false;
  for (const line of lines) {
    if (P.COMMENT.test(line)) continue;
    if (/^\.[^\s.]/.test(line) && title === null) {
      title = line.slice(1);
      continue;
    }
    const anchor = line.match(/^\[\[([A-Za-z_][\w:.-]*)\]\]$/);
    if (anchor !== null) {
      id = anchor[1];
      continue;
    }
    const list = attributeList(line);
    if (list === null || attributes) return null;
    attributes = true;
    style = list.style;
    id = list.id ?? id;
  }
  return { style, title, id };
}

/**
 * C-11: an attribute line that holds only a style with ID and role shorthands, then `role` and `id`
 * as named attributes; null for anything else, which Asciidoctor may read in other ways.
 */
function attributeList(line: string): { style: string | null; id: string | null } | null {
  const m = line.match(/^\[(.*)\]$/);
  if (m === null) return null;
  let style: string | null = null;
  let id: string | null = null;
  const entries = m[1] === "" ? [] : m[1].split(",").map((e) => e.trim());
  for (const [i, entry] of entries.entries()) {
    const named = entry.match(/^(role|id)=(?:"([\w -]*)"|'([\w -]*)'|([\w-]+))$/);
    if (named !== null) {
      if (named[1] === "id") id = named[2] ?? named[3] ?? named[4];
      continue;
    }
    const shorthand = entry.match(/^([A-Za-z]+)?((?:[#.][A-Za-z_][\w-]*)*)$/);
    if (shorthand === null || i > 0) return null;
    style = shorthand[1] ?? null;
    id = shorthand[2].match(/#([A-Za-z_][\w-]*)/)?.[1] ?? null;
  }
  return { style, id };
}

/**
 * C-14, BR-40: the metadata lines above a code block, if they hold only comments, a block title, an
 * anchor and one attribute line: a style a listing (`source`, `listing`, none) or a literal block
 * (`literal`, none) keeps, with shorthands; for a source block a language; then any attributes but
 * `subs`. Null for anything else and for any attribute reference, which Asciidoctor would replace.
 */
function codeMeta(lines: readonly string[], literal: boolean): { language: string | null } | null {
  let language: string | null = null;
  let attributes = false;
  let title = false;
  for (const line of lines) {
    if (P.COMMENT.test(line)) continue;
    if (/^\.[^\s.]/.test(line) && !title) {
      title = true;
      continue;
    }
    if (/^\[\[[A-Za-z_][\w:.-]*\]\]$/.test(line)) continue;
    const m = line.match(/^\[(.*)\]$/);
    if (m === null || attributes || m[1].includes("{")) return null;
    attributes = true;
    const [first, ...rest] = m[1].split(",").map((e) => e.trim());
    const style = first.match(/^([a-z]*)(?:[%#.][\w-]+)*$/)?.[1];
    const styles = literal ? ["", "literal"] : ["", "source", "listing"];
    if (style === undefined || !styles.includes(style)) return null;
    if (rest.some((e) => /^subs\s*=/.test(e))) return null;
    if (rest.length > 0 && !rest[0].includes("=")) {
      if (literal || style === "listing" || !/^[\w+#.-]+$/.test(rest[0])) return null;
      language = rest[0];
    }
  }
  return { language };
}

/**
 * C-13, BR-39: the metadata lines from `start` to `end` (exclusive) above a block image, if they
 * hold only comments, a block title that the inline reader reads as plain text, an anchor and one
 * attribute line without a style; null for anything else.
 */
function imageMeta(
  lines: readonly string[],
  start: number,
  end: number,
): { title: string | null; titleLine: number | null } | null {
  let title: string | null = null;
  let titleLine: number | null = null;
  let attributes = false;
  for (let j = start; j < end; j++) {
    const line = lines[j];
    if (P.COMMENT.test(line)) continue;
    if (/^\.[^\s.]/.test(line) && titleLine === null) {
      const text = plainText(line.slice(1));
      if (text === null) return null;
      title = text;
      titleLine = j;
      continue;
    }
    if (/^\[\[[A-Za-z_][\w:.-]*\]\]$/.test(line)) continue;
    const list = attributeList(line);
    if (list === null || list.style !== null || attributes || line.includes("{")) return null;
    attributes = true;
  }
  return { title, titleLine };
}

/** C-11: the kind of a box with this delimiter and style, or null if it stays read-only. */
function boxKind(delimiter: string, style: string | null): BoxKind | null {
  if (/^\*{4,}$/.test(delimiter)) return style === null || style === "sidebar" ? "sidebar" : null;
  if (!/^={4,}$/.test(delimiter)) return null;
  if (style === null || style === "example") return "example";
  return (ADMONITION_LABELS as readonly string[]).includes(style) ? "admonition" : null;
}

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

/** C-11: what the scan of a box's inside knows: where it ends and how deep the box is. */
interface Inside {
  start: number;
  end: number;
  depth: number;
}

class Scan {
  private readonly blocks: Block[] = [];
  private readonly n: string[];
  private i = 0;
  /** The first line this scan reads. */
  private readonly start: number;
  /** The line after the last one this scan reads: the document's end, or a box's closing fence. */
  private readonly end: number;
  /** The depth of the box this scan reads; 0 for the document. */
  private readonly depth: number;
  /**
   * SUC-07: a region read from inside boxes: the boxes still open, innermost last. A line equal to
   * the innermost one's delimiter is its closing fence, and a box may run past the region's end.
   */
  private readonly open: OpenFence[];
  private readonly region: boolean;
  /** C-11: the region's first line touches the block before it (see `ReadContext`). */
  private readonly touching: boolean;
  private metaStart: number | null = null;
  private headerChecked = false;
  /** After a level-0 title: in a book, blocks before the next section form the part intro. */
  private inPartIntro = false;
  /** C-10: Asciidoctor may still be inside a list here (see `holdsListLine`). */
  private inList = false;

  constructor(private readonly lines: SourceLines, context?: ReadContext, inside?: Inside) {
    this.n = lines.normalised;
    this.start = inside?.start ?? 0;
    this.i = this.start;
    this.end = inside?.end ?? this.n.length;
    this.depth = inside?.depth ?? 0;
    this.open = inside === undefined ? [...context?.boxes ?? []] : [];
    this.region = inside === undefined && context !== undefined;
    this.touching = inside === undefined && context?.touching === true;
    this.headerChecked = context?.afterHeader ?? false;
    this.inPartIntro = context?.inPartIntro ?? false;
    this.inList = context?.inList ?? false;
  }

  run(): Block[] {
    while (this.i < this.end) {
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
    if (this.metaStart !== null) this.pushHidden(this.metaStart, this.lastNonBlank());
    return this.blocks;
  }

  private step(line: string): void {
    if (P.PREPROC.test(line)) return this.preprocessor(line);
    if (P.INCLUDE.test(line)) return this.pushBlock("unsupported", this.i, this.i);
    if (P.COMMENT.test(line)) return this.comment();
    const top = this.open[this.open.length - 1];
    if (top !== undefined && line === top.delimiter) return this.closeOpen(top);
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
    // BR-32: a section title inside a box is read-only (Asciidoctor reads no section there).
    if (
      this.boxDepth > 0 &&
      (P.SECTION.test(line) || setextLevel(line, this.line(this.i + 1)) !== null)
    ) {
      const end = P.SECTION.test(line) ? this.i : this.i + 1;
      return this.pushBlock("unsupported", this.i, end);
    }
    if (P.SECTION.test(line)) return this.section(line);
    const level = setextLevel(line, this.line(this.i + 1));
    if (level !== null) return this.pushHeading(this.i, this.i + 1, level, line);
    if (P.ITEM.test(line)) return this.list();
    this.group();
  }

  /** C-01 */
  private preprocessor(line: string): void {
    if (P.PREPROC_SINGLE.test(line)) return this.pushBlock("unsupported", this.i, this.i);
    let depth = 1;
    let j = this.i + 1;
    for (; j < this.limit && depth > 0; j++) {
      if (P.PREPROC.test(this.n[j]) && !P.PREPROC_SINGLE.test(this.n[j])) depth++;
      else if (P.ENDIF.test(this.n[j])) depth--;
    }
    const end = depth === 0 ? j - 1 : this.lastNonBlank();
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
    while (j < this.limit && this.n[j] !== closing) j++;
    const limit = this.limit;
    if ((j < limit || (this.region && limit === this.end)) && this.box(line, j)) return;
    if (j < limit && this.code(line, j)) return;
    if (j < limit && this.table(line, j)) return;
    const end = j < this.limit ? j : this.lastNonBlank();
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
    while (P.ATTR_CONTINUES.test(this.n[end]) && end + 1 < this.limit) end++;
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
    if (groupLines.length === 1 && this.image(end)) return;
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
   * C-13: a block image at line `line`, a group of its own, with the metadata lines above it.
   * False leaves the line to C-08, which makes it read-only.
   */
  private image(line: number): boolean {
    const m = this.n[line].match(P.IMAGE);
    if (m === null) return false;
    if (this.touchesDirective(this.i, line) || this.followsEmptyTerm(this.i) || this.inPartIntro) {
      return false;
    }
    const start = this.metaStart ?? this.i;
    const meta = imageMeta(this.n, start, this.i);
    const attributes = parseImageAttributes(m[2], false);
    if (meta === null || attributes === null || !this.standsAlone(start)) return false;
    const range = this.lines.range(start, line);
    if (utf8Length(this.lines.source.slice(range.start, range.end)) > MAX_BLOCK_BYTES) return false;
    this.metaStart = null;
    this.blocks.push({
      kind: "image",
      range,
      macroLine: line,
      target: m[1],
      attributes,
      title: meta.title,
      titleLine: meta.titleLine,
    });
    this.i = line + 1;
    this.inList = false;
    return true;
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
      for (; j < this.limit && !this.lines.isBlank(j); j++) {
        const line = this.n[j];
        if (endsGroup(line)) return { items, end: j - 1, simple: false };
        if (P.ITEM.test(line)) items.push([j, j]);
        else if (needsLineGuard(line)) simple = false;
        else items[items.length - 1][1] = j;
      }
      const end = j - 1;
      while (j < this.limit && this.lines.isBlank(j)) j++;
      if (j === this.limit || !P.ITEM.test(this.n[j]) && !attachesToList(this.n[j])) {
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
    return isDirective(this.n[start - 1]) || isDirective(this.line(end + 1));
  }

  private endOfGroup(start: number, stopsBefore: (line: string) => boolean): number {
    let j = start + 1;
    while (j < this.limit && !this.lines.isBlank(j) && !stopsBefore(this.n[j])) j++;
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

  /**
   * The line after the last one the current block may use: the scan's end, or in a region read
   * from inside a box, that box's closing fence.
   */
  private get limit(): number {
    const depth = this.open.length;
    if (depth === 0) return this.end;
    if (this.closing?.depth !== depth || this.closing.line < this.i) {
      const delimiter = this.open[depth - 1].delimiter;
      let j = this.i;
      while (j < this.end && this.n[j] !== delimiter) j++;
      this.closing = { depth, line: j };
    }
    return this.closing.line;
  }
  private closing: { depth: number; line: number } | null = null;

  /** C-11: how deep the blocks this scan reads now lie in boxes. */
  private get boxDepth(): number {
    return this.depth + this.open.length;
  }

  /** SUC-07: the closing fence of a box that was open where the region starts. */
  private closeOpen(top: OpenFence): void {
    this.metaStart = null;
    this.blocks.push({ ...top, side: "close", range: this.lines.range(this.i, this.i) });
    this.open.pop();
    this.i++;
  }

  /** Line `j` if this scan reads it; undefined past its end. */
  private line(j: number): string | undefined {
    return j < this.limit ? this.n[j] : undefined;
  }

  /** The last non-blank line this scan reads. */
  private lastNonBlank(): number {
    let j = this.limit - 1;
    while (j > this.i && this.lines.isBlank(j)) j--;
    return j;
  }

  /**
   * C-11: a box at the current line, closed at line `close`, becomes an opening fence, the blocks
   * inside, read by a scan of their own, and a closing fence. False leaves it to C-03, which makes
   * it read-only as a whole.
   */
  private box(delimiter: string, close: number): boolean {
    const start = this.metaStart ?? this.i;
    const meta = boxMeta(this.n.slice(start, this.i));
    const box = meta === null ? null : boxKind(delimiter, meta.style);
    if (meta === null || box === null || this.boxDepth + 1 > MAX_BOX_DEPTH) return false;
    if (!this.standsAlone(start) || this.holdsDirective(close)) return false;
    const range = this.lines.range(start, Math.min(close, this.limit - 1));
    if (utf8Length(this.lines.source.slice(range.start, range.end)) > MAX_BOX_BYTES) return false;
    const depth = this.boxDepth + 1;
    const closed = close < this.limit;
    const label = box === "admonition" ? meta.style as AdmonitionLabel : null;
    const fence = (side: "open" | "close", from: number, to: number): Block => ({
      kind: "fence",
      range: this.lines.range(from, to),
      side,
      box,
      delimiter,
      label,
      title: meta.title,
      id: meta.id,
      depth,
    });
    this.blocks.push(fence("open", this.takeMeta(start), this.i));
    const context: ReadContext = { afterHeader: true, inPartIntro: false, inList: false };
    const scan = new Scan(this.lines, context, { start: this.i + 1, end: close, depth });
    this.blocks.push(...scan.run());
    // SUC-07: a region may end inside a box; its closing fence then lies after the region.
    if (closed) this.blocks.push(fence("close", close, close));
    this.i = close + 1;
    this.inList = false;
    return true;
  }

  /** C-14, BR-40: a code block from the delimiter at the current line to line `close`. */
  private code(delimiter: string, close: number): boolean {
    const literal = delimiter[0] === ".";
    if (!/^(-{4,}|\.{4,})$/.test(delimiter)) return false;
    const start = this.metaStart ?? this.i;
    const meta = codeMeta(this.n.slice(start, this.i), literal);
    if (meta === null || !this.standsAlone(start) || this.holdsDirective(close)) return false;
    // BR-40: Asciidoctor drops the backslash of an escaped directive.
    if (this.n.slice(this.i + 1, close).some((l) => /^\\(include|if\w*|endif)::/.test(l))) {
      return false;
    }
    const range = this.lines.range(start, close);
    if (utf8Length(this.lines.source.slice(range.start, range.end)) > MAX_CODE_BYTES) return false;
    this.blocks.push({
      kind: "code",
      range: this.lines.range(this.takeMeta(start), close),
      delimiter,
      delimiterLine: this.i,
      literal,
      language: meta.language,
      text: close > this.i + 1 ? this.lines.text(this.i + 1, close - 1) : "",
    });
    this.i = close + 1;
    this.inList = false;
    return true;
  }

  /** C-12, BR-35: a simple table from the delimiter at the current line to line `close`. */
  private table(delimiter: string, close: number): boolean {
    if (!PSV_DELIMITER.test(delimiter)) return false;
    const start = this.metaStart ?? this.i;
    const meta = tableMeta(this.n.slice(start, this.i));
    if (meta === null || !this.standsAlone(start) || this.holdsDirective(close)) return false;
    const range = this.lines.range(start, close);
    const source = this.lines.source.slice(range.start, range.end);
    if (source.length > MAX_TABLE_BYTES || encoder.encode(source).length > MAX_TABLE_BYTES) {
      return false;
    }
    const body = readTableBody(this.lines, this.i, close, meta);
    if (body === null) return false;
    this.blocks.push({
      kind: "table",
      range: this.lines.range(this.takeMeta(start), close),
      delimiter,
      delimiterLine: this.i,
      title: meta.title,
      cols: meta.cols,
      header: body.header,
      rows: body.rows,
    });
    this.i = close + 1;
    this.inList = false;
    return true;
  }

  /**
   * A delimited block whose metadata start at line `start` stands on its own. Touching the block
   * before (a list item's `+` and its metadata), after an empty term, or in a part intro,
   * Asciidoctor may nest it in that block.
   */
  private standsAlone(start: number): boolean {
    const before = start > this.start ? this.n[start - 1] : this.touching ? "touching" : "";
    if ((before !== "" && !P.COMMENT.test(before)) || this.followsEmptyTerm(start)) return false;
    return !this.inPartIntro;
  }

  /** Directives work on lines, across a delimited block's border: one between the delimiters. */
  private holdsDirective(close: number): boolean {
    return this.n.slice(this.i + 1, close).some((l) =>
      P.PREPROC.test(l) || P.ENDIF.test(l) || P.INCLUDE.test(l)
    );
  }

  private takeMeta(start: number): number {
    const from = this.metaStart ?? start;
    this.metaStart = null;
    return from;
  }
}
