// UC-08, C-12, BR-35, VR-20 (#72): the reader finds simple tables, with header, cells, alignment
// and locked cells; every other table stays read-only as a whole. Asciidoctor agrees (ADR-002).
import { assert, assertEquals } from "@std/assert";
import { classify } from "../src/model/classifier.ts";
import type { Block } from "../src/model/document.ts";
import { disagreements } from "./oracle.ts";

type Table = Extract<Block, { kind: "table" }>;

const tables = (source: string) => classify(source).filter((b): b is Table => b.kind === "table");
const texts = (t: Table) => t.rows.map((r) => r.map((c) => c.text));
const kinds = (source: string) => classify(source).map((b) => b.kind);

const PRICES = 'Intro.\n\n.Prices\n[cols="2,1"]\n|===\n|Item |Price\n\n|Apple |1\n|Pear |2\n|===\n';

Deno.test("C-12: the reader reads the table of the edit-table feature with title, header and cells", () => {
  const [t] = tables(PRICES);
  assertEquals([t.range.startLine, t.range.endLine, t.delimiterLine], [2, 9, 4]);
  assertEquals([t.title, t.cols, t.header], ["Prices", "2,1", true]);
  assertEquals(texts(t), [["Item", "Price"], ["Apple", "1"], ["Pear", "2"]]);
  assert(t.rows.flat().every((c) => c.content !== null));
  // Each cell knows the source span of its text, which a writer replaces (BR-36).
  assertEquals(t.rows.flat().map((c) => PRICES.slice(c.start, c.end)), texts(t).flat());
  assertEquals(disagreements(PRICES), []);
});

Deno.test("C-12: the header row is explicit, implicit or absent as Asciidoctor reads it", () => {
  const cases: [string, boolean][] = [
    ["|===\n|a |b\n\n|c |d\n|===\n", true],
    ["|===\n|a |b\n|c |d\n|===\n", false],
    ["[%header]\n|===\n|a |b\n|c |d\n|===\n", true],
    ['[options="header"]\n|===\n|a |b\n|c |d\n|===\n', true],
    ["[%noheader]\n|===\n|a |b\n\n|c |d\n|===\n", false],
    ['[cols="2"]\n|===\n|a\n|b\n\n|c\n|d\n|===\n', false],
    ["|===\n\n|a |b\n\n|c |d\n|===\n", false],
  ];
  for (const [source, header] of cases) {
    assertEquals(tables(source).map((t) => t.header), [header], source);
    assertEquals(disagreements(source), [], source);
  }
});

Deno.test("BR-35: alignment and the styles d, s, e, m and h, in cells or in cols, are kept and shown", () => {
  const source = '[cols="<1,^2s,>.>1e,m,h"]\n|===\n|a |b |c |d |e\n|f ^.^d|g |h |i |j\n|===\n';
  const [t] = tables(source);
  const look = t.rows.map((r) => r.map((c) => [c.halign, c.valign, c.style]));
  assertEquals(look, [
    [
      ["left", null, null],
      ["center", null, "strong"],
      ["right", "bottom", "emphasis"],
      [null, null, "monospaced"],
      [null, null, "header"],
    ],
    [
      ["left", null, null],
      ["center", "middle", "none"],
      ["right", "bottom", "emphasis"],
      [null, null, "monospaced"],
      [null, null, "header"],
    ],
  ]);
  assertEquals(disagreements(source), []);
});

Deno.test("BR-35: a cell the inline reader refuses is locked, its neighbours are not", () => {
  const source = "|===\n|Plain |Build C++ code\n|===\n";
  const [t] = tables(source);
  assertEquals(t.rows[0].map((c) => c.content !== null), [true, false]);
  assertEquals(texts(t), [["Plain", "Build C++ code"]]);
  assertEquals(disagreements(source), []);
});

Deno.test("C-12: cell text is read as Asciidoctor reads it, escapes and line breaks included", () => {
  const source = '[cols="1"]\n|===\n|Pear \\| ripe\n|First line of *text*\nsecond line\n|\n|===\n';
  const [t] = tables(source);
  assertEquals(texts(t), [["Pear | ripe"], ["First line of *text*\nsecond line"], [""]]);
  assertEquals(
    t.rows.flat().map((c) => c.content?.runs.map((r) => "text" in r ? r.text : r.atom)),
    [
      ["Pear | ripe"],
      ["First line of ", "text", " second line"],
      [],
    ],
  );
  assertEquals(disagreements(source), []);
});

Deno.test("C-12, C-11: a table in a box is a table; the box's blocks around it stay", () => {
  const source = "====\nBefore.\n\n|===\n|a |b\n|===\n\nAfter.\n====\n";
  assertEquals(kinds(source), ["fence", "paragraph", "table", "paragraph", "fence"]);
  assertEquals(disagreements(source), []);
});

/** A table of `cols` columns and `rows` rows, one row per line. */
function grid(cols: number, rows: number, attributes = `[cols="${cols}"]\n`): string {
  const row = (r: number) => Array.from({ length: cols }, (_, c) => `|r${r}c${c}`).join(" ");
  return `${attributes}|===\n${Array.from({ length: rows }, (_, r) => row(r)).join("\n")}\n|===\n`;
}

Deno.test("edit-table.feature: Tables outside the simple subset stay read-only", () => {
  const cell = "x".repeat(64 * 1024 + 1);
  const readOnly: Record<string, string> = {
    "in CSV format": "[format=csv]\n|===\na,b\n|===\n",
    "in CSV format, comma delimiter": ",===\na,b\n,===\n",
    "in DSV format": ":===\na:b\n:===\n",
    "with a cell spanning two columns": "|===\n2+|wide\n|a |b\n|===\n",
    "with a cell spanning two rows": "|===\n.2+|tall |a\n|b\n|===\n",
    "with a duplicated cell": "|===\n2*|same\n|===\n",
    // Asciidoctor reads both without a word.
    "with a row span in the last row": '[cols="2"]\n|===\n|a |b\n.2+|c |d\n|===\n',
    "with a header cell in AsciiDoc style": "|===\na|x |b\n\n|c |d\n|===\n",
    "with a cell in AsciiDoc style": "|===\na|* item |b\n|===\n",
    "with a cell in literal style": "|===\nl|text |b\n|===\n",
    "with a column in AsciiDoc style": '[cols="1,a"]\n|===\n|x |y\n|===\n',
    "with a comment line": "|===\n|a |b\n// note\n|c |d\n|===\n",
    "with a directive line": "|===\n|a |b\nifdef::x[]\n|c |d\nendif::[]\n|===\n",
    "with an include line": "|===\n|a |b\ninclude::x.adoc[]\n|===\n",
    "with the footer option": "[%footer]\n|===\n|a |b\n|c |d\n|===\n",
    "with the footer option in options": '[options="header,footer"]\n|===\n|a |b\n|c |d\n|===\n',
    "with another option": "[%rotate]\n|===\n|a |b\n|===\n",
    "with a separator": "[separator=!]\n|===\n!a !b\n|===\n",
    "with a row count": "[rowcount=2]\n|===\n|a |b\n|===\n",
    "with an attribute reference": '[cols="{n}"]\n|===\n|a |b\n|===\n',
    "with a cols entry VR-20 refuses": '[cols="1,x"]\n|===\n|a |b\n|===\n',
    "with no columns": '[cols="0"]\n|===\n|a |b\n|===\n',
    "with 201 cells": grid(1, 201),
    "with 65 columns": grid(65, 1),
    "with rows of different lengths": "|===\n|a |b\n|c\n|===\n",
    "with a row that starts inside a line": '[cols="2"]\n|===\n|a |b |c\n|d\n|===\n',
    "with text before the first cell": "|===\ntext |a\n|===\n",
    "with a cell of two paragraphs": "|===\n|one\n\ntwo |b\n|===\n",
    "with a cell over 64 KiB": `|===\n|${cell}\n|===\n`,
    "with a nested-table delimiter": "!===\n!a !b\n!===\n",
    "attached to a list item": "* item\n+\n|===\n|a |b\n|===\n",
    "with a second attribute line": '[cols="2"]\n[%header]\n|===\n|a |b\n|===\n',
    "with a style": "[horizontal]\n|===\n|a |b\n|===\n",
    "with an unquoted value before a name": '[cols=2 options="header"]\n|===\n|a |b\n|===\n',
    "with a quoted positional value": '[%header cols="1,2"]\n|===\n|a |b\n|===\n',
    "without a closing delimiter": "|===\n|a |b\n",
  };
  for (const [feature, source] of Object.entries(readOnly)) {
    assertEquals(tables(source), [], feature);
    assert(kinds(source).includes("unsupported"), feature);
  }
});

Deno.test("BR-35: a table at the limits is still simple; a 1 MiB source is not", () => {
  assertEquals(tables(grid(64, 1)).length, 1);
  assertEquals(tables(grid(1, 200)).length, 1);
  assertEquals(tables(grid(10, 20)).length, 1);
  assertEquals(tables(grid(10, 21)).length, 0);
  const big = "y".repeat(40 * 1024);
  const huge = `[cols="1"]\n|===\n${
    Array.from({ length: 26 }, () => `|${big}`).join("\n")
  }\n|===\n`;
  assertEquals(tables(huge), []);
});

Deno.test("VR-20: table attributes the editor keeps", () => {
  const cases: [string, number][] = [
    ['[cols="2,1"]', 2],
    ["[cols=2]", 2],
    ['[cols="3*"]', 3],
    ['[cols="1;2"]', 2],
    ['[cols="<.^1,^2%,>~,3*m,h"]', 7],
    ['[cols="1, 2"]', 2],
    ["[%header%autowidth]", 2],
    ["[%noheader]", 2],
    ['[options="header,autowidth"]', 2],
    ["[opts=header]", 2],
    ['[cols="1,1",options="header"]', 2],
    ['[width="50%",frame=none,grid=rows,stripes=even]', 2],
    ["[#prices.wide%header]", 2],
    ["[[prices]]", 2],
    ["[caption='Table A: ',role=x]", 2],
    // Asciidoctor needs no comma after a quoted value (corpus glossaries).
    ['[cols="e,2e" options="header"]', 2],
    ["[cols='1,2'options=header]", 2],
  ];
  for (const [attributes, columns] of cases) {
    const row = Array.from({ length: columns }, (_, c) => `|c${c}`).join(" ");
    const source = `${attributes}\n|===\n${row}\n|===\n`;
    assertEquals(tables(source).map((t) => t.rows[0].length), [columns], attributes);
    assertEquals(disagreements(source), [], attributes);
  }
});
