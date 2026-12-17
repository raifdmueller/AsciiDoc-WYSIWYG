// C-12, ADR-011 (#72): the table lexer reads every PSV table as Asciidoctor.js does: rows, header,
// spans and cell text, on the feature examples, every corpus table and 3,000 random tables.
import { assert, assertEquals } from "@std/assert";
import { lexTable, parseColspecs, strip } from "../src/model/table-lexer.ts";
import { corpusFiles, corpusRoots } from "./corpus.ts";
import { asciidoctorTables, lexedAt, sourceLines, spanText } from "./table-oracle.ts";
import { random, randomTable } from "./random-tables.ts";

/** The lexer and Asciidoctor read every table of `source` alike; the number of tables compared. */
function agree(source: string, name = source): number {
  const { tables, messages } = asciidoctorTables(source);
  for (const t of tables) {
    const lexed = lexedAt(source, t.line, t);
    assertEquals(lexed.grid, t.grid, `${name}, table at line ${t.line + 1}`);
    // The span holds the text and nothing else, so that a writer can replace it.
    for (const [span, text] of lexed.spans) {
      assertEquals(spanText(span), text, name);
      assertEquals(span, strip(span), name);
    }
    if (messages.length === 0) assertEquals(lexed.problems, [], name);
  }
  return tables.length;
}

const PRICES = 'Intro.\n\n.Prices\n[cols="2,1"]\n|===\n|Item |Price\n\n|Apple |1\n|Pear |2\n|===\n';

Deno.test("C-12: the lexer reads the tables of the edit-table feature as Asciidoctor does", () => {
  for (
    const source of [
      PRICES,
      '[cols="2"]\n|===\n|A\n|B\n\n|1\n|2\n|===\n',
      "|===\n|Apple|1\n|===\n",
      '[cols="1"]\n|===\n|First line of text\nsecond line of text\n|===\n',
      "|===\n|Plain |See <<intro,the ((intro))>>\n|===\n",
      "|===\n|Pear \\| ripe |2\n|===\n",
    ]
  ) assertEquals(agree(source), 1, source);
});

Deno.test("C-12: every cell knows its separator, specifier and text span in the source", () => {
  const source = "|===\n|Apple |1\n2+^|Pear \\| ripe\n|===\n";
  const lines = sourceLines(source);
  const { rows, header } = lexTable(source, lines.slice(1, 3), {
    columns: null,
    headerOption: false,
    noheaderOption: false,
  });
  assertEquals(header, false);
  const spans = rows.flat().map((c) => [
    source.slice(c.specStart, c.separator),
    source[c.separator],
    source.slice(c.start, c.end),
    c.text,
  ]);
  assertEquals(spans, [
    ["", "|", "Apple", "Apple"],
    ["", "|", "1", "1"],
    ["2+^", "|", "Pear \\| ripe", "Pear | ripe"],
  ]);
});

Deno.test("C-12: a word that reads as a specifier is the next cell's specifier", () => {
  const source = "|===\n|plain b|x |y\n|===\n";
  const { rows } = lexTable(source, sourceLines(source).slice(1, 2), {
    columns: null,
    headerOption: false,
    noheaderOption: false,
  });
  assertEquals(rows.flat().map((c) => [c.text, source.slice(c.specStart, c.separator)]), [
    ["plain", ""],
    ["x", "b"],
    ["y", ""],
  ]);
});

Deno.test("VR-20: cols gives a column count or a list of column specs", () => {
  assertEquals(parseColspecs("3").length, 3);
  assertEquals(parseColspecs("1, 2").length, 2);
  assertEquals(parseColspecs("2*,^3a").map((s) => [s.halign ?? null, s.style ?? null]), [
    [null, null],
    [null, null],
    ["center", "asciidoc"],
  ]);
  assertEquals(parseColspecs("1;2;3").length, 3);
  assertEquals(parseColspecs("0"), []);
});

Deno.test("C-12: the lexer reads every corpus table as Asciidoctor does", async () => {
  const { roots } = await corpusRoots();
  let tables = 0;
  for await (const file of corpusFiles(roots)) {
    if (!file.source.includes("|===")) continue;
    tables += agree(file.source, file.name);
  }
  assert(tables >= 150, `only ${tables} corpus tables`);
});

Deno.test("C-12, ADR-011: 3,000 random tables read as Asciidoctor reads them", () => {
  const n = random(12);
  for (let i = 0; i < 3000; i++) {
    const source = randomTable(n);
    assertEquals(agree(source, `random table ${i}:\n${source}`), 1);
  }
});
