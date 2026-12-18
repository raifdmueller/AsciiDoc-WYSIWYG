/**
 * Table reader (C-12, BR-35, VR-20, ADR-011): decides whether a PSV table is simple and reads its
 * cells with the table lexer and the inline reader. Any doubt leaves the table read-only as a whole.
 */
import type { TableCell } from "./document.ts";
import { type Inline, readInline, type Run, type Unit } from "./inline.ts";
import { P } from "./patterns.ts";
import type { SourceLines } from "./source-lines.ts";
import { type CellSpec, lexTable, parseColspecs, rstrip, type TableLine } from "./table-lexer.ts";

/** BR-35, D-R2-14: the largest simple table; REQ-125 measured it in #72. */
export const MAX_TABLE_BYTES = 1024 * 1024;
export const MAX_TABLE_CELLS = 200;
export const MAX_TABLE_COLUMNS = 64;
/** BR-35: the longest cell text, in UTF-8 bytes. */
export const MAX_CELL_BYTES = 64 * 1024;

/** C-12: the delimiter of a PSV table. */
export const PSV_DELIMITER = /^\|={3,}$/;

export interface TableMeta {
  title: string | null;
  cols: string | null;
  headerOption: boolean;
  noheaderOption: boolean;
}

/** VR-20: the options a simple table may have. */
const OPTIONS = new Set(["header", "noheader", "autowidth"]);
/** VR-20: attributes that change how Asciidoctor reads the table or its title. */
const REFUSED = new Set(["format", "separator", "rowcount", "title", "subs"]);
/** VR-20: one entry of a `cols` list. */
const COLS_ENTRY = /^(?:([1-9]\d*)\*)?(?:[<^>](?:\.[<^>])?|\.[<^>])?(?:\d+%?|~)?[dsemh]?$/;
const SHORTHANDS = /^(?:[#.%][A-Za-z_][\w-]*)*$/;
const NAMED = /([A-Za-z_][\w-]*)\s*=\s*/y;
const ANCHOR = /^\[\[[A-Za-z_][\w:.-]*\]\]$/;

/**
 * C-12, VR-20: the metadata lines above a table, if they hold only comments, a block title, an
 * anchor and one attribute line the editor understands; null for anything else.
 */
export function tableMeta(lines: readonly string[]): TableMeta | null {
  const meta: TableMeta = { title: null, cols: null, headerOption: false, noheaderOption: false };
  let attributes = false;
  for (const line of lines) {
    if (P.COMMENT.test(line) || ANCHOR.test(line)) continue;
    if (/^\.[^\s.]/.test(line) && meta.title === null) {
      meta.title = line.slice(1);
      continue;
    }
    const m = line.match(/^\[(.*)\]$/);
    if (m === null || attributes || m[1].includes("{")) return null;
    attributes = true;
    const entries = attributeEntries(m[1]);
    if (entries === null) return null;
    for (const [i, [name, value]] of entries.entries()) {
      if (name === null) {
        if (i > 0 || !SHORTHANDS.test(value)) return null;
        const options = [...value.matchAll(/%([\w-]+)/g)].map((o) => o[1]);
        if (!setOptions(meta, options)) return null;
      } else if (REFUSED.has(name)) return null;
      else if (name === "cols") meta.cols = value;
      else if (name === "options" || name === "opts") {
        if (!setOptions(meta, value.split(",").map((o) => o.trim()))) return null;
      }
    }
  }
  if (meta.cols !== null && columnCount(meta.cols) === null) return null;
  return meta;
}

function setOptions(meta: TableMeta, options: readonly string[]): boolean {
  if (!options.every((o) => OPTIONS.has(o))) return false;
  meta.headerOption ||= options.includes("header");
  meta.noheaderOption ||= options.includes("noheader");
  return true;
}

/**
 * The entries of an attribute list: positional values with a null name, then named ones; values
 * unquoted up to the next comma, or double- or single-quoted and then followed by a comma or not,
 * as Asciidoctor reads them. Null for a quoted positional value or an unclosed quote.
 */
function attributeEntries(list: string): [string | null, string][] | null {
  const entries: [string | null, string][] = [];
  let i = 0;
  const skipSpaces = () => {
    while (list[i] === " ") i++;
  };
  do {
    skipSpaces();
    NAMED.lastIndex = i;
    const named = NAMED.exec(list);
    const name = named?.[1] ?? null;
    if (named !== null) i = NAMED.lastIndex;
    const quote = list[i];
    if (quote === '"' || quote === "'") {
      if (name === null) return null;
      let value = "";
      let j = i + 1;
      for (; j < list.length && list[j] !== quote; j++) {
        if (list[j] === "\\" && list[j + 1] === quote) j++;
        value += list[j];
      }
      if (j === list.length) return null;
      entries.push([name, value]);
      i = j + 1;
      skipSpaces();
      // Asciidoctor needs no comma after a quoted value.
      if (list[i] === ",") i++;
    } else {
      const comma = list.indexOf(",", i);
      const end = comma < 0 ? list.length : comma;
      entries.push([name, list.slice(i, end).trim()]);
      i = end + 1;
    }
  } while (i < list.length);
  return entries;
}

/** VR-20: the number of columns a `cols` value gives; null if the editor does not understand it. */
export function columnCount(cols: string): number | null {
  const value = cols.replaceAll(" ", "");
  let count = 0;
  // As `parseColspecs`: a number in canonical form is a column count.
  if (/^\d+$/.test(value) && String(parseInt(value, 10)) === value) count = parseInt(value, 10);
  else {
    for (const entry of value.split(value.includes(",") ? "," : ";")) {
      const m = COLS_ENTRY.exec(entry);
      if (m === null) return null;
      count += m[1] === undefined ? 1 : parseInt(m[1], 10);
      if (count > MAX_TABLE_COLUMNS) return null;
    }
  }
  return count >= 1 && count <= MAX_TABLE_COLUMNS ? count : null;
}

export interface TableBody {
  header: boolean;
  rows: TableCell[][];
}

const encoder = new TextEncoder();

/**
 * C-12, BR-35: the rows of the table whose body lies between lines `open` and `close` (its
 * delimiters), if the table is simple; null if it stays read-only.
 */
export function readTableBody(
  lines: SourceLines,
  open: number,
  close: number,
  meta: TableMeta,
): TableBody | null {
  const body: TableLine[] = [];
  const lineStarts = new Set<number>();
  for (let j = open + 1; j < close; j++) {
    const text = rstrip(lines.text(j, j));
    // BR-35: comment lines vanish in Asciidoctor; an escaped directive loses its backslash.
    if (P.COMMENT.test(text) || /^\\(include|if\w*|endif)::/.test(text)) return null;
    body.push({ text, start: lines.lineStart(j) });
    lineStarts.add(lines.lineStart(j));
  }
  const columns = meta.cols === null ? null : parseColspecs(meta.cols);
  const lexed = lexTable(lines.source, body, {
    columns,
    headerOption: meta.headerOption,
    noheaderOption: meta.noheaderOption,
  });
  const { rows, colcount } = lexed;
  if (lexed.problems.length > 0 || lexed.dropped > 0 || rows.length === 0) return null;
  if (colcount > MAX_TABLE_COLUMNS || rows.length * colcount > MAX_TABLE_CELLS) return null;
  const result: TableCell[][] = [];
  for (const row of rows) {
    // BR-35: every row is complete and starts on a line of its own.
    if (row.length !== colcount || !lineStarts.has(row[0].specStart)) return null;
    const cells: TableCell[] = [];
    for (const [c, cell] of row.entries()) {
      if (!plainSpec(cell.spec) || cell.copy) return null;
      if (/\n\s*\n/.test(cell.text)) return null;
      if (
        cell.text.length * 3 > MAX_CELL_BYTES && encoder.encode(cell.text).length > MAX_CELL_BYTES
      ) {
        return null;
      }
      const column: CellSpec = columns?.[c] ?? {};
      cells.push({
        specStart: cell.specStart,
        start: cell.start,
        end: cell.end,
        text: cell.text,
        content: cellInline(cell.text),
        halign: cell.spec.halign ?? column.halign ?? null,
        valign: cell.spec.valign ?? column.valign ?? null,
        style: cell.style ?? null,
      });
    }
    result.push(cells);
  }
  return { header: lexed.header, rows: result };
}

/**
 * BR-35: no span, no duplication and no style that reads the cell as blocks or verbatim. A column
 * of such a style is refused by VR-20; a header cell's own style counts too, though Asciidoctor
 * ignores it, because the header row may move (D-R2-11).
 */
function plainSpec(spec: CellSpec): boolean {
  return spec.colspan === undefined && spec.rowspan === undefined && spec.repeat === undefined &&
    spec.style !== "asciidoc" && spec.style !== "literal";
}

/** A private-use character that stands for `|` while reading; a cell that holds one is locked. */
export const BAR = "\ue000";

/**
 * C-12: a cell's text read by the inline reader; null for a locked cell. A `|` has no inline
 * meaning in Asciidoctor, but the inline reader refuses it in paragraphs (VR-14), where it is never
 * escaped: in a cell, the table lexer has read its `\|` already, so a stand-in carries it through.
 */
export function cellInline(text: string): Inline | null {
  // REQ-125: the self-check reads the whole table again after every keystroke in a cell; the
  // unchanged cells come from here. The result is a pure function of the text and never changed.
  const known = cellInlines.get(text);
  if (known !== undefined) return known;
  if (cellInlines.size >= MAX_KNOWN_CELLS) cellInlines.clear();
  const read = readCellInline(text);
  cellInlines.set(text, read);
  return read;
}

/** Enough for the cells of a few tables at their limit (BR-35). */
const MAX_KNOWN_CELLS = 4 * MAX_TABLE_CELLS;
const cellInlines = new Map<string, Inline | null>();

function readCellInline(text: string): Inline | null {
  if (text.includes(BAR)) return null;
  const read = readInline(text.replaceAll("|", BAR).split("\n"));
  if (read === null || !text.includes("|")) return read;
  const back = (s: string) => s.replaceAll(BAR, "|");
  const run = (r: Run): Run => {
    const marks = r.marks.link === undefined ? r.marks : { ...r.marks, link: back(r.marks.link) };
    return "atom" in r ? { atom: back(r.atom), marks } : { text: back(r.text), marks };
  };
  const unit = (u: Unit): Unit => ({ ...u, raw: back(u.raw), runs: u.runs.map(run) });
  return { units: read.units.map(unit), runs: read.runs.map(run) };
}
