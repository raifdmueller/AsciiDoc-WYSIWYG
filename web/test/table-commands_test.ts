// UC-08 steps 3 to 5, 8a, 8b, edit-table.feature (#73): the Table menu, Tab at the end of a table
// and Insert > Table behind the Session, with the editor's own ProseMirror state and plugins
// (service level, no DOM).
import { assert, assertEquals, assertFalse } from "@std/assert";
import type { Node as PMNode } from "prosemirror-model";
import { MAX_TABLE_CELLS, MAX_TABLE_COLUMNS } from "../src/model/table-reader.ts";
import { insertOffers, toolbarState } from "../src/toolbar.ts";
import { openedInEditor } from "./editor-harness.ts";
import { asciidoctorTables } from "./table-oracle.ts";

const DOC = 'Intro.\n\n.Prices\n[cols="2,1"]\n|===\n|Item |Price\n\n|Apple |1\n|Pear |2\n|===\n';

type Writer = Awaited<ReturnType<typeof openedInEditor>>;

/** The first table node and its position. */
function table(w: Writer): { node: PMNode; pos: number } {
  let found: { node: PMNode; pos: number } | null = null;
  w.state.doc.forEach((node, pos) => {
    if (node.type.name === "table" && found === null) found = { node, pos };
  });
  assert(found !== null, "no table");
  return found;
}

/** The text of every cell, row by row. */
function cells(w: Writer): string[][] {
  const rows: string[][] = [];
  table(w).node.forEach((row) => {
    const texts: string[] = [];
    row.forEach((cell) => texts.push(cell.textContent));
    rows.push(texts);
  });
  return rows;
}

/** The row and column of the cell that holds the cursor, and the cursor's offset in it. */
function cursorCell(w: Writer): [number, number, number] {
  const { $from } = w.state.selection;
  const depth = $from.depth;
  assertEquals($from.parent.type.name, "tableCell");
  return [$from.index(depth - 2), $from.index(depth - 1), $from.parentOffset];
}

Deno.test("edit-table.feature: Inserting a row keeps the table's layout", async () => {
  const w = await openedInEditor(DOC);
  w.at("Apple");
  w.tableAction("rowBelow");
  // REQ-100: the cursor goes to the first cell of the new row.
  assertEquals(cursorCell(w), [2, 0, 0]);
  assertEquals(await w.save(), DOC.replace("|Apple |1\n", "|Apple |1\n| |\n"));
});

Deno.test("edit-table.feature: A row in one-cell-per-line layout gets one line per cell", async () => {
  const source = '[cols="2"]\n|===\n|A\n|B\n\n|1\n|2\n|===\n';
  const w = await openedInEditor(source);
  w.at("1");
  w.tableAction("rowBelow");
  w.type("3");
  assertEquals(await w.save(), '[cols="2"]\n|===\n|A\n|B\n\n|1\n|2\n\n|3\n|\n|===\n');
});

Deno.test("edit-table.feature: Inserting a column updates every row and the cols attribute", async () => {
  const w = await openedInEditor(DOC);
  w.at("Item");
  w.tableAction("columnRight");
  // REQ-100: the cursor goes to the new column's cell in its row.
  assertEquals(cursorCell(w), [0, 1, 0]);
  // The new column shows a header cell in the header row and the width of its neighbour.
  const node = table(w).node;
  assertEquals([0, 1, 2].map((r) => node.child(r).child(1).attrs.header), [true, false, false]);
  assertEquals(node.attrs.widths, [0.4, 0.4, 0.2]);
  assertEquals(
    await w.save(),
    'Intro.\n\n.Prices\n[cols="2,2,1"]\n|===\n|Item | |Price\n\n|Apple | |1\n|Pear | |2\n|===\n',
  );
});

Deno.test("REQ-100: rows above and columns to the left take the cursor too", async () => {
  const w = await openedInEditor(DOC);
  w.at("Pear");
  w.tableAction("rowAbove");
  assertEquals(cursorCell(w), [2, 0, 0]);
  w.type("Kiwi");
  w.tableAction("columnLeft");
  assertEquals(cursorCell(w), [2, 0, 0]);
  w.type("x");
  assertEquals(cells(w), [["", "Item", "Price"], ["", "Apple", "1"], ["x", "Kiwi", ""], [
    "",
    "Pear",
    "2",
  ]]);
  assertEquals(
    await w.save(),
    'Intro.\n\n.Prices\n[cols="2,2,1"]\n|===\n| |Item |Price\n\n| |Apple |1\n|x |Kiwi |\n| |Pear |2\n|===\n',
  );
});

Deno.test("edit-table.feature: Deleting a column updates every row and the cols attribute", async () => {
  const w = await openedInEditor(DOC);
  w.at("Price");
  w.tableAction("deleteColumn");
  assertEquals(cursorCell(w), [0, 0, 4]);
  assertEquals(table(w).node.attrs.widths, [1]);
  assertEquals(
    await w.save(),
    'Intro.\n\n.Prices\n[cols="1"]\n|===\n|Item\n\n|Apple\n|Pear\n|===\n',
  );
});

Deno.test("edit-table.feature: Deleting the first body row keeps the implicit header", async () => {
  const w = await openedInEditor(DOC);
  w.at("Apple");
  w.tableAction("deleteRow");
  // The cursor stays in the column, in the row that took the deleted one's place.
  assertEquals(cursorCell(w), [1, 0, 0]);
  const saved = await w.save();
  assertEquals(saved, DOC.replace("|Apple |1\n", ""));
  const t = asciidoctorTables(saved).tables[0].grid;
  assert(t.header);
  assertEquals(t.rows.map((r) => r.map((c) => c.text)), [["Item", "Price"], ["Pear", "2"]]);
});

Deno.test("edit-table.feature: The menu protects the last row and the header row", async () => {
  const w = await openedInEditor(DOC);
  w.at("Item");
  assertFalse(w.tableMenu()!.deleteRow, "the header row stays");
  w.at("Apple");
  w.tableAction("deleteRow");
  w.at("Pear");
  assertFalse(w.tableMenu()!.deleteRow);
  assert(w.tableMenu()!.rowAbove);
  w.at("Item");
  const menu = w.tableMenu()!;
  assertFalse(menu.rowAbove || menu.deleteRow);
  assert(menu.rowBelow && menu.columnLeft && menu.columnRight && menu.deleteColumn);
  // Without a header row, the first row is a body row; the only column stays.
  const plain = await openedInEditor("|===\n|a\n|b\n|===\n");
  plain.at("a");
  assert(plain.tableMenu()!.rowAbove && plain.tableMenu()!.deleteRow);
  assertFalse(plain.tableMenu()!.deleteColumn);
  plain.tableAction("deleteRow");
  assertFalse(plain.tableMenu()!.deleteRow);
  // Outside a table there is no Table menu.
  w.at("Intro.");
  assertEquals(w.tableMenu(), null);
  assertFalse(toolbarState(w.state, false).table.enabled);
  w.at("Item");
  assert(toolbarState(w.state, false).table.enabled);
  assertFalse(toolbarState(w.state, true).table.enabled);
});

Deno.test("edit-table.feature: Tab moves to the next cell and adds a row at the end", async () => {
  const w = await openedInEditor(DOC);
  w.at("2");
  w.press("Tab");
  w.type("Plum");
  w.press("Tab");
  w.type("3");
  assertEquals(await w.save(), DOC.replace("|Pear |2\n", "|Pear |2\n|Plum |3\n"));
});

/** A table of `cols` columns and `rows` rows, one row per line, without header. */
const grid = (cols: number, rows: number) =>
  `[cols="${cols}"]\n|===\n` +
  Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (_, c) => `|r${r}c${c}`).join(" ") + "\n").join("") +
  "|===\n";

Deno.test("edit-table.feature: A table at its limit does not grow", async () => {
  const source = grid(10, 20);
  const w = await openedInEditor(source);
  w.at("r19c9");
  w.press("Tab");
  assertEquals(w.hints.at(-1), "M-34");
  assertEquals(cells(w).length, 20);
  assertFalse(w.session.isDirty);
  const menu = w.tableMenu()!;
  assertFalse(menu.rowAbove || menu.rowBelow || menu.columnLeft || menu.columnRight);
  assert(menu.deleteRow && menu.deleteColumn);
});

Deno.test("BR-35, REQ-100: rows and columns stop at the limits of cells and columns", async () => {
  // One row more is one cell too many; one column more is one column too many.
  const rows = await openedInEditor(grid(10, 19));
  rows.at("r0c0");
  assert(rows.tableMenu()!.rowBelow);
  assertFalse(rows.tableMenu()!.columnRight, "19 x 11 cells are over the limit");
  rows.tableAction("rowBelow");
  assertFalse(rows.tableMenu()!.rowBelow);
  const wide = await openedInEditor(grid(MAX_TABLE_COLUMNS - 1, 2));
  wide.at("r0c0");
  assert(wide.tableMenu()!.columnRight);
  wide.tableAction("columnRight");
  assertFalse(wide.tableMenu()!.columnLeft || wide.tableMenu()!.columnRight);
  assert(2 * MAX_TABLE_COLUMNS <= MAX_TABLE_CELLS);
});

Deno.test("edit-table.feature: Undo restores a deleted column", async () => {
  const w = await openedInEditor(DOC);
  w.at("Price", 2);
  w.tableAction("deleteColumn");
  assert(w.session.isDirty);
  w.undo();
  assertFalse(w.session.isDirty);
  assertEquals(cells(w), [["Item", "Price"], ["Apple", "1"], ["Pear", "2"]]);
  // REQ-102: undo returns the cursor to its cell and offset.
  assertEquals(cursorCell(w), [0, 1, 2]);
});

Deno.test("REQ-102: each table command is one undo step", async () => {
  const w = await openedInEditor(DOC);
  w.at("Apple", 3);
  w.tableAction("rowBelow");
  w.tableAction("columnRight");
  w.undo();
  assertEquals(cells(w), [["Item", "Price"], ["Apple", "1"], ["", ""], ["Pear", "2"]]);
  w.undo();
  assertEquals(cells(w), [["Item", "Price"], ["Apple", "1"], ["Pear", "2"]]);
  assertEquals(cursorCell(w), [1, 0, 3]);
  assertFalse(w.session.isDirty);
  w.redo();
  w.redo();
  assertEquals(cells(w)[2], ["", "", ""]);
});

Deno.test("edit-table.feature: Insert a new table", async () => {
  const w = await openedInEditor(DOC);
  w.at("Intro.");
  assert(insertOffers(w.state).includes("table"));
  w.insertTable();
  assertEquals(cursorCell(w), [0, 0, 0]);
  w.type("Name");
  const saved = await w.save();
  assert(
    saved.startsWith(
      "Intro.\n\n[%header]\n|===\n|Name | |\n| | |\n| | |\n|===\n\n.Prices\n",
    ),
    saved,
  );
  // The new table shows its header row.
  assert(table(w).node.attrs.header);
  assert(table(w).node.child(0).child(0).attrs.header);
});

Deno.test("edit-table.feature: Delete a table with its title", async () => {
  const w = await openedInEditor(DOC);
  w.at("Apple");
  w.tableAction("deleteTable");
  assertEquals(w.blocks(), ["paragraph:Intro."]);
  assertEquals(await w.save(), "Intro.\n");
});

Deno.test("BR-28: saved new rows, columns and tables are kept ones at the next save", async () => {
  const w = await openedInEditor(DOC);
  w.at("Apple");
  w.tableAction("rowBelow");
  w.type("Kiwi");
  w.at("Price");
  w.tableAction("columnRight");
  w.type("Note");
  w.at("Intro.");
  w.insertTable();
  w.type("Name");
  const keys: unknown[] = [];
  w.state.doc.forEach((n) => keys.push(n.attrs.blockId));
  assertEquals(new Set(keys).size, keys.length);
  assertFalse(keys.includes(null));
  const first = await w.save();
  // An unchanged table after a save is written as saved.
  w.at("Intro.", 6);
  w.type("!");
  const second = await w.save();
  assertEquals(second, first.replace("Intro.", "Intro.!"));
  w.at("Kiwi", 4);
  w.type("s");
  w.at("Note", 4);
  w.type("s");
  w.at("Name", 4);
  w.type("s");
  assertEquals(
    await w.save(),
    second.replace("|Kiwi |", "|Kiwis |").replace("|Price |Note", "|Price |Notes").replace(
      "|Name |",
      "|Names |",
    ),
  );
});

Deno.test("BR-28: undo after a save restores a deleted column as a new one", async () => {
  const w = await openedInEditor(DOC);
  w.at("Price");
  w.tableAction("deleteColumn");
  await w.save();
  w.undo();
  assertEquals(cells(w), [["Item", "Price"], ["Apple", "1"], ["Pear", "2"]]);
  const saved = await w.save();
  assertEquals(
    asciidoctorTables(saved).tables[0].grid.rows.map((r) => r.map((c) => c.text)),
    [["Item", "Price"], ["Apple", "1"], ["Pear", "2"]],
  );
});

Deno.test("BR-36: a row or column with a locked cell goes as a whole", async () => {
  const source = "Intro.\n\n|===\n|Plain |Build C++ code\n|Next |x\n|===\n";
  const w = await openedInEditor(source);
  w.at("Plain");
  w.tableAction("deleteRow");
  assertEquals(await w.save(), "Intro.\n\n|===\n|Next |x\n|===\n");
});
