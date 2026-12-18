/**
 * Table writer (BR-36, BR-37, ADR-011): writes the changed cells, rows and columns of a table into
 * its source as a list of byte edits. A changed cell rewrites only its text between its separator
 * and the next separator or line end; new rows and columns follow the table's layout; everything
 * else keeps its bytes. Cell text is written like a paragraph (BR-19, BR-20), word by
 * word on the lines where the words stand (BR-02).
 */
import type { TableCell, TableItem } from "./document.ts";
import { type Inline, type Run, toUnits, type Unit } from "./inline.ts";
import { writeUnit } from "./canonical-writer.ts";
import { withoutGuard } from "./escapes.ts";
import { endsWithSpecifier } from "./table-lexer.ts";
import { BAR } from "./table-reader.ts";
import { rewriteParagraph } from "./unit-writers.ts";
import type { Line } from "./written-lines.ts";

/** The part of a table block the writer needs: its range, its header row and its cells. */
export interface TableSource {
  readonly range: { readonly start: number; readonly end: number };
  readonly header: boolean;
  readonly rows: readonly (readonly TableCell[])[];
}

/** A replacement of the bytes `start` to `end` of the source. */
interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/**
 * BR-36: the source of table `b` (its range in `source`) with the rows and cells of `item`; null
 * if a cell cannot be written, or if the item reorders rows or columns, gives rows other columns,
 * moves the header row (D-R2-11) or changes a locked cell.
 */
export function writeTable(source: string, b: TableSource, item: TableItem): string | null {
  const cols = columns(b, item);
  if (cols === null) return null;
  const at = new Lines(source);
  const edits: Edit[] = [];
  const kept = item.rows.flatMap((r) => r.row === null ? [] : [r.row]);
  for (const r of b.rows.keys()) {
    if (!kept.includes(r)) edits.push(removedRow(at, b, r));
  }
  const oneLine = rowOnOneLine(at, b.rows[b.header && b.rows.length > 1 ? 1 : 0]);
  for (const [i, row] of item.rows.entries()) {
    if (row.row === null) {
      const next = item.rows.slice(i + 1).find((r) => r.row !== null)?.row ?? null;
      const text = newRow(row, oneLine, at.eolOf(b.range.start));
      if (text === null) return null;
      edits.push(next === null ? atEnd(at, b, text, oneLine) : beforeRow(at, b.rows[next], text));
      continue;
    }
    const rowEdits = keptRow(source, at, b, row.row, row, cols);
    if (rowEdits === null) return null;
    edits.push(...rowEdits);
  }
  const blanks = blanksUnderFirstRow(at, b, item, cols, edits);
  if (blanks !== null) edits.push(blanks);
  const width = b.rows[0].length;
  if (cols.length !== width || cols.some((c, i) => c !== i)) {
    const attribute = colsEdit(source, b, cols);
    if (attribute === undefined) return null;
    if (attribute !== null) edits.push(attribute);
  }
  return applied(source, b.range, edits);
}

/**
 * REQ-101, D-R2-3: the source of a new table: a header row and one line per row, without a `cols`
 * attribute; null if its rows are not new and of one width, or a cell cannot be written.
 */
export function newTable(item: TableItem, eol: string): string | null {
  const width = item.rows[0]?.cells.length ?? 0;
  if (width === 0) return null;
  const rows: string[] = [];
  for (const row of item.rows) {
    if (row.row !== null || row.cells.length !== width) return null;
    if (row.cells.some((c) => c.col !== null || c.runs === null)) return null;
    const text = newRow(row, true, eol);
    if (text === null) return null;
    rows.push(text);
  }
  return `[%header]${eol}|===${eol}${rows.join("")}|===`;
}

/** The base columns of the item's rows in order, null for a new one; null if the rows disagree. */
function columns(b: TableSource, item: TableItem): (number | null)[] | null {
  if (item.rows.length === 0) return null;
  const cols = item.rows[0].cells.map((c) => c.col);
  const width = b.rows[0].length;
  let last = -1;
  for (const c of cols) {
    if (c === null) continue;
    if (c <= last || c >= width) return null;
    last = c;
  }
  if (cols.length === 0 || cols.every((c) => c === null)) return null;
  let lastRow = -1;
  for (const row of item.rows) {
    if (row.cells.length !== cols.length || row.cells.some((c, i) => c.col !== cols[i])) {
      return null;
    }
    if (row.row === null) {
      if (row.cells.some((c) => c.runs === null)) return null;
      continue;
    }
    if (row.row <= lastRow || row.row >= b.rows.length) return null;
    lastRow = row.row;
  }
  // D-R2-11: the header row stays the first row.
  if (b.header && item.rows[0].row !== 0) return null;
  return cols;
}

/** BR-36: the edits of a kept row: changed cells, and the cells of new and deleted columns. */
function keptRow(
  source: string,
  at: Lines,
  b: TableSource,
  r: number,
  row: TableItem["rows"][number],
  cols: readonly (number | null)[],
): Edit[] | null {
  const base = b.rows[r];
  const edits: Edit[] = [];
  const cells = b.rows.flat();
  for (const [i, cell] of row.cells.entries()) {
    if (cell.col === null) continue;
    const old = base[cell.col];
    if (cell.runs === null || old.content === null) {
      if (cell.runs !== null || old.content !== null) return null;
      continue;
    }
    if (cell.runs === old.content.runs) continue;
    const text = cellSource(source.slice(old.start, old.end), old.content, cell.runs);
    if (text === null) return null;
    // BR-37: Asciidoctor would read a last word such as `b` or `a` right before the next
    // separator as that cell's specifier.
    const next = cells[cells.indexOf(old) + 1];
    const guard = next !== undefined && next.specStart === old.end && i + 1 < cols.length &&
        cols[i + 1] !== null && endsWithSpecifier(lastLine(text))
      ? " "
      : "";
    edits.push({ start: old.start, end: old.end, text: text + guard });
  }
  // Deleted columns: a cell alone on its lines takes them; else its bytes up to the next cell, or,
  // last on its line, from the nearest kept cell before it on that line.
  for (const [c, old] of base.entries()) {
    if (cols.includes(c)) continue;
    const next = base[c + 1];
    if (aloneOnLines(at, base, c)) {
      edits.push({ start: at.start(old.specStart), end: at.next(cellEnd(old)), text: "" });
    } else if (next !== undefined && at.sameLine(cellEnd(old), next.specStart)) {
      edits.push({ start: old.specStart, end: next.specStart, text: "" });
    } else {
      const before = base.slice(0, c).reverse();
      const onLine = before.filter((p) => at.sameLine(cellEnd(p), old.specStart));
      const left = onLine.find((p) => cols.includes(base.indexOf(p))) ?? onLine[onLine.length - 1];
      if (left === undefined) return null;
      edits.push({ start: left.end, end: at.end(cellEnd(old)), text: "" });
    }
  }
  // New columns, each group after its nearest kept neighbour on the left, or before the first: on
  // that cell's line unless the cell stands alone on its lines; then on lines of their own.
  for (let i = 0; i < cols.length; i++) {
    if (cols[i] !== null) continue;
    let j = i;
    const texts: string[] = [];
    for (; j < cols.length && cols[j] === null; j++) {
      const text = freshCell(row.cells[j].runs!);
      if (text === null) return null;
      texts.push(text);
    }
    if (i > 0) {
      const c = cols[i - 1]!;
      const left = base[c];
      const inline = base.length === 1 || !aloneOnLines(at, base, c);
      const pos = inline ? left.end : at.next(cellEnd(left));
      edits.push({
        start: pos,
        end: pos,
        text: inline ? texts.map((t) => ` |${t}`).join("") : lines(texts, at, left),
      });
    } else {
      const c = cols[j]!;
      const first = base[c];
      const inline = base.length === 1 || !aloneOnLines(at, base, c);
      const pos = inline ? first.specStart : at.start(first.specStart);
      edits.push({
        start: pos,
        end: pos,
        text: inline ? texts.map((t) => `|${t} `).join("") : lines(texts, at, first),
      });
    }
    i = j;
  }
  return edits;
}

/**
 * #86, BR-36: Asciidoctor reads a first line followed by a blank line as a header row. When deleted
 * columns leave the first row of a table without one on a single line, that line loses the blank
 * lines below it.
 */
function blanksUnderFirstRow(
  at: Lines,
  b: TableSource,
  item: TableItem,
  cols: readonly (number | null)[],
  edits: readonly Edit[],
): Edit | null {
  if (b.header || item.rows[0].row !== 0 || cols.includes(null)) return null;
  const first = b.rows[0];
  const kept = cols.map((c) => first[c!]);
  if (kept.length === first.length || !rowOnOneLine(at, kept)) return null;
  // The line after the row once the deleted cells' lines are gone.
  let pos = at.next(cellEnd(first[first.length - 1]));
  const start = pos;
  while (pos < b.range.end && at.blank(pos)) pos = at.next(pos);
  if (pos === start || edits.some((e) => e.start < pos && e.end > start)) return null;
  return { start, end: pos, text: "" };
}

/** The new cells `texts` on lines of their own. */
const lines = (texts: string[], at: Lines, near: TableCell) =>
  texts.map((t) => `|${t}${at.eolOf(near.specStart)}`).join("");

/** Where a cell's source ends: after its text, or after its separator if it has none. */
const cellEnd = (cell: TableCell) => Math.max(cell.end, cell.start);

/**
 * Whether cell `c` of a row stands alone on its lines: nothing but blanks before it on its first
 * line, and the next cell of the row, if any, on a later line.
 */
function aloneOnLines(at: Lines, row: readonly TableCell[], c: number): boolean {
  const cell = row[c];
  const next = row[c + 1];
  const lineStart = at.start(cell.specStart);
  const before = at.text(lineStart, cell.specStart).trim() === "";
  return before && (next === undefined || !at.sameLine(cellEnd(cell), next.specStart));
}

/** Whether a row stands on one line: its first and last cell start on the same line. */
function rowOnOneLine(at: Lines, row: readonly TableCell[]): boolean {
  return at.start(row[0].specStart) === at.start(row[row.length - 1].specStart);
}

/**
 * BR-36: a deleted row takes its lines and the blank line before it; if that blank line separates
 * the header row from the body, or there is none, the blank line after it instead.
 */
function removedRow(at: Lines, b: TableSource, r: number): Edit {
  const row = b.rows[r];
  let start = at.start(row[0].specStart);
  let end = at.next(cellEnd(row[row.length - 1]));
  const before = start > 0 ? at.start(start - 1) : start;
  const blankBefore = before < start && at.blank(before);
  const underHeader = b.header && r === 1;
  if (blankBefore && !underHeader) start = before;
  else if (end < b.range.end && at.blank(end)) end = at.next(end);
  return { start, end, text: "" };
}

/** BR-36: a new row's source in the table's layout; null if a cell cannot be written. */
function newRow(row: TableItem["rows"][number], oneLine: boolean, eol: string): string | null {
  const texts: string[] = [];
  for (const cell of row.cells) {
    const text = freshCell(cell.runs!);
    if (text === null) return null;
    texts.push(text);
  }
  return oneLine
    ? texts.map((t) => `|${t}`).join(" ") + eol
    : texts.map((t) => `|${t}${eol}`).join("");
}

/** BR-36: a new row before row `next`; in one-cell-per-line layout a blank line follows it. */
function beforeRow(at: Lines, next: readonly TableCell[], text: string): Edit {
  const start = at.start(next[0].specStart);
  const oneLine = rowOnOneLine(at, next);
  return { start, end: start, text: oneLine ? text : text + at.eolOf(start) };
}

/** BR-36: a new last row, before the closing delimiter; in one-cell-per-line layout after a blank line. */
function atEnd(at: Lines, b: TableSource, text: string, oneLine: boolean): Edit {
  const close = at.start(b.range.end - 1);
  return { start: close, end: close, text: oneLine ? text : at.eolOf(close) + text };
}

/**
 * BR-36, D-R2-12: the edit of the `cols` attribute for the new columns; null if the table has
 * none, undefined if it cannot be written.
 */
function colsEdit(
  source: string,
  b: TableSource,
  cols: readonly (number | null)[],
): Edit | null | undefined {
  const text = source.slice(b.range.start, b.range.end);
  const meta = text.slice(0, text.search(/^\|={3,}/m));
  const attribute = /^\[.*\]\r?$/m.exec(meta);
  if (attribute === null) return null;
  const found = /(?:^|[\[,\s])cols\s*=\s*(?:"([^"]*)"|'([^']*)'|([^,\]\s]*))/.exec(attribute[0]);
  if (found === null) return null;
  const value = found[1] ?? found[2] ?? found[3];
  const valueStart = attribute.index + found.index + found[0].length -
    (found[3] !== undefined ? value.length : value.length + 1);
  const written = newCols(value, b.rows[0].length, cols);
  if (written === null) return undefined;
  const start = b.range.start + valueStart;
  return { start, end: start + value.length, text: written };
}

/** BR-36, D-R2-12: a `cols` value for the columns `cols` of a table of `width` base columns. */
export function newCols(
  value: string,
  width: number,
  cols: readonly (number | null)[],
): string | null {
  if (/^[1-9]\d*$/.test(value)) return String(cols.length);
  const separator = value.includes(";") ? ";" : ",";
  const entries = value.split(/[,;]/).map((e) => e.trim());
  // Each base column: the index of its entry, and the entry's text without multiplier.
  const owner: { entry: number; rest: string }[] = [];
  for (const [e, entry] of entries.entries()) {
    const m = /^(?:([1-9]\d*)\*)?(.*)$/.exec(entry)!;
    for (let k = 0; k < Number(m[1] ?? 1); k++) owner.push({ entry: e, rest: m[2] });
  }
  if (owner.length !== width) return null;
  if (cols.length === 1) {
    const rest = owner[cols[0] ?? 0].rest;
    const m = /^([<^>]?(?:\.[<^>])?)(?:\d+%?|~)?([dsemh]?)$/.exec(rest);
    return m === null ? null : `${m[1]}1${m[2]}`;
  }
  // New columns copy their left neighbour's entry, a new first column the first entry; a copy of
  // an entry with a multiplier joins it.
  const final: { entry: number | null; rest: string }[] = [];
  for (const c of cols) {
    if (c !== null) final.push(owner[c]);
    else {
      const left = final[final.length - 1] ?? owner[0];
      final.push(entries[left.entry!]?.includes("*") ? left : { entry: null, rest: left.rest });
    }
  }
  const out: string[] = [];
  for (let i = 0; i < final.length;) {
    let j = i + 1;
    if (final[i].entry !== null && entries[final[i].entry!].includes("*")) {
      while (j < final.length && final[j].entry === final[i].entry) j++;
      out.push(`${j - i}*${final[i].rest}`);
    } else out.push(final[i].rest);
    i = j;
  }
  return out.join(separator);
}

/** The table's source with `edits`; overlapping deletions merge, any other overlap refuses. */
function applied(
  source: string,
  range: { readonly start: number; readonly end: number },
  edits: Edit[],
): string | null {
  const sorted = edits.map((e, i) => ({ ...e, i })).sort((a, b) =>
    a.start - b.start || (a.end - a.start) - (b.end - b.start) || a.i - b.i
  );
  let out = "";
  let at = range.start;
  for (const e of sorted) {
    if (e.start < at) {
      if (e.text !== "") return null;
      at = Math.max(at, e.end);
      continue;
    }
    out += source.slice(at, e.start) + e.text;
    at = e.end;
  }
  return out + source.slice(at, range.end);
}

/** Line positions in a source. */
class Lines {
  constructor(private readonly source: string) {}
  /** The start of the line holding `pos`. */
  start(pos: number): number {
    return this.source.lastIndexOf("\n", pos - 1) + 1;
  }
  /** The end of the line holding `pos`, before its line end. */
  end(pos: number): number {
    const nl = this.source.indexOf("\n", pos);
    const end = nl < 0 ? this.source.length : nl;
    return this.source[end - 1] === "\r" ? end - 1 : end;
  }
  /** The start of the line after the one holding `pos`. */
  next(pos: number): number {
    const nl = this.source.indexOf("\n", pos);
    return nl < 0 ? this.source.length : nl + 1;
  }
  /** Whether positions `a` and `b` lie on the same line. */
  sameLine(a: number, b: number): boolean {
    return this.start(a) === this.start(b);
  }
  /** The source from `a` to `b`. */
  text(a: number, b: number): string {
    return this.source.slice(a, b);
  }
  /** Whether the line starting at `start` is blank. */
  blank(start: number): boolean {
    return this.source.slice(start, this.end(start)).trim() === "";
  }
  /** The line end of the line holding `pos`, or LF. */
  eolOf(pos: number): string {
    const nl = this.source.indexOf("\n", pos);
    return nl > 0 && this.source[nl - 1] === "\r" ? "\r\n" : "\n";
  }
}

/** BR-37: the source of a new cell: its units written canonically, `|` escaped. */
function freshCell(runs: readonly Run[]): string | null {
  const parts: string[] = [];
  for (const unit of toUnits(runs.map(runWithBar))) {
    const written = writeUnit(unit);
    if (written === null) return null;
    parts.push(written);
  }
  return parts.join(" ").replaceAll(BAR, "\\|");
}

const lastLine = (text: string) => text.slice(text.lastIndexOf("\n") + 1);

/**
 * BR-37: a cell's new text, written over its old source `raw` as a paragraph would be. A `|`
 * becomes `\|`, so that it never starts a cell; the cell's first line follows its separator, so it
 * needs no line guard.
 */
function cellSource(raw: string, content: Inline, runs: readonly Run[]): string | null {
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const old: Line[] = raw.split("\n").map((l) => ({ text: l.replace(/\r$/, ""), eol: "" }));
  const lines = rewriteParagraph(old, withBar(content), runs.map(runWithBar), undefined);
  if (lines === null) return null;
  return lines.map((l, i) => {
    const text = i === 0 && !old[0].text.startsWith("{empty}") ? withoutGuard(l.text) : l.text;
    return text.replaceAll(BAR, "\\|");
  }).join(eol);
}

const bar = (s: string) => s.replaceAll("|", BAR);

function runWithBar(r: Run): Run {
  const marks = r.marks.link === undefined ? r.marks : { ...r.marks, link: bar(r.marks.link) };
  return "atom" in r ? { atom: bar(r.atom), marks } : { text: bar(r.text), marks };
}

/** The content of a cell as the inline reader read it, with the stand-in for `|` (C-12). */
function withBar(content: Inline): Inline {
  const unit = (u: Unit): Unit => ({ ...u, raw: bar(u.raw), runs: u.runs.map(runWithBar) });
  return { units: content.units.map(unit), runs: content.runs.map(runWithBar) };
}
