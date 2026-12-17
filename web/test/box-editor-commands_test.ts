// UC-07 steps 3 to 5, edit-box.feature (#70): Insert, the box menu and Remove box behind the
// Session, with the editor's own ProseMirror state and plugins (service level, no DOM).
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { insertOffers, toolbarState } from "../src/toolbar.ts";
import { openedInEditor } from "./editor-harness.ts";

const DOC = "Intro.\n\n[WARNING]\n.Careful\n====\nBack up first.\n\n* one\n* two\n====\n\n" +
  "****\nSide note.\n****\n\nNOTE: Short note.\n";

Deno.test("edit-box.feature: Insert a note around a paragraph", async () => {
  const w = await openedInEditor(DOC);
  w.at("Intro.");
  w.insertBox("TIP");
  assertEquals(w.blocks().slice(0, 4), [
    "fence:open:Tip",
    "paragraph:Intro.",
    "fence:close:Tip",
    "fence:open:Warning:Careful",
  ]);
  assertEquals(await w.save(), DOC.replace("Intro.\n", "[TIP]\n====\nIntro.\n====\n"));
});

Deno.test("REQ-094, BR-28: a saved new box is a kept box at the next save", async () => {
  const w = await openedInEditor(DOC);
  w.at("Intro.");
  w.insertBox("TIP");
  const first = await w.save();
  w.at("Intro.", 6);
  w.type(" More.");
  assertEquals(await w.save(), first.replace("Intro.", "Intro. More."));
});

Deno.test("edit-box.feature: The insert menu offers no box for a selection that reaches into a box", async () => {
  const w = await openedInEditor(DOC);
  w.selectText("Intro", "Back up first");
  assertEquals(w.insertOffered(), false);
  w.selectText("one", "Side note");
  assertEquals(w.insertOffered(), false);
  w.selectText("Intro");
  assertEquals(w.insertOffered(), true);
});

Deno.test("edit-box.feature: A box inserted around a box gets its own delimiter length", async () => {
  const w = await openedInEditor("Intro.\n\n====\nInner.\n====\n");
  w.selectText("Intro", "Inner");
  w.insertBox("example");
  assertEquals(await w.save(), "=====\nIntro.\n\n====\nInner.\n====\n=====\n");
});

Deno.test("REQ-094: a selection that starts in a box's first block takes the whole box", async () => {
  const w = await openedInEditor("====\nInner.\n====\n\nAfter.\n");
  w.selectText("Inner", "After");
  w.insertBox("sidebar");
  assertEquals(await w.save(), "****\n====\nInner.\n====\n\nAfter.\n****\n");
});

Deno.test("edit-box.feature: The insert menu offers no third box level", async () => {
  const w = await openedInEditor("====\n****\nDeep.\n****\n====\n");
  w.at("Deep.");
  assertEquals(w.insertOffered(), false);
  const outer = await openedInEditor("Intro.\n\n====\n****\nDeep.\n****\n====\n");
  outer.selectText("Intro", "Deep");
  assertEquals(outer.insertOffered(), false);
});

Deno.test("REQ-094: a box goes inside a box, one level deep", async () => {
  const w = await openedInEditor(DOC);
  w.at("Side note.");
  w.insertBox("NOTE");
  assertEquals(await w.save(), DOC.replace("Side note.\n", "[NOTE]\n====\nSide note.\n====\n"));
});

Deno.test("REQ-094, BR-32: the insert menu offers no box around a heading or a read-only block", async () => {
  const heading = await openedInEditor("Intro.\n\n== Part\n\nText.\n");
  heading.selectText("Intro", "Text");
  assertEquals(heading.insertOffered(), false);
  heading.at("Part");
  assertEquals(heading.insertOffered(), false);
  const table = await openedInEditor("Intro.\n\n|===\n|a\n|===\n\nText.\n");
  table.selectText("Intro", "Text");
  assertEquals(table.insertOffered(), false);
});

Deno.test("REQ-094: a box around some items of a list splits the list", async () => {
  const w = await openedInEditor("Intro.\n\n* a\n* b\n* c\n");
  w.at("b");
  w.insertBox("NOTE");
  assertEquals(await w.save(), "Intro.\n\n* a\n\n[NOTE]\n====\n* b\n====\n\n* c\n");
});

Deno.test("REQ-094, BR-25: a new box holds two lists with the separator between them", async () => {
  const source = "* a\n\n//-\n\n* b\n";
  const w = await openedInEditor(source);
  w.selectText("a", "b");
  w.insertBox("NOTE");
  assertEquals(await w.save(), `[NOTE]\n====\n${source}====\n`);
});

Deno.test("edit-box.feature: Undo of an inserted box is one step", async () => {
  const w = await openedInEditor(DOC);
  const before = w.state.doc;
  w.at("Intro.");
  w.insertBox("TIP");
  w.undo();
  assert(w.state.doc.eq(before));
  w.redo();
  assertEquals(w.blocks()[0], "fence:open:Tip");
  w.undo();
  assert(w.state.doc.eq(before));
});

Deno.test("edit-box.feature: Changing a box's kind rewrites only its style line", async () => {
  const w = await openedInEditor(DOC);
  w.at("Back up first.");
  assertEquals(w.boxMenu(), { current: "WARNING", named: true });
  w.chooseBox("CAUTION");
  assertEquals(w.blocks()[1], "fence:open:Caution:Careful");
  assertEquals(await w.save(), DOC.replace("[WARNING]", "[CAUTION]"));
});

Deno.test("REQ-095, BR-34: a sidebar becomes a note and gets the note's delimiter", async () => {
  const w = await openedInEditor(DOC);
  w.at("Side note.");
  assertEquals(w.boxMenu(), { current: "sidebar", named: false });
  w.chooseBox("NOTE");
  assertEquals(
    await w.save(),
    DOC.replace("****\nSide note.\n****", "[NOTE]\n====\nSide note.\n===="),
  );
});

Deno.test("REQ-095: outside a box there is no box menu", async () => {
  const w = await openedInEditor(DOC);
  w.at("Intro.");
  assertEquals(w.boxMenu(), null);
  w.selectText("Back up first", "Side note");
  assertEquals(w.boxMenu(), null);
});

Deno.test("edit-box.feature: Removing a box keeps its content", async () => {
  const w = await openedInEditor(DOC);
  w.at("Side note.");
  w.removeBox();
  assertEquals(w.blocks().slice(6, 8), ["paragraph:Side note.", "admonition:Short note."]);
  const saved = await w.save();
  assertEquals(saved, DOC.replace("****\nSide note.\n****", "Side note."));
});

Deno.test("REQ-096: a box with a title or an ID asks before it is removed (M-35)", async () => {
  const w = await openedInEditor(DOC);
  w.at("Back up first.");
  assertEquals(w.boxMenu()?.named, true);
  const id = await openedInEditor("[[x]]\n====\nA.\n====\n");
  id.at("A.");
  assertEquals(id.boxMenu()?.named, true);
});

Deno.test("BR-31, REQ-135: only the box commands change a fence", async () => {
  const w = await openedInEditor(DOC);
  const at = w.pos("Side note.") - 2;
  const fence = w.state.doc.nodeAt(at)!;
  assertEquals(fence.type.name, "fence");
  w.dispatch(w.state.tr.setNodeMarkup(at, null, { ...fence.attrs, box: "example" }));
  assertEquals(w.hints.includes("M-05"), true);
  assertEquals(w.blocks()[6], "fence:open:Sidebar");
  // Both fences in one transaction still pair up; without a box command they stay.
  const close = w.pos("Side note.") + "Side note.".length + 1;
  assertEquals(w.state.doc.nodeAt(close)?.attrs.side, "close");
  w.dispatch(w.state.tr.delete(close, close + 1).delete(at, at + fence.nodeSize));
  assertEquals(w.blocks()[6], "fence:open:Sidebar");
});

Deno.test("BR-28: every new fence gets a key of its own", async () => {
  const w = await openedInEditor(DOC);
  w.at("Intro.");
  w.insertBox("TIP");
  const keys: unknown[] = [];
  w.state.doc.forEach((n) => keys.push(n.attrs.blockId));
  assertEquals(new Set(keys).size, keys.length);
  assertNotEquals(keys[0], null);
  assertNotEquals(keys[2], null);
});

Deno.test("REQ-094 to REQ-096: Insert and the box menu are enabled where they apply", async () => {
  const w = await openedInEditor(DOC);
  const enabled = () => {
    // REQ-115: Insert may offer code where it offers no box.
    const t = toolbarState(w.state, false);
    return [insertOffers(w.state).includes("box"), t.box.enabled];
  };
  w.at("Intro.");
  assertEquals(enabled(), [true, false]);
  w.at("Side note.");
  assertEquals(enabled(), [true, true]);
  w.selectText("one", "Side note");
  assertEquals(enabled(), [false, false]);
  w.at("Side note.");
  assertEquals([
    toolbarState(w.state, true).insert.enabled,
    toolbarState(w.state, true).box.enabled,
  ], [
    false,
    false,
  ]);
});
