// C-12, ADR-011: Asciidoctor's reading of PSV tables, and the table lexer's reading of the same
// source, in one shape, so that tests can compare them cell by cell.
import Asciidoctor from "@asciidoctor/core";
import {
  type CellStyle,
  lexTable,
  parseColspecs,
  rstrip,
  strip,
  type TableLine,
} from "../src/model/table-lexer.ts";

const asciidoctor = Asciidoctor();

export interface GridCell {
  text: string;
  colspan: number;
  rowspan: number;
  style: string | null;
}

export interface Grid {
  header: boolean;
  rows: GridCell[][];
}

export interface OracleTable {
  /** 0-based index of the opening delimiter line. */
  line: number;
  cols: string | null;
  headerOption: boolean;
  noheaderOption: boolean;
  grid: Grid;
}

/** Every PSV table Asciidoctor reads in `source` that is not inside a table cell. */
export function asciidoctorTables(source: string): { tables: OracleTable[]; messages: string[] } {
  const logger = asciidoctor.MemoryLogger.create();
  const previous = asciidoctor.LoggerManager.getLogger();
  asciidoctor.LoggerManager.setLogger(logger);
  try {
    const doc = asciidoctor.load(source, { safe: "safe", sourcemap: true });
    // deno-lint-ignore no-explicit-any -- Asciidoctor.js nodes are untyped Opal objects
    const tables = (doc.findBy({ context: "table" }) as any[]).filter((t) =>
      t.getDocument() === doc && (t.getAttribute("format") ?? "psv") === "psv"
    );
    return {
      // deno-lint-ignore no-explicit-any -- as above
      tables: tables.map((t: any) => {
        const rows = t.getRows();
        // deno-lint-ignore no-explicit-any -- as above
        const cell = (c: any): GridCell => ({
          text: c.$source(),
          colspan: c.getColumnSpan() ?? 1,
          rowspan: c.getRowSpan() ?? 1,
          style: typeof c.$style() === "string" ? c.$style() : null,
        });
        const head = rows.getHead();
        return {
          line: t.getLineNumber() - 1,
          cols: t.getAttribute("cols") ?? null,
          headerOption: t.isOption("header"),
          noheaderOption: t.isOption("noheader"),
          grid: {
            header: head.length > 0,
            // deno-lint-ignore no-explicit-any -- as above
            rows: [...head, ...rows.getBody(), ...rows.getFoot()].map((r: any[]) => r.map(cell)),
          },
        };
      }),
      messages: logger.getMessages().map((m) => m.getText()),
    };
  } finally {
    asciidoctor.LoggerManager.setLogger(previous);
  }
}

/** The lines of `source` with their offsets, each as Asciidoctor reads it (right-trimmed). */
export function sourceLines(source: string): TableLine[] {
  const lines: TableLine[] = [];
  let start = 0;
  for (const raw of source.split("\n")) {
    lines.push({ text: rstrip(raw), start });
    start += raw.length + 1;
  }
  return lines;
}

export interface LexerView {
  grid: Grid;
  problems: string[];
  /** Per cell of a plain style: its source span and its text. */
  spans: [string, string][];
}

/** Text from a source span as Asciidoctor reads it: comment lines out, lines right-trimmed, `\|` as `|`. */
export function spanText(span: string): string {
  const text = span.split("\n")
    .filter((l) => !(l.startsWith("//") && !l.startsWith("///")))
    .map(rstrip)
    .join("\n")
    .replaceAll("\\|", "|");
  return strip(text);
}

/** The lexer's reading of the table whose opening delimiter is line `open` of `source`. */
export function lexedAt(
  source: string,
  open: number,
  opts: { cols: string | null; headerOption: boolean; noheaderOption: boolean },
): LexerView {
  const lines = sourceLines(source);
  const delimiter = lines[open].text;
  let close = open + 1;
  while (close < lines.length && lines[close].text !== delimiter) close++;
  const lexed = lexTable(source, lines.slice(open + 1, close), {
    columns: opts.cols === null ? null : parseColspecs(opts.cols),
    headerOption: opts.headerOption,
    noheaderOption: opts.noheaderOption,
  });
  return {
    grid: {
      header: lexed.header,
      rows: lexed.rows.map((r) =>
        r.map((c) => ({
          text: c.text,
          colspan: c.spec.colspan ?? 1,
          rowspan: c.spec.rowspan ?? 1,
          style: c.style ?? null,
        }))
      ),
    },
    problems: lexed.problems,
    spans: lexed.rows.flat()
      .filter((c) => c.style !== "asciidoc" && c.style !== "literal" && !c.copy)
      .map((c) => [source.slice(c.start, c.end), c.text]),
  };
}

/** The styles a random table may use; `a` and `l` change how Asciidoctor trims a cell. */
export const STYLE_LETTERS: Record<CellStyle, string> = {
  none: "d",
  strong: "s",
  emphasis: "e",
  monospaced: "m",
  header: "h",
  literal: "l",
  asciidoc: "a",
};
