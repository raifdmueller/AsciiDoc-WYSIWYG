/**
 * Table writer (BR-36, BR-37, ADR-011): writes the changed cells of a table into its source. A
 * changed cell rewrites only its text between its separator and the next separator or line end;
 * everything else keeps its bytes. Cell text is written like a paragraph (BR-19, BR-20), word by
 * word on the lines where the words stand (BR-02).
 */
import type { TableCell, TableItem } from "./document.ts";
import { type Inline, type Run, type Unit } from "./inline.ts";
import { withoutGuard } from "./escapes.ts";
import { endsWithSpecifier } from "./table-lexer.ts";
import { BAR } from "./table-reader.ts";
import { rewriteParagraph } from "./unit-writers.ts";
import type { Line } from "./written-lines.ts";

/** The part of a table block the writer needs: its range and its cells. */
export interface TableSource {
  readonly range: { readonly start: number; readonly end: number };
  readonly rows: readonly (readonly TableCell[])[];
}

/**
 * BR-36: the source of table `b` (its range in `source`) with the cells of `item`; null if a cell
 * cannot be written, or if the item changes rows, columns or a locked cell, which #73 brings.
 */
export function writeTable(source: string, b: TableSource, item: TableItem): string | null {
  if (item.rows.length !== b.rows.length) return null;
  const edits: { cell: TableCell; text: string; next: TableCell | undefined }[] = [];
  const cells = b.rows.flat();
  for (const [r, row] of item.rows.entries()) {
    const base = b.rows[r];
    if (row.row !== r || row.cells.length !== base.length) return null;
    for (const [c, cell] of row.cells.entries()) {
      const old = base[c];
      if (cell.col !== c) return null;
      if (cell.runs === null || old.content === null) {
        if (cell.runs !== null || old.content !== null) return null;
        continue;
      }
      if (cell.runs === old.content.runs) continue;
      const text = cellSource(source.slice(old.start, old.end), old.content, cell.runs);
      if (text === null) return null;
      edits.push({ cell: old, text, next: cells[r * base.length + c + 1] });
    }
  }
  const { start, end } = b.range;
  if (edits.length === 0) return source.slice(start, end);
  let out = "";
  let at = start;
  for (const { cell, text, next } of edits) {
    out += source.slice(at, cell.start) + text;
    // BR-37: Asciidoctor would read a last word such as `b` or `a` right before the next
    // separator as that cell's specifier.
    if (next !== undefined && next.specStart === cell.end && endsWithSpecifier(lastLine(text))) {
      out += " ";
    }
    at = cell.end;
  }
  return out + source.slice(at, end);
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
