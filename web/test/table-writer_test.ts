// UC-08, BR-36, BR-37, REQ-099 (#72): the writer of table cells. A changed cell rewrites only its
// text; every write reads back as shown (SUC-07) and Asciidoctor reads the grid the editor shows.
import { assert, assertEquals } from "@std/assert";
import { classifier } from "../src/model/classifier.ts";
import type { SequenceItem, TableItem } from "../src/model/document.ts";
import type { Run } from "../src/model/inline.ts";
import { changedRegions, readsBackWhole } from "../src/model/self-check.ts";
import { SourceWriter } from "../src/model/serializer.ts";
import { disagreements } from "./oracle.ts";
import { textRuns } from "./runs.ts";
import { asciidoctorTables } from "./table-oracle.ts";
import { endsWithSpecifier } from "../src/model/table-lexer.ts";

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

Deno.test("BR-36: a table whose rows or cells the editor changed is refused until #73", () => {
  const s = base(PRICES);
  const at = s.findIndex((it) => "table" in it);
  const table = s[at] as TableItem;
  const fewer = [...s];
  fewer[at] = { ...table, rows: table.rows.slice(0, 2) };
  assertEquals(write(PRICES, fewer), null);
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
  // A readable cell cannot be kept as if it were locked.
  const unread = [...s];
  unread[at] = {
    ...table,
    rows: [table.rows[0], { ...table.rows[1], cells: [{ col: 0, runs: null }, b] }, table.rows[2]],
  };
  assertEquals(write(PRICES, unread), null);
  // A table of the base cannot go away yet.
  assertEquals(write(PRICES, s.filter((it) => !("table" in it))), null);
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
