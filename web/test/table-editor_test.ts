// UC-08, edit-table.feature (#72): a table in the editor behind the Session, with the editor's own
// ProseMirror state and plugins (service level, no DOM).
import { assert, assertEquals, assertFalse } from "@std/assert";
import type { Node as PMNode } from "prosemirror-model";
import { TextSelection } from "prosemirror-state";
import { CellSelection } from "prosemirror-tables";
import { classify } from "../src/model/classifier.ts";
import { cellSelection } from "../src/tables.ts";
import { toolbarState } from "../src/toolbar.ts";
import { insertOffers } from "../src/toolbar.ts";
import { toViewBlocks } from "../src/view-model.ts";
import { openedInEditor } from "./editor-harness.ts";
import { asciidoctorTables } from "./table-oracle.ts";

const DOC = 'Intro.\n\n.Prices\n[cols="2,1"]\n|===\n|Item |Price\n\n|Apple |1\n|Pear |2\n|===\n';

type Writer = Awaited<ReturnType<typeof openedInEditor>>;

/** The table node and its position. */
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
    // A locked cell's text is the source of its atom.
    row.forEach((cell) =>
      texts.push(cell.textBetween(0, cell.content.size, "", (n) => n.attrs.source ?? ""))
    );
    rows.push(texts);
  });
  return rows;
}

/** The position before cell `row`, `col`. */
function cellPos(w: Writer, row: number, col: number): number {
  const { node, pos } = table(w);
  let p = pos + 1;
  for (let r = 0; r < row; r++) p += node.child(r).nodeSize;
  p += 1;
  for (let c = 0; c < col; c++) p += node.child(row).child(c).nodeSize;
  return p;
}

/** The lines of `after` that differ from `before`, which has as many lines. */
function changedLines(before: string, after: string): string[] {
  const a = before.split("\n");
  const b = after.split("\n");
  assertEquals(a.length, b.length);
  return b.filter((l, i) => l !== a[i]);
}

Deno.test("edit-table.feature: A simple table shows as a table", async () => {
  const view = toViewBlocks(DOC, classify(DOC));
  const t = view[1];
  assert(t.type === "table");
  assertEquals([t.title, t.header], ["Prices", true]);
  assertEquals(t.widths, [2 / 3, 1 / 3]);
  assertEquals(t.rows.map((r) => r.map((c) => c.text)), [["Item", "Price"], ["Apple", "1"], [
    "Pear",
    "2",
  ]]);
  const w = await openedInEditor(DOC);
  assertEquals(cells(w), [["Item", "Price"], ["Apple", "1"], ["Pear", "2"]]);
  // REQ-098: the header row has header cells for screen readers.
  const header = table(w).node.child(0).child(0);
  assertEquals([header.attrs.header, table(w).node.child(1).child(0).attrs.header], [true, false]);
  const plain = await openedInEditor("|===\n|a |b\n|c |d\n|===\n");
  assertEquals(table(plain).node.child(0).child(0).attrs.header, false);
});

Deno.test("edit-table.feature: Editing a cell changes only its line", async () => {
  const w = await openedInEditor(DOC);
  w.at("Apple", 5);
  w.type("s");
  assertEquals(changedLines(DOC, await w.save()), ["|Apples |1"]);
});

Deno.test("edit-table.feature: A typed bar stays text", async () => {
  const w = await openedInEditor(DOC);
  w.at("Pear", 4);
  w.type(" | ripe");
  const saved = await w.save();
  assertEquals(changedLines(DOC, saved), ["|Pear \\| ripe |2"]);
  const [t] = asciidoctorTables(saved).tables;
  assertEquals([t.grid.rows.length, t.grid.rows[0].length], [3, 2]);
});

Deno.test("edit-table.feature: Cell text can be bold", async () => {
  const w = await openedInEditor(DOC);
  w.selectText("Pear");
  assert(toolbarState(w.state, false).bold.enabled);
  w.press("Ctrl+b");
  assertEquals(changedLines(DOC, await w.save()), ["|*Pear* |2"]);
});

Deno.test("edit-table.feature: Enter in a cell changes nothing", async () => {
  const w = await openedInEditor(DOC);
  w.at("Pear", 4);
  const before = w.state.doc;
  for (const key of ["Enter", "Shift+Enter", "Ctrl+Enter"]) w.press(key);
  assert(w.state.doc.eq(before));
  assertEquals(w.hints, []);
  assertFalse(w.session.isDirty);
});

Deno.test("REQ-097: Tab and Shift+Tab move to the start of the next and the previous cell", async () => {
  const w = await openedInEditor(DOC);
  w.at("Apple", 3);
  w.press("Tab");
  assertEquals(w.state.selection.from, cellPos(w, 1, 1) + 1);
  w.press("Tab");
  assertEquals(w.state.selection.from, cellPos(w, 2, 0) + 1);
  w.press("Shift+Tab");
  w.press("Shift+Tab");
  assertEquals(w.state.selection.from, cellPos(w, 1, 0) + 1);
  w.type("Green ");
  assertEquals(cells(w)[1], ["Green Apple", "1"]);
});

Deno.test("REQ-097: Tab in the last cell and Shift+Tab in the first change nothing (#73 adds rows)", async () => {
  const w = await openedInEditor(DOC);
  w.at("2");
  w.press("Tab");
  assertEquals(w.state.selection.from, w.pos("2"));
  w.at("Item");
  w.press("Shift+Tab");
  assertEquals(w.state.selection.from, w.pos("Item"));
  assertFalse(w.session.isDirty);
});

const LOCKED = "Intro.\n\n|===\n|Plain |Build C++ code\n|===\n";

Deno.test("edit-table.feature: A cell the editor cannot read is locked, its neighbours are not", async () => {
  const w = await openedInEditor(LOCKED);
  w.at("Plain", 5);
  w.type("er");
  assertEquals(cells(w), [["Plainer", "Build C++ code"]]);
  // The cursor next to the locked cell's text: typing and deleting are refused (M-05).
  w.select(TextSelection.create(w.state.doc, cellPos(w, 0, 1) + 1));
  const before = w.state.doc;
  w.type("x");
  w.press("Backspace");
  w.press("Delete");
  assert(w.state.doc.eq(before));
  assert(w.hints.includes("M-05"));
  // No formatting and no link in a locked cell.
  const t = toolbarState(w.state, false);
  assertFalse(t.bold.enabled || t.link.enabled);
  assertEquals(
    changedLines(LOCKED, await w.save()),
    ["|Plainer |Build C++ code"],
  );
});

Deno.test("edit-table.feature: A word that looks like a cell specifier gets a space before the bar", async () => {
  const source = "|===\n|Apple|1\n|===\n";
  const w = await openedInEditor(source);
  w.at("Apple", 5);
  w.type(" b");
  const saved = await w.save();
  assertEquals(saved, "|===\n|Apple b |1\n|===\n");
  assertEquals(asciidoctorTables(saved).tables[0].grid.rows[0].map((c) => c.text), [
    "Apple b",
    "1",
  ]);
});

Deno.test("edit-table.feature: A cell over several lines keeps its line breaks", async () => {
  const source = '[cols="1"]\n|===\n|First line of text\nsecond line of text\n|===\n';
  const w = await openedInEditor(source);
  w.at("second line", 11);
  w.type(" here");
  assertEquals(changedLines(source, await w.save()), ["second line here of text"]);
});

Deno.test("edit-table.feature: Pasting into a cell never adds rows or cells", async () => {
  const w = await openedInEditor(DOC);
  w.at("Pear", 4);
  w.paste("one\ntwo");
  assertEquals(cells(w), [["Item", "Price"], ["Apple", "1"], ["Pearone two", "2"]]);
});

Deno.test("REQ-131, ADR-011: pasted HTML with merged cells arrives as plain text", async () => {
  const w = await openedInEditor(DOC);
  w.at("Pear", 4);
  // The editor reads only the clipboard's plain text; the harness offers this for every type.
  w.paste('<table><tr><td colspan="2">x</td></tr></table>');
  assertEquals(cells(w)[2], ['Pear<table><tr><td colspan="2">x</td></tr></table>', "2"]);
  assertEquals(table(w).node.childCount, 3);
});

Deno.test("REQ-131: typing or deleting over several cells empties the editable ones", async () => {
  const source = "|===\n|a |b |Build C++ code\n|c |d |e\n|===\n";
  const w = await openedInEditor(source);
  w.select(cellSelection(w.state.doc, cellPos(w, 0, 0), cellPos(w, 0, 2)));
  w.press("Backspace");
  assertEquals(cells(w), [["", "", "Build C++ code"], ["c", "d", "e"]]);
  w.select(cellSelection(w.state.doc, cellPos(w, 1, 0), cellPos(w, 1, 1)));
  w.press("x");
  assertEquals(cells(w)[1], ["x", "", "e"]);
  w.select(cellSelection(w.state.doc, cellPos(w, 0, 1), cellPos(w, 1, 2)));
  w.paste("p\nq");
  assertEquals(cells(w), [["", "p q", "Build C++ code"], ["x", "", ""]]);
  // A selection of locked cells only changes nothing and says why.
  w.select(cellSelection(w.state.doc, cellPos(w, 0, 2), cellPos(w, 0, 2)));
  w.press("Delete");
  assertEquals(cells(w)[0][2], "Build C++ code");
  assertEquals(w.hints, ["M-05"]);
  assertEquals(await w.save(), "|===\n| |p q |Build C++ code\n|x | |\n|===\n");
});

Deno.test("REQ-131: Shift+arrow at the edge of a cell selects it and its neighbour", async () => {
  const w = await openedInEditor(DOC);
  const selected = () => {
    const sel = w.state.selection;
    assert(sel instanceof CellSelection, sel.constructor.name);
    const out: string[] = [];
    sel.forEachCell((cell) => out.push(cell.textContent));
    return out;
  };
  // Inside the text the browser extends the selection; the editor does not take the key.
  w.at("Apple", 2);
  assertFalse(w.handles("Shift+ArrowRight"));
  w.at("Apple", 0);
  w.press("Shift+ArrowDown");
  assertEquals(selected(), ["Apple", "Pear"]);
  // Selected cells grow by a cell, and at the table's edge they stay selected.
  w.press("Shift+ArrowRight");
  assertEquals(selected(), ["Apple", "1", "Pear", "2"]);
  assert(w.handles("Shift+ArrowDown"));
  assertEquals(selected(), ["Apple", "1", "Pear", "2"]);
  w.at("Apple", 5);
  w.press("Shift+ArrowRight");
  assertEquals(selected(), ["Apple", "1"]);
  w.at("1", 0);
  w.press("Shift+ArrowLeft");
  assertEquals(selected(), ["Apple", "1"]);
  w.at("Pear", 0);
  w.press("Shift+ArrowUp");
  assertEquals(selected(), ["Apple", "Pear"]);
  // At the table's edge there is no neighbour.
  w.at("Pear", 4);
  assertFalse(w.handles("Shift+ArrowDown"));
});

Deno.test("BR-17, BR-36: typing never removes, splits or adds to a table", async () => {
  const w = await openedInEditor(DOC);
  // A selection from the paragraph into a cell ends before the table (prosemirror-tables).
  w.between("Intro.", "Apple");
  assertEquals(w.state.selection.$to.parent.type.name, "paragraph");
  // The guard refuses a change of the table's structure, whatever its input path.
  const { node, pos } = table(w);
  w.dispatch(w.state.tr.delete(pos, pos + node.nodeSize));
  w.dispatch(w.state.tr.delete(cellPos(w, 1, 0), cellPos(w, 1, 1)));
  // A row or a cell more, a changed row or cell, and a change of a cell with the paragraph
  // before the table in one step.
  const row = table(w).node.child(1);
  w.dispatch(w.state.tr.insert(table(w).pos + table(w).node.nodeSize - 1, row));
  w.dispatch(w.state.tr.insert(cellPos(w, 1, 0), row.child(0)));
  w.dispatch(w.state.tr.setNodeAttribute(cellPos(w, 1, 0) - 1, "rowId", 7));
  w.dispatch(w.state.tr.setNodeAttribute(cellPos(w, 1, 0), "locked", true));
  const both = w.state.tr.insertText("x", w.pos("Intro."));
  w.dispatch(both.insertText("y", both.mapping.map(w.pos("Apple"))));
  assertEquals(cells(w), [["Item", "Price"], ["Apple", "1"], ["Pear", "2"]]);
  assertEquals(w.hints, Array(7).fill("M-05"));
  assertFalse(w.session.isDirty);
});

Deno.test("REQ-099: undo and redo restore typed cell text", async () => {
  const w = await openedInEditor(DOC);
  w.at("Apple", 5);
  w.type("s");
  w.undo();
  assertEquals(cells(w)[1], ["Apple", "1"]);
  w.redo();
  assertEquals(cells(w)[1], ["Apples", "1"]);
});

Deno.test("REQ-099: in a cell the toolbar offers formatting and links, not styles, lists or inserts", async () => {
  const w = await openedInEditor(DOC);
  w.at("Apple", 2);
  const t = toolbarState(w.state, false);
  assert(t.bold.enabled && t.italic.enabled && t.monospace.enabled && t.link.enabled);
  assertFalse(t.style.enabled || t.bulleted.enabled || t.numbered.enabled);
  assertEquals(insertOffers(w.state), []);
});
