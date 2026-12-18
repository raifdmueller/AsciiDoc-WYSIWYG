/**
 * Table lexer (C-12, ADR-011): reads the body of a PSV table (`|===`) as Asciidoctor.js 3.0.4 does
 * (`Parser.parse_table`, `parse_cellspec` and `Table::ParserContext`), step by step, and records
 * where each cell lies in the source. Only PSV: other formats are read-only (BR-35). Anything
 * Asciidoctor would report or repair goes into `problems`.
 */

/** A line of the table body: its text as Asciidoctor reads it (trailing whitespace removed). */
export interface TableLine {
  text: string;
  /** Offset of the line's first character in the source. */
  start: number;
}

export type HorizontalAlign = "left" | "center" | "right";
export type VerticalAlign = "top" | "middle" | "bottom";
export type CellStyle =
  | "none"
  | "strong"
  | "emphasis"
  | "monospaced"
  | "header"
  | "literal"
  | "asciidoc";

/** What a cell specifier (`2+`, `^.>`, `3*`, `a`) or a `cols` entry says. */
export interface CellSpec {
  colspan?: number;
  rowspan?: number;
  repeat?: number;
  halign?: HorizontalAlign;
  valign?: VerticalAlign;
  style?: CellStyle;
}

export interface LexCell {
  spec: CellSpec;
  /** Offset where the cell's specifier starts; equals `separator` without one. */
  specStart: number;
  /** Offset of the `|` that opens the cell. */
  separator: number;
  /** The source span of the text, without the whitespace Asciidoctor strips. */
  start: number;
  end: number;
  /** The text as Asciidoctor reads it: `\|` is `|`, lines joined with LF, stripped. */
  text: string;
  /** The cell is a copy made by a duplication specifier (`3*`). */
  copy: boolean;
  /** The style that applies: the cell's own, else its column's; none in the header row. */
  style: CellStyle | undefined;
}

export interface LexedTable {
  rows: LexCell[][];
  /** The first row is a header row, explicit or implicit. */
  header: boolean;
  /** Asciidoctor's column count: from `cols`, else from the first row. */
  colcount: number;
  /** What Asciidoctor would report. */
  problems: string[];
  /** Cells of an incomplete last row, which Asciidoctor drops without a word. */
  dropped: number;
}

export interface LexOptions {
  /** The columns the `cols` attribute gives (`parseColspecs`); null or empty without one. */
  columns: readonly CellSpec[] | null;
  /** The `header` option is set. */
  headerOption: boolean;
  /** The `noheader` option is set. */
  noheaderOption: boolean;
}

const CELL_SPEC_START =
  /^[ \t]*(?:(\d+(?:\.\d*)?|(?:\d*\.)?\d+)([*+]))?([<^>](?:\.[<^>]?)?|(?:[<^>]?\.)?[<^>])?([a-z])?$/;
const CELL_SPEC_END =
  /[ \t]+(?:(\d+(?:\.\d*)?|(?:\d*\.)?\d+)([*+]))?([<^>](?:\.[<^>]?)?|(?:[<^>]?\.)?[<^>])?([a-z])?$/;
/**
 * BR-37: Asciidoctor would read the end of `text`, right before a separator, as the next cell's
 * specifier (`parse_cellspec` at `:end`): a blank, then a span, alignment or any letter.
 */
export function endsWithSpecifier(text: string): boolean {
  const m = CELL_SPEC_END.exec(text);
  return m !== null && lstrip(m[0]) !== "";
}
const COLUMN_SPEC = /^(?:(\d+)\*)?([<^>](?:\.[<^>]?)?|(?:[<^>]?\.)?[<^>])?(\d+%?|~)?([a-z])?$/;

const H_ALIGN: Record<string, HorizontalAlign> = { "<": "left", ">": "right", "^": "center" };
const V_ALIGN: Record<string, VerticalAlign> = { "<": "top", ">": "bottom", "^": "middle" };
export const CELL_STYLES: Record<string, CellStyle> = {
  d: "none",
  s: "strong",
  e: "emphasis",
  m: "monospaced",
  h: "header",
  l: "literal",
  a: "asciidoc",
};

/**
 * What Opal's `String#strip`, `lstrip` and `rstrip` remove: JavaScript whitespace and NUL. Loops,
 * not a trailing `[\s]*$` expression, which backtracks quadratically on long runs of spaces.
 */
const isBlank = (c: string) => c === "\u0000" || /\s/.test(c);
export function lstrip(s: string): string {
  let a = 0;
  while (a < s.length && isBlank(s[a])) a++;
  return s.slice(a);
}
export function rstrip(s: string): string {
  let b = s.length;
  while (b > 0 && isBlank(s[b - 1])) b--;
  return s.slice(0, b);
}
export const strip = (s: string) => lstrip(rstrip(s));
/** Ruby's `to_i`: the leading digits, else 0. */
const toI = (s: string | undefined) => (s === undefined || !/^\d/.test(s) ? 0 : parseInt(s, 10));

/** `Parser.parse_colspecs`: the column specs of a `cols` value; empty if it gives none. */
export function parseColspecs(value: string): CellSpec[] {
  const records = value.includes(" ") ? value.replaceAll(" ", "") : value;
  if (/^\d+$/.test(records) && String(parseInt(records, 10)) === records) {
    return Array.from({ length: parseInt(records, 10) }, () => ({}));
  }
  const specs: CellSpec[] = [];
  for (const record of records.split(records.includes(",") ? "," : ";")) {
    if (record === "") {
      specs.push({});
      continue;
    }
    const m = COLUMN_SPEC.exec(record);
    if (m === null) continue;
    const spec: CellSpec = {};
    if (m[2] !== undefined) alignments(spec, m[2]);
    if (m[4] !== undefined && m[4] in CELL_STYLES) spec.style = CELL_STYLES[m[4]];
    const repeat = m[1] === undefined ? 1 : toI(m[1]);
    for (let i = 0; i < repeat; i++) specs.push({ ...spec });
  }
  return specs;
}

function alignments(spec: CellSpec, part: string): void {
  const [col, row] = part.split(".");
  if (col && col in H_ALIGN) spec.halign = H_ALIGN[col];
  if (row && row in V_ALIGN) spec.valign = V_ALIGN[row];
}

/** `parse_cellspec`'s spec from a match of either specifier expression. */
function specFrom(m: RegExpExecArray): CellSpec {
  const spec: CellSpec = {};
  if (m[1] !== undefined) {
    const [c, r] = m[1].split(".");
    const colspec = c ? toI(c) : 1;
    const rowspec = r ? toI(r) : 1;
    if (m[2] === "+") {
      if (colspec !== 1) spec.colspan = colspec;
      if (rowspec !== 1) spec.rowspan = rowspec;
    } else if (m[2] === "*" && colspec !== 1) spec.repeat = colspec;
  }
  if (m[3] !== undefined) alignments(spec, m[3]);
  if (m[4] !== undefined && m[4] in CELL_STYLES) spec.style = CELL_STYLES[m[4]];
  return spec;
}

interface PendingSpec {
  spec: CellSpec;
  specStart: number;
  separator: number;
}

/** Lexes the table body `lines` (the lines between the fences) of `source`. */
export function lexTable(
  source: string,
  lines: readonly TableLine[],
  opts: LexOptions,
): LexedTable {
  return new Lexer(source, lines, opts).run();
}

class Lexer {
  private next = 0;
  private readonly problems: string[] = [];
  private readonly rows: LexCell[][] = [];
  private colcount: number;
  private readonly explicitColumns: boolean;
  private columns = 0;
  private buffer = "";
  /** The source span the buffer was read from. */
  private bufferStart = -1;
  private bufferEnd = -1;
  private readonly cellspecs: PendingSpec[] = [];
  private cellOpen = false;
  private activeRowspans: number[] = [0];
  private columnVisits = 0;
  private currentRow: LexCell[] = [];
  private linenum = -1;
  private header: boolean | "implicit" = false;
  /**
   * Cells of a row that may be an implicit header: if it is none, Asciidoctor gives them the style
   * of their specifier or column, and reads the text anew in the styles `a` and `l`
   * (`Cell#reinitialize`).
   */
  private readonly provisional: { cell: LexCell; raw: string; style: CellStyle | undefined }[] = [];

  private readonly columnSpecs: readonly CellSpec[];

  constructor(
    private readonly sourceText: string,
    private readonly lines: readonly TableLine[],
    private readonly opts: LexOptions,
  ) {
    this.columnSpecs = opts.columns ?? [];
    this.explicitColumns = this.columnSpecs.length > 0;
    this.colcount = this.explicitColumns ? this.columnSpecs.length : -1;
    this.columns = this.explicitColumns ? this.columnSpecs.length : 0;
  }

  run(): LexedTable {
    // Comment lines never reach Asciidoctor's table parser (`skip_line_comments`).
    const skipped = this.skipBlankLines();
    let implicitHeader = false;
    if (this.opts.headerOption) this.header = true;
    else if (skipped === 0 && !this.opts.noheaderOption) {
      this.header = "implicit";
      implicitHeader = true;
    }
    let loopIdx = -1;
    let boundary: number | null = null;
    for (let read = this.readLine(); read !== null; read = this.readLine()) {
      let line: string | null = read.text;
      let at = read.start;
      const beyondFirst = ++loopIdx > 0;
      if (beyondFirst && line === "") {
        line = null;
        if (boundary !== null) boundary++;
      } else if (line.startsWith("|")) {
        this.closeOpenCell({ spec: {}, specStart: at, separator: at });
        line = line.slice(1);
        at++;
        boundary = null;
      } else {
        const bar = line.indexOf("|");
        const m = bar < 0 ? null : CELL_SPEC_START.exec(line.slice(0, bar));
        if (m !== null) {
          this.closeOpenCell({ spec: specFrom(m), specStart: at, separator: at + bar });
          line = line.slice(bar + 1);
          at += bar + 1;
          boundary = null;
        } else if (boundary !== null && boundary === loopIdx) {
          this.header = false;
          implicitHeader = false;
          boundary = null;
        }
      }
      if (!beyondFirst && implicitHeader) {
        if (this.hasMoreLines() && this.peekLine()!.text === "") boundary = 1;
        else {
          this.header = false;
          implicitHeader = false;
        }
      }
      this.readCells(line, at, read);
      if (this.cellOpen) {
        if (!this.hasMoreLines()) this.closeCell(true);
      } else if (!this.hasMoreLines()) break;
      else this.skipBlankLines();
    }
    if (implicitHeader) this.header = true;
    // `partition_header_footer`: a first row that is no header after all is read as a body row.
    else if (this.provisional.length > 0) {
      for (const { cell, raw, style } of this.provisional) {
        if (style === "asciidoc" || style === "literal") cell.text = cellText(raw, style);
        cell.style = style;
      }
    }
    return {
      rows: this.rows,
      header: this.header !== false && this.rows.length > 0,
      colcount: this.colcount,
      problems: this.problems,
      dropped: this.currentRow.length,
    };
  }

  /** The inner loop of `parse_table` for PSV: the cells on the rest of one line. */
  private readCells(text: string | null, at: number, read: TableLine): void {
    let line = text;
    for (;;) {
      const bar = line === null ? -1 : line.indexOf("|");
      if (line === null || bar < 0) {
        this.append(line ?? "", at, read.start + read.text.length);
        this.buffer += "\n";
        this.cellOpen = true;
        return;
      }
      const pre = line.slice(0, bar);
      const post = line.slice(bar + 1);
      if (pre.endsWith("\\")) {
        // An escaped separator is text: the backslash goes.
        this.append(pre.slice(0, -1), at, at + bar + 1);
        this.buffer += "|";
        line = post;
        at += bar + 1;
        if (line === "") {
          this.buffer += "\n";
          this.cellOpen = true;
          return;
        }
        continue;
      }
      const end = CELL_SPEC_END.exec(pre);
      let specStart = at + bar;
      let spec: CellSpec = {};
      let cellText = pre;
      if (end !== null) {
        if (lstrip(end[0]) === "") cellText = rstrip(pre);
        else {
          spec = specFrom(end);
          cellText = pre.slice(0, end.index);
          specStart = at + end.index + (end[0].length - lstrip(end[0]).length);
        }
      }
      this.cellspecs.push({ spec, specStart, separator: at + bar });
      this.append(cellText, at, at + cellText.length);
      line = post === "" ? null : post;
      at += bar + 1;
      this.closeCell(false);
    }
  }

  private append(text: string, from: number, to: number): void {
    if (this.bufferStart < 0) this.bufferStart = from;
    this.bufferEnd = to;
    this.buffer += text;
  }

  private closeOpenCell(next: PendingSpec): void {
    this.cellspecs.push(next);
    if (this.cellOpen) this.closeCell(true);
    this.linenum++;
  }

  private closeCell(eol: boolean): void {
    const raw = this.buffer;
    const [from, to] = [this.bufferStart, this.bufferEnd];
    this.buffer = "";
    this.bufferStart = this.bufferEnd = -1;
    let pending = this.cellspecs.shift();
    if (pending === undefined) {
      this.problems.push("table missing leading separator");
      pending = { spec: {}, specStart: from, separator: from };
    }
    const { repeat = 1, ...spec } = pending.spec;
    for (let i = 1; i <= repeat; i++) {
      const index = this.currentRow.length;
      if (this.colcount === -1) {
        this.columns += Math.max(1, spec.colspan ?? 1);
      } else if (index >= this.columns) {
        this.problems.push("dropping cell because it exceeds specified number of columns");
        return;
      }
      const span = trimmedSpan(this.source(from, to, raw), from, to);
      const style = this.cellStyle(index, spec);
      const bodyStyle = spec.style ?? this.columnSpecs[index]?.style;
      const cell: LexCell = {
        spec,
        specStart: pending.specStart,
        separator: pending.separator,
        start: span[0],
        end: span[1],
        text: cellText(raw, style),
        copy: i > 1,
        style,
      };
      this.currentRow.push(cell);
      if (this.header === "implicit" && this.rows.length === 0) {
        this.provisional.push({ cell, raw, style: bodyStyle });
      }
      if (spec.rowspan !== undefined && spec.rowspan !== 1) {
        for (let r = 1; r < spec.rowspan; r++) {
          this.activeRowspans[r] = (this.activeRowspans[r] ?? 0) + (spec.colspan ?? 1);
        }
      }
      this.columnVisits += spec.colspan ?? 1;
      const endOfRow = this.colcount === -1 ||
        this.columnVisits + this.activeRowspans[0] === this.colcount;
      if (endOfRow && (this.colcount !== -1 || this.linenum > 0 || (eol && i === repeat))) {
        this.closeRow();
      }
    }
    this.cellOpen = false;
  }

  /** The source text the buffer was read from. */
  private source(from: number, to: number, raw: string): string {
    return from < 0 ? raw : this.sourceText.slice(from, to);
  }

  /** The style that decides how Asciidoctor trims the cell's text. */
  private cellStyle(index: number, spec: CellSpec): CellStyle | undefined {
    const inHeaderRow = this.header !== false && this.rows.length === 0;
    return inHeaderRow ? undefined : spec.style ?? this.columnSpecs[index]?.style;
  }

  private closeRow(): void {
    this.rows.push(this.currentRow);
    if (this.colcount === -1) this.colcount = this.columnVisits;
    this.columnVisits = 0;
    this.currentRow = [];
    this.activeRowspans.shift();
    if (!this.activeRowspans[0]) this.activeRowspans[0] = 0;
  }

  private readLine(): TableLine | null {
    while (this.next < this.lines.length && isComment(this.lines[this.next].text)) this.next++;
    return this.next < this.lines.length ? this.lines[this.next++] : null;
  }

  private peekLine(): TableLine | null {
    let k = this.next;
    while (k < this.lines.length && isComment(this.lines[k].text)) k++;
    return k < this.lines.length ? this.lines[k] : null;
  }

  private hasMoreLines(): boolean {
    return this.peekLine() !== null;
  }

  private skipBlankLines(): number {
    let n = 0;
    for (let l = this.peekLine(); l !== null && l.text === ""; l = this.peekLine()) {
      this.readLine();
      n++;
    }
    return n;
  }
}

/** Asciidoctor's line comment: `//`, but not `///`. */
const isComment = (text: string) => text.startsWith("//") && !text.startsWith("///");

/** The span of `text` (read from `from` to `to`) without leading and trailing whitespace. */
function trimmedSpan(text: string, from: number, to: number): [number, number] {
  if (from < 0) return [to, to];
  let a = 0;
  let b = text.length;
  while (a < b && isBlank(text[a])) a++;
  while (b > a && isBlank(text[b - 1])) b--;
  return a === b ? [from, from] : [from + a, from + b];
}

/** `Table::Cell#initialize`: the text Asciidoctor keeps for a cell of this style. */
function cellText(raw: string, style: CellStyle | undefined): string {
  if (style === "asciidoc") {
    let t = rstrip(raw);
    if (!t.startsWith("\n")) return lstrip(t);
    while (t.startsWith("\n")) t = t.slice(1);
    return t;
  }
  if (style === "literal") {
    let t = rstrip(raw);
    while (t.startsWith("\n")) t = t.slice(1);
    return t;
  }
  return strip(raw);
}
