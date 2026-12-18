// UC-07, edit-box.feature (C-11): boxes behind the Session with the editor's own ProseMirror state,
// plugins and style menu (service level, no DOM).
import { assertEquals } from "@std/assert";
import { NodeSelection } from "prosemirror-state";
import { boxGroups } from "../src/boxes.ts";
import { placeholderAt } from "../src/editing.ts";
import { openedInEditor } from "./editor-harness.ts";

const DOC = "Intro.\n\n[WARNING]\n.Careful\n====\nBack up first.\n\n* one\n* two\n====\n\n" +
  "****\nSide note.\n****\n\nNOTE: Short note.\n";

Deno.test("edit-box.feature: Boxes show their kind, title and content", async () => {
  const w = await openedInEditor(DOC);
  assertEquals(w.blocks(), [
    "paragraph:Intro.",
    "fence:open:Warning:Careful",
    "paragraph:Back up first.",
    "item1:one",
    "item1:two",
    "fence:close:Warning",
    "fence:open:Sidebar",
    "paragraph:Side note.",
    "fence:close:Sidebar",
    "admonition:Short note.",
  ]);
});

Deno.test("REQ-090: screen readers get each box as a group named by its label and title", async () => {
  const w = await openedInEditor(DOC);
  assertEquals(
    boxGroups(w.state.doc).map((g) => ({ name: g.name, depth: g.depth, members: g.members })),
    [
      { name: "Warning: Careful", depth: 1, members: [2, 3, 4] },
      { name: "Sidebar", depth: 1, members: [7] },
    ],
  );
});

Deno.test("REQ-090, D-R2-8: a box inside a box is a member of the outer group", async () => {
  const w = await openedInEditor("Intro.\n\n=====\nA.\n\n****\nB.\n****\n=====\n");
  assertEquals(
    boxGroups(w.state.doc).map((g) => ({ name: g.name, depth: g.depth, members: g.members })),
    [
      { name: "Example", depth: 1, members: [2, 3] },
      { name: "Sidebar", depth: 2, members: [4] },
    ],
  );
});

Deno.test("edit-box.feature: Editing a paragraph in a box changes only its line", async () => {
  const w = await openedInEditor(DOC);
  w.at("Back up first", 13);
  w.type(" today");
  assertEquals(await w.save(), DOC.replace("Back up first.", "Back up first today."));
});

Deno.test("edit-box.feature: Lists inside a box behave as outside", async () => {
  const w = await openedInEditor(DOC);
  w.at("two", 3);
  w.press("Enter");
  w.type("three");
  assertEquals((await w.save()).includes("* one\n* two\n* three\n====\n"), true);
});

Deno.test("edit-box.feature: Backspace at the start of a box does not remove its border", async () => {
  const w = await openedInEditor(DOC);
  w.at("Back up first.", 0);
  w.press("Backspace");
  // REQ-092: nor does Delete at the end of its last block.
  w.at("two", 3);
  w.press("Delete");
  w.at("Side note.", 10);
  w.press("Delete");
  assertEquals(w.session.isDirty, false);
  assertEquals(w.blocks().length, 10);
});

Deno.test("edit-box.feature: An edit across a box's border is refused", async () => {
  const w = await openedInEditor(DOC);
  w.between("Intro", "Back up");
  w.type("x");
  assertEquals(w.hints.includes("M-05"), true);
  assertEquals(w.session.isDirty, false);
});

Deno.test("edit-box.feature: Enter in an empty last paragraph leaves the box", async () => {
  const w = await openedInEditor(DOC);
  w.at("Side note.", 10);
  w.press("Enter");
  w.press("Enter");
  w.type("After the box.");
  assertEquals((await w.save()).includes("****\nSide note.\n****\n\nAfter the box.\n"), true);
});

Deno.test("REQ-093: Enter in the only paragraph of a box keeps it in the box", async () => {
  const w = await openedInEditor(DOC);
  w.selectText("Side note.");
  w.press("Delete");
  w.press("Enter");
  assertEquals(w.blocks().slice(6, 10), [
    "fence:open:Sidebar",
    "paragraph:",
    "paragraph:",
    "fence:close:Sidebar",
  ]);
});

Deno.test("edit-box.feature: An emptied box is not saved", async () => {
  const w = await openedInEditor(DOC);
  w.selectText("Side note.");
  w.press("Delete");
  assertEquals(placeholderAt(w.state.doc, 7), "Empty boxes are not saved.");
  const saved = await w.save();
  assertEquals(saved.split("\n").includes("****"), false);
  assertEquals(
    saved,
    "Intro.\n\n[WARNING]\n.Careful\n====\nBack up first.\n\n* one\n* two\n" +
      "====\n\nNOTE: Short note.\n",
  );
  // TD-08: the editor keeps the empty box and its undo history; typed text makes it a new box.
  assertEquals(w.blocks().includes("fence:open:Sidebar"), true);
  w.type("Again.");
  assertEquals((await w.save()).includes("====\n\n****\nAgain.\n****\n\nNOTE:"), true);
  w.undo();
  assertEquals(w.session.isDirty, true);
});

Deno.test("edit-box.feature: An emptied box with a title keeps title and fences", async () => {
  const w = await openedInEditor(DOC);
  w.between("Back up first.", "two");
  w.selectText("Back up first.", "two");
  w.press("Delete");
  assertEquals(placeholderAt(w.state.doc, 2), "Empty box");
  assertEquals((await w.save()).includes("[WARNING]\n.Careful\n====\n====\n"), true);
});

Deno.test("REQ-053: an empty paragraph next to text in a box keeps the paragraph placeholder", async () => {
  const w = await openedInEditor(DOC);
  w.at("Side note.", 10);
  w.press("Enter");
  assertEquals(placeholderAt(w.state.doc, 8), "Empty paragraphs are not saved.");
});

Deno.test("edit-box.feature: A section title inside a box stays read-only", async () => {
  const w = await openedInEditor("====\n[discrete]\n== Inside\n\nText.\n====\n");
  assertEquals(w.blocks().some((b) => b.startsWith("readonly:") && b.includes("== Inside")), true);
  w.at("Text.", 5);
  w.type(" More.");
  assertEquals(await w.save(), "====\n[discrete]\n== Inside\n\nText. More.\n====\n");
});

Deno.test("REQ-091, BR-32: the style menu offers no headings inside a box", async () => {
  const w = await openedInEditor(DOC);
  const headings = () =>
    w.menu().options.filter((o) => o.enabled && typeof o.value === "number").map((o) => o.value);
  w.at("Back up first.", 2);
  assertEquals(headings(), []);
  w.at("Intro.", 2);
  assertEquals(headings(), [1]);
});

Deno.test("REQ-051, BR-33: the gap cursor reaches the first and the last place in a box", async () => {
  const w = await openedInEditor(DOC);
  assertEquals(w.gapAt(2), true);
  assertEquals(w.gapAt(5), true);
  w.gap(1);
  w.type("First.");
  assertEquals(
    (await w.save()).includes("[WARNING]\n.Careful\n====\nFirst.\n\nBack up first.\n"),
    true,
  );
});

Deno.test("UC-07 2a: a box whose only block is removed keeps one empty paragraph", async () => {
  const w = await openedInEditor(DOC);
  w.select(NodeSelection.create(w.state.doc, w.pos("Side note.") - 1));
  w.press("Delete");
  assertEquals(w.blocks().slice(6, 9), ["fence:open:Sidebar", "paragraph:", "fence:close:Sidebar"]);
  assertEquals(placeholderAt(w.state.doc, 7), "Empty boxes are not saved.");
});

Deno.test("REQ-051, BR-33: a list item that touches the opening fence still has a gap before it", async () => {
  const w = await openedInEditor("Intro.\n\n====\n* one\n====\n");
  assertEquals(w.gapAt(2), true);
  w.gap(1);
  w.type("First.");
  assertEquals(await w.save(), "Intro.\n\n====\nFirst.\n\n* one\n====\n");
});

Deno.test("BR-32: the guard refuses a heading inside a box", async () => {
  const w = await openedInEditor(DOC);
  const at = w.pos("Back up first.") - 1;
  const { heading } = w.state.schema.nodes;
  w.dispatch(w.state.tr.setNodeMarkup(at, heading, { level: 1 }));
  assertEquals(w.hints.includes("M-05"), true);
  assertEquals(w.blocks()[2], "paragraph:Back up first.");
});
