// UC-08, BR-36, BR-37, REQ-099 (#72): the writer of table cells. A changed cell rewrites only its
// text; every write reads back as shown (SUC-07) and Asciidoctor reads the grid the editor shows.
import { assert, assertEquals } from "@std/assert";
import { classifier } from "../src/model/classifier.ts";
import type { SequenceItem, TableItem, TableRowItem } from "../src/model/document.ts";
import type { Run } from "../src/model/inline.ts";
import { changedRegions, readsBackWhole } from "../src/model/self-check.ts";
import { SourceWriter } from "../src/model/serializer.ts";
import { disagreements } from "./oracle.ts";
import { textRuns } from "./runs.ts";
import { asciidoctorTables } from "./table-oracle.ts";
import { endsWithSpecifier } from "../src/model/table-lexer.ts";
import { newTable } from "../src/model/table-writer.ts";

function base(source: string): SequenceItem[] {
  return new SourceWriter(source, classifier.read(source)).sequenceFor(new Map());
}

/** The written source, checked to read back as shown and to agree with Asciidoctor; null if refused. */
function write(source: string, sequence: SequenceItem[]): string | null {
  const blocks = classifier.read(source);
  const writer = new SourceWriter(source, blocks);
  const plan = writer.plan(sequence);
  const written = plan && writer.writePlan(plan);
  if (plan === null || written === null) return null;
  assert(readsBackWhole(classifier, source, blocks, writer, plan), written);
  assertEquals(disagreements(written), [], written);
  return written;
}

/** The base sequence with the cell at `row`, `col` of the first table holding `runs`. */
function withCell(source: string, row: number, col: number, runs: Run[]): SequenceItem[] {
  const s = base(source);
  const at = s.findIndex((it) => "table" in it);
  const table = s[at] as TableItem;
  s[at] = {
    ...table,
    rows: table.rows.map((r, i) =>
      i !== row ? r : { ...r, cells: r.cells.map((c, j) => j !== col ? c : { ...c, runs }) }
    ),
  };
  return s;
}

/** The cell texts Asciidoctor reads in the first table of `source`. */
const grid = (source: string) =>
  asciidoctorTables(source).tables[0].grid.rows.map((r) => r.map((c) => c.text));

/** The lines of `after` that differ from `before`, which has as many lines. */
function changedLines(before: string, after: string): string[] {
  const a = before.split("\n");
  const b = after.split("\n");
  assertEquals(a.length, b.length);
  return b.filter((l, i) => l !== a[i]);
}

const PRICES = 'Intro.\n\n.Prices\n[cols="2,1"]\n|===\n|Item |Price\n\n|Apple |1\n|Pear |2\n|===\n';

Deno.test("edit-table.feature: Editing a cell changes only its line (writer)", () => {
  const written = write(PRICES, withCell(PRICES, 1, 0, textRuns("Apples")))!;
  assertEquals(changedLines(PRICES, written), ["|Apples |1"]);
});

Deno.test("edit-table.feature: A typed bar stays text (writer)", () => {
  const written = write(PRICES, withCell(PRICES, 2, 0, textRuns("Pear | ripe")))!;
  assertEquals(changedLines(PRICES, written), ["|Pear \\| ripe |2"]);
  assertEquals(grid(written), [["Item", "Price"], ["Apple", "1"], ["Pear | ripe", "2"]]);
});

Deno.test("edit-table.feature: Cell text can be bold (writer)", () => {
  const runs: Run[] = [{ text: "Pear", marks: { strong: true } }];
  const written = write(PRICES, withCell(PRICES, 2, 0, runs))!;
  assertEquals(changedLines(PRICES, written), ["|*Pear* |2"]);
});

Deno.test("edit-table.feature: A word that looks like a cell specifier gets a space before the bar (writer)", () => {
  const source = "|===\n|Apple|1\n|===\n";
  for (
    const [text, line] of [
      ["Apple b", "|Apple b |1"],
      ["Apple a", "|Apple a |1"],
      ["Apple s", "|Apple s |1"],
      ["Apple bb", "|Apple bb|1"],
      ["Apple", "|Apple|1"],
    ]
  ) {
    const written = write(source, withCell(source, 0, 0, textRuns(text)))!;
    assertEquals(written.split("\n")[1], line, text);
    assertEquals(grid(written), [[text, "1"]], text);
  }
});

Deno.test("BR-37: a cell with a blank before the next bar needs no further space", () => {
  const written = write(PRICES, withCell(PRICES, 1, 0, textRuns("Apple b")))!;
  assertEquals(changedLines(PRICES, written), ["|Apple b |1"]);
});

Deno.test("BR-37: a cell's first line follows its bar and needs no line guard", () => {
  const written = write(PRICES, withCell(PRICES, 1, 0, textRuns("// not a comment")))!;
  assertEquals(changedLines(PRICES, written), ["|// not a comment |1"]);
});

// BR-37's other case, text ending in `\`, cannot arise: the inline reader refuses a bare `\`, and
// the canonical writer puts a typed one in a passthrough.

Deno.test("edit-table.feature: A cell over several lines keeps its line breaks (writer)", () => {
  const source = '[cols="1"]\n|===\n|First line of text\nsecond line of text\n|===\n';
  const runs = textRuns("First line of text second line here of text");
  const written = write(source, withCell(source, 0, 0, runs))!;
  assertEquals(changedLines(source, written), ["second line here of text"]);
});

Deno.test("BR-36: a cell over several CRLF lines keeps its line ends, and the table its last one", () => {
  const source =
    '[cols="1"]\r\n|===\r\n|First line of text\r\nsecond line of text\r\n|===\r\nAfter.\r\n';
  const runs = textRuns("First line of text second line here of text");
  assertEquals(
    write(source, withCell(source, 0, 0, runs)),
    source.replace("second line", "second line here"),
  );
});

Deno.test("BR-37: what Asciidoctor reads as a specifier at the end of a cell", () => {
  for (const text of ["a b", "a 2+", "a ^", "a .<", "a 3*", "a 2+^.>e", "a\tz"]) {
    assert(endsWithSpecifier(text), text);
  }
  for (const text of ["ab", "a bb", "a 2", "a B", "a b ", "b", "a +", "a *"]) {
    assert(!endsWithSpecifier(text), text);
  }
});

Deno.test("BR-36: an emptied cell keeps its separator and spacing; an empty cell takes text", () => {
  assertEquals(
    changedLines(PRICES, write(PRICES, withCell(PRICES, 1, 0, []))!),
    ["| |1"],
  );
  const empty = "|===\n| |b\n|===\n";
  assertEquals(write(empty, withCell(empty, 0, 0, textRuns("a"))), "|===\n|a |b\n|===\n");
  const tight = "|===\n||b\n|===\n";
  // Asciidoctor takes any letter there as a specifier, a style or not.
  assertEquals(write(tight, withCell(tight, 0, 0, textRuns("x y"))), "|===\n|x y |b\n|===\n");
  assertEquals(write(tight, withCell(tight, 0, 0, textRuns("x yz"))), "|===\n|x yz|b\n|===\n");
});

Deno.test("BR-36: separators, specifiers, whitespace and line ends keep their bytes", () => {
  const source = '[cols="2"]\r\n|===\r\n^.^s|  Apple   |\t1  \r\n|Pear |2\r\n|===\r\n';
  const written = write(source, withCell(source, 0, 0, textRuns("Apples")))!;
  assertEquals(written, source.replace("Apple", "Apples"));
});

Deno.test("BR-36: a locked cell keeps its bytes while its neighbours change", () => {
  const source = "|===\n|Plain |Build C++ code\n|===\n";
  const s = withCell(source, 0, 0, textRuns("Changed"));
  const table = s.find((it) => "table" in it) as TableItem;
  assertEquals(table.rows[0].cells[1].runs, null);
  assertEquals(write(source, s), "|===\n|Changed |Build C++ code\n|===\n");
  // A locked cell cannot be given text.
  assertEquals(write(source, withCell(source, 0, 1, textRuns("x"))), null);
});

Deno.test("BR-37: typed markup characters and line-start syntax stay text", () => {
  const source = '[cols="1"]\n|===\n|one\ntwo\n|===\n';
  for (
    const text of [
      "*not bold* _x_ `y` #z# {a} [b] <<c>> a+b",
      "a // b",
      "one ifdef::x[] two",
      "one // note",
      "one include::x[]",
      "one |===",
      "one == Title",
      "one * item",
    ]
  ) {
    // `write` checks that the table reads back with the cell as typed.
    const written = write(source, withCell(source, 0, 0, textRuns(text)));
    assert(written !== null, text);
  }
});

Deno.test("BR-36: rows keep their order, cells their columns, and locked cells their text", () => {
  const s = base(PRICES);
  const at = s.findIndex((it) => "table" in it);
  const table = s[at] as TableItem;
  const moved = [...s];
  moved[at] = { ...table, rows: [table.rows[0], table.rows[2], table.rows[1]] };
  assertEquals(write(PRICES, moved), null);
  const swapped = [...s];
  const [a, b] = table.rows[1].cells;
  swapped[at] = {
    ...table,
    rows: [table.rows[0], { ...table.rows[1], cells: [b, a] }, table.rows[2]],
  };
  assertEquals(write(PRICES, swapped), null);
  // Columns swapped in every row.
  const columns = [...s];
  columns[at] = {
    ...table,
    rows: table.rows.map((r) => ({ ...r, cells: [r.cells[1], r.cells[0]] })),
  };
  assertEquals(write(PRICES, columns), null);
  // Every row has the same columns.
  const ragged = [...s];
  ragged[at] = {
    ...table,
    rows: [table.rows[0], { ...table.rows[1], cells: [a] }, table.rows[2]],
  };
  assertEquals(write(PRICES, ragged), null);
  // A readable cell cannot be kept as if it were locked.
  const unread = [...s];
  unread[at] = {
    ...table,
    rows: [table.rows[0], { ...table.rows[1], cells: [{ col: 0, runs: null }, b] }, table.rows[2]],
  };
  assertEquals(write(PRICES, unread), null);
});

/** The base sequence with the rows of the first table changed by `change`. */
function withRows(
  source: string,
  change: (rows: TableRowItem[]) => TableRowItem[],
): SequenceItem[] {
  const s = base(source);
  const at = s.findIndex((it) => "table" in it);
  const table = s[at] as TableItem;
  s[at] = { ...table, rows: change([...table.rows]) };
  return s;
}

/** A new row with the columns of `like` and the texts `texts`. */
const newRow = (like: TableRowItem, texts: string[]): TableRowItem => ({
  row: null,
  cells: like.cells.map((c, i) => ({ col: c.col, runs: textRuns(texts[i] ?? "") })),
});

/** Every row with a new cell of text `text` at column position `at`. */
const withColumn = (rows: TableRowItem[], at: number, text = ""): TableRowItem[] =>
  rows.map((r) => ({
    ...r,
    cells: [...r.cells.slice(0, at), { col: null, runs: textRuns(text) }, ...r.cells.slice(at)],
  }));

/** Every row without the cell at column position `at`. */
const withoutColumn = (rows: TableRowItem[], at: number): TableRowItem[] =>
  rows.map((r) => ({ ...r, cells: r.cells.filter((_, i) => i !== at) }));

Deno.test("edit-table.feature: Inserting a row keeps the table's layout (writer)", () => {
  const written = write(
    PRICES,
    withRows(PRICES, (rows) => {
      rows.splice(2, 0, newRow(rows[1], []));
      return rows;
    }),
  )!;
  assertEquals(written, PRICES.replace("|Apple |1\n", "|Apple |1\n| |\n"));
  assertEquals(grid(written), [["Item", "Price"], ["Apple", "1"], ["", ""], ["Pear", "2"]]);
});

Deno.test("edit-table.feature: Tab moves to the next cell and adds a row at the end (writer)", () => {
  const written = write(
    PRICES,
    withRows(PRICES, (rows) => [...rows, newRow(rows[1], ["Plum", "3"])]),
  );
  assertEquals(written, PRICES.replace("|Pear |2\n", "|Pear |2\n|Plum |3\n"));
});

Deno.test("edit-table.feature: A row in one-cell-per-line layout gets one line per cell (writer)", () => {
  const source = '[cols="2"]\n|===\n|A\n|B\n\n|1\n|2\n|===\n';
  const written = write(source, withRows(source, (rows) => [...rows, newRow(rows[1], ["3"])]));
  assertEquals(written, '[cols="2"]\n|===\n|A\n|B\n\n|1\n|2\n\n|3\n|\n|===\n');
  // Before a row, the new one keeps the blank line between them.
  const above = write(
    source,
    withRows(source, (rows) => {
      rows.splice(1, 0, newRow(rows[1], ["0"]));
      return rows;
    }),
  );
  assertEquals(above, '[cols="2"]\n|===\n|A\n|B\n\n|0\n|\n\n|1\n|2\n|===\n');
});

Deno.test("edit-table.feature: Inserting a column updates every row and the cols attribute (writer)", () => {
  const written = write(PRICES, withRows(PRICES, (rows) => withColumn(rows, 1)));
  assertEquals(
    written,
    'Intro.\n\n.Prices\n[cols="2,2,1"]\n|===\n|Item | |Price\n\n|Apple | |1\n|Pear | |2\n|===\n',
  );
});

Deno.test("edit-table.feature: Deleting a column updates every row and the cols attribute (writer)", () => {
  const written = write(PRICES, withRows(PRICES, (rows) => withoutColumn(rows, 1)));
  assertEquals(written, 'Intro.\n\n.Prices\n[cols="1"]\n|===\n|Item\n\n|Apple\n|Pear\n|===\n');
  const first = write(PRICES, withRows(PRICES, (rows) => withoutColumn(rows, 0)));
  assertEquals(first, 'Intro.\n\n.Prices\n[cols="1"]\n|===\n|Price\n\n|1\n|2\n|===\n');
});

Deno.test("BR-36: a new or deleted cell follows its neighbours' lines in a row of mixed layout", () => {
  // As in ADR-001: a long first cell on its own line, the short cells together on the next.
  const source = '[cols="3,1,1"]\n|===\n|Criterion |A |B\n\n|Consistency\n|0 |+1\n|===\n';
  const at = (n: number) => write(source, withRows(source, (rows) => withColumn(rows, n)));
  assertEquals(
    at(0),
    '[cols="3,3,1,1"]\n|===\n| |Criterion |A |B\n\n|\n|Consistency\n|0 |+1\n|===\n',
  );
  assertEquals(
    at(1),
    '[cols="3,3,1,1"]\n|===\n|Criterion | |A |B\n\n|Consistency\n|\n|0 |+1\n|===\n',
  );
  assertEquals(
    at(3),
    '[cols="3,1,1,1"]\n|===\n|Criterion |A |B |\n\n|Consistency\n|0 |+1 |\n|===\n',
  );
  const drop = (n: number) => write(source, withRows(source, (rows) => withoutColumn(rows, n)));
  assertEquals(drop(0), '[cols="1,1"]\n|===\n|A |B\n\n|0 |+1\n|===\n');
  assertEquals(drop(1), '[cols="3,1"]\n|===\n|Criterion |B\n\n|Consistency\n|+1\n|===\n');
  assertEquals(drop(2), '[cols="3,1"]\n|===\n|Criterion |A\n\n|Consistency\n|0\n|===\n');
  // A cell that shares its line with the cell before it, but not with the one after it.
  const split = '[cols="3"]\n|===\n|a |b\n|c\n\n|d |e\n|f\n|===\n';
  assertEquals(
    write(split, withRows(split, (rows) => withoutColumn(rows, 1))),
    '[cols="2"]\n|===\n|a\n|c\n\n|d\n|f\n|===\n',
  );
  assertEquals(
    write(split, withRows(split, (rows) => withColumn(rows, 2))),
    '[cols="4"]\n|===\n|a |b |\n|c\n\n|d |e |\n|f\n|===\n',
  );
  // One cell per line: a new last cell gets its own line; in a single column it joins the line.
  const lines = '[cols="2"]\n|===\n|A\n|B\n\n|1\n|2\n|===\n';
  assertEquals(
    write(lines, withRows(lines, (rows) => withColumn(rows, 2))),
    '[cols="3"]\n|===\n|A\n|B\n|\n\n|1\n|2\n|\n|===\n',
  );
  const single = '[cols="1"]\n|===\n|A\n\n|1\n|===\n';
  assertEquals(
    write(single, withRows(single, (rows) => withColumn(rows, 1))),
    '[cols="2"]\n|===\n|A |\n\n|1 |\n|===\n',
  );
  assertEquals(
    write(single, withRows(single, (rows) => withColumn(rows, 0))),
    '[cols="2"]\n|===\n| |A\n\n| |1\n|===\n',
  );
});

Deno.test("#86, BR-36: deleting a column in one-cell-per-line layout adds no implicit header", () => {
  const source = "Before.\n\n[cols=2*]\n|===\n|a\n|b\n\n|c\n|d\n|===\n\nAfter.\n";
  for (const [col, cells] of [[1, ["a", "c"]], [0, ["b", "d"]]] as const) {
    const written = write(source, withRows(source, (rows) => withoutColumn(rows, col)))!;
    assertEquals(
      written,
      `Before.\n\n[cols=1]\n|===\n|${cells[0]}\n|${cells[1]}\n|===\n\nAfter.\n`,
    );
    assertEquals(asciidoctorTables(written).tables[0].grid.header, false);
    assertEquals(grid(written), [[cells[0]], [cells[1]]]);
  }
  // Rows that stay on more than one line keep their blank lines.
  const three = "[cols=3*]\n|===\n|a\n|b\n|c\n\n|d\n|e\n|f\n|===\n";
  assertEquals(
    write(three, withRows(three, (rows) => withoutColumn(rows, 2))),
    "[cols=2*]\n|===\n|a\n|b\n\n|d\n|e\n|===\n",
  );
});

Deno.test("edit-table.feature: Deleting the first body row keeps the implicit header (writer)", () => {
  const written = write(PRICES, withRows(PRICES, (rows) => rows.filter((_, i) => i !== 1)))!;
  assertEquals(written, PRICES.replace("|Apple |1\n", ""));
  assertEquals(grid(written), [["Item", "Price"], ["Pear", "2"]]);
  assertEquals(asciidoctorTables(written).tables[0].grid.header, true);
});

Deno.test("BR-36: a deleted row takes its lines and one blank line", () => {
  const source = '[cols="2"]\n|===\n|A\n|B\n\n|1\n|2\n\n|3\n|4\n\n|5\n|6\n|===\n';
  const without = (keep: (i: number) => boolean) =>
    write(source, withRows(source, (rows) => rows.filter((_, i) => keep(i))));
  assertEquals(without((i) => i !== 2), '[cols="2"]\n|===\n|A\n|B\n\n|1\n|2\n\n|5\n|6\n|===\n');
  assertEquals(without((i) => i !== 3), '[cols="2"]\n|===\n|A\n|B\n\n|1\n|2\n\n|3\n|4\n|===\n');
  // The first row has no blank line before it and takes the one after it; two rows share none.
  assertEquals(without((i) => i !== 0), '[cols="2"]\n|===\n|1\n|2\n\n|3\n|4\n\n|5\n|6\n|===\n');
  assertEquals(without((i) => i !== 1), '[cols="2"]\n|===\n|A\n|B\n\n|3\n|4\n\n|5\n|6\n|===\n');
  assertEquals(without((i) => i === 0 || i === 3), '[cols="2"]\n|===\n|A\n|B\n\n|5\n|6\n|===\n');
});

Deno.test("BR-36, D-R2-12: cols counts, multipliers and lists follow the columns", () => {
  const table = (cols: string) => `[cols=${cols}]\n|===\n|a |b |c\n|===\n`;
  const attribute = (written: string | null) => written?.split("\n")[0];
  const add = (cols: string, at: number) =>
    attribute(write(table(cols), withRows(table(cols), (rows) => withColumn(rows, at))));
  const drop = (cols: string, at: number) =>
    attribute(write(table(cols), withRows(table(cols), (rows) => withoutColumn(rows, at))));
  assertEquals(add('"3"', 3), '[cols="4"]');
  assertEquals(drop("3", 1), "[cols=2]");
  assertEquals(add('"3*e"', 1), '[cols="4*e"]');
  assertEquals(drop('"3*e"', 2), '[cols="2*e"]');
  assertEquals(add('"<1,^2,>3"', 0), '[cols="<1,<1,^2,>3"]');
  assertEquals(add('"<1,^2,>3"', 2), '[cols="<1,^2,^2,>3"]');
  assertEquals(drop('"<1;^2;>3"', 0), '[cols="^2;>3"]');
  assertEquals(add('"2*<1,>3"', 3), '[cols="2*<1,>3,>3"]');
  const two = '[cols="^.>2e,1"]\n|===\n|a |b\n|===\n';
  assertEquals(
    attribute(write(two, withRows(two, (rows) => withoutColumn(rows, 1)))),
    '[cols="^.>1e"]',
  );
});

Deno.test("BR-36, BR-37: new cells are written like typed text", () => {
  const written = write(
    PRICES,
    withRows(PRICES, (rows) => [...rows, newRow(rows[1], ["a|b", "*x*"])]),
  )!;
  assert(written.includes("|a\\|b |"), written);
  // write() checks that both cells read back as typed.
  assertEquals(grid(written)[3][0], "a|b");
  const left = write(PRICES, withRows(PRICES, (rows) => withColumn(rows, 0, "n")))!;
  assertEquals(left.split("\n").slice(5, 9), [
    "|n |Item |Price",
    "",
    "|n |Apple |1",
    "|n |Pear |2",
  ]);
});

Deno.test("D-R2-11: the header row stays the first row; without one, rows go anywhere", () => {
  assertEquals(write(PRICES, withRows(PRICES, (rows) => [newRow(rows[1], ["x"]), ...rows])), null);
  assertEquals(write(PRICES, withRows(PRICES, (rows) => rows.slice(1))), null);
  const plain = "|===\n|a |b\n|c |d\n|===\n";
  assertEquals(
    write(plain, withRows(plain, (rows) => [newRow(rows[0], ["x", "y"]), ...rows])),
    "|===\n|x |y\n|a |b\n|c |d\n|===\n",
  );
  assertEquals(write(plain, withRows(plain, (rows) => rows.slice(1))), "|===\n|c |d\n|===\n");
});

Deno.test("BR-36: a column replaced in one save, and cell edits beside new columns", () => {
  const replaced = write(
    PRICES,
    withRows(PRICES, (rows) => withColumn(withoutColumn(rows, 1), 1, "x")),
  );
  assertEquals(
    replaced,
    'Intro.\n\n.Prices\n[cols="2,2"]\n|===\n|Item |x\n\n|Apple |x\n|Pear |x\n|===\n',
  );
  const edited = withRows(PRICES, (rows) => {
    const wide = withColumn(rows, 1);
    return wide.map((r, i) =>
      i !== 1 ? r : { ...r, cells: [{ col: 0, runs: textRuns("Apples") }, ...r.cells.slice(1)] }
    );
  });
  assertEquals(write(PRICES, edited)!.split("\n")[7], "|Apples | |1");
});

Deno.test("REQ-082: a changed cell marks the region before its table as changed", () => {
  const blocks = classifier.read(PRICES);
  const writer = new SourceWriter(PRICES, blocks);
  const sequence = writer.sequenceFor(new Map());
  const before = writer.plan(sequence)!;
  const at = sequence.findIndex((it) => "table" in it);
  const table = sequence[at] as TableItem;
  const edited = [...sequence];
  edited[at] = {
    ...table,
    rows: table.rows.map((r, i) =>
      i !== 1 ? r : { ...r, cells: [{ col: 0, runs: textRuns("Apples") }, r.cells[1]] }
    ),
  };
  const after = writer.plan(edited)!;
  const k = after.anchors.indexOf(blocks.findIndex((b) => b.kind === "table"));
  assertEquals(changedRegions(before, after), [k]);
  assertEquals(changedRegions(before, writer.plan(writer.sequenceFor(new Map()))!), []);
});

/** A new table item of `rows` rows of `texts`, row by row. */
const freshTable = (texts: string[][]): SequenceItem => ({
  table: null,
  rows: texts.map((r) => ({ row: null, cells: r.map((t) => ({ col: null, runs: textRuns(t) })) })),
});

Deno.test("edit-table.feature: Insert a new table (writer)", () => {
  const source = "Intro.\n\nAfter.\n";
  const s = base(source);
  s.splice(1, 0, freshTable([["Name", "", ""], ["", "", ""], ["", "", ""]]));
  assertEquals(
    write(source, s),
    "Intro.\n\n[%header]\n|===\n|Name | |\n| | |\n| | |\n|===\n\nAfter.\n",
  );
  // At the end of the document, and with a bar typed in.
  const end = base(source);
  end.push(freshTable([["a|b", "c"], ["", ""]]));
  assertEquals(write(source, end), "Intro.\n\nAfter.\n\n[%header]\n|===\n|a\\|b |c\n| |\n|===\n");
});

Deno.test("edit-table.feature: Delete a table with its title (writer)", () => {
  assertEquals(write(PRICES, base(PRICES).filter((it) => !("table" in it))), "Intro.\n");
  const between = "Intro.\n\n|===\n|a |b\n|===\n\nAfter.\n";
  assertEquals(
    write(between, base(between).filter((it) => !("table" in it))),
    "Intro.\n\nAfter.\n",
  );
});

Deno.test("REQ-101: a new table needs rows of one width and new cells", () => {
  const source = "Intro.\n";
  const ragged = base(source);
  ragged.push(freshTable([["a", "b"], ["c"]]));
  assertEquals(write(source, ragged), null);
  const none = base(source);
  none.push({ table: null, rows: [] });
  assertEquals(write(source, none), null);
  // Only new cells with text make a new table.
  const cells = (col: number | null, runs: Run[] | null) => ({
    table: null,
    rows: [{ row: null, cells: [{ col, runs }] }],
  });
  assertEquals(newTable(cells(null, textRuns("a")), "\n"), "[%header]\n|===\n|a\n|===");
  assertEquals(newTable(cells(0, textRuns("a")), "\n"), null);
  assertEquals(newTable(cells(null, null), "\n"), null);
});
