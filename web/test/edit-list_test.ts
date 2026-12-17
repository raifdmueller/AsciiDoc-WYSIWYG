// UC-05, edit-list.feature behind the Session with the editor's own ProseMirror state and plugins
// (service level, no DOM): keys and the list controls as the browser would trigger them.
import { assert, assertEquals } from "@std/assert";
import { undoDepth } from "prosemirror-history";
import { TextSelection } from "prosemirror-state";
import { listFixes, listStructure } from "../src/lists.ts";
import { toolbarState } from "../src/toolbar.ts";
import { openedInEditor } from "./editor-harness.ts";

const INDEX = "Intro.\n\n- first\n- second\n** nested\n";

const opened = (source = INDEX) => openedInEditor(source);

Deno.test("edit-list.feature: Enter adds an item and keeps the list's markers", async () => {
  const w = await opened("Intro.\n\n- first\n- second\n- third\n** nested\n");
  w.at("second", 6);
  w.press("Enter");
  w.type("2b");
  assertEquals(await w.save(), "Intro.\n\n- first\n- second\n- 2b\n- third\n** nested\n");
});

Deno.test("edit-list.feature: Tab indents an item by one level", async () => {
  const w = await opened();
  w.at("second");
  w.press("Tab");
  assert((await w.save()).endsWith("- first\n** second\n*** nested\n"));
});

Deno.test("edit-list.feature: Tab cannot skip a level", async () => {
  const w = await opened();
  w.at("nested");
  w.press("Tab");
  assertEquals(w.session.isDirty, false);
  w.at("first");
  w.press("Tab");
  assertEquals(w.session.isDirty, false);
});

Deno.test("edit-list.feature: Enter in an empty top-level item ends the list", async () => {
  const w = await opened();
  w.at("nested", 6);
  w.press("Enter");
  assertEquals(w.blocks().at(-1), "item2:");
  w.press("Enter");
  assertEquals(w.blocks().at(-1), "item1:");
  w.press("Enter");
  assertEquals(w.blocks().at(-1), "paragraph:");
  w.type("After.");
  assert((await w.save()).endsWith("** nested\n\nAfter.\n"));
});

Deno.test("edit-list.feature: A paragraph becomes a numbered list, kept apart from the bulleted list", async () => {
  const w = await opened();
  w.at("Intro.");
  assert(w.control("numbered"));
  assertEquals(await w.save(), ". Intro.\n\n//-\n\n- first\n- second\n** nested\n");
});

Deno.test("edit-list.feature: Bulleted list on an item turns it into a paragraph", async () => {
  const w = await opened();
  w.at("first");
  assertEquals(toolbarState(w.state, false).bulleted, { enabled: true, active: true });
  assert(w.control("bulleted"));
  assertEquals(await w.save(), "Intro.\n\nfirst\n\n- second\n** nested\n");
});

Deno.test("edit-list.feature: Backspace at the start of a nested item outdents it", async () => {
  const w = await opened();
  w.at("nested");
  w.press("Backspace");
  assert((await w.save()).endsWith("- nested\n"));
});

Deno.test("edit-list.feature: Neighbouring lists of the same kind are joined", async () => {
  const w = await opened("* a\n\nBetween.\n\n* b\n");
  w.select(TextSelection.create(w.state.doc, w.pos("Between."), w.pos("Between.", 8)));
  w.press("Backspace");
  w.press("Backspace");
  assertEquals(w.blocks(), ["item1:a", "item1:b"]);
  assertEquals(await w.save(), "* a\n\n* b\n");
});

Deno.test("edit-list.feature: Shift+Tab at level 1 moves the nested items into a list after the paragraph", async () => {
  const w = await opened();
  w.at("second");
  w.press("Shift+Tab");
  assertEquals(w.blocks().slice(1), ["item1:first", "paragraph:second", "item1:nested"]);
  assert((await w.save()).endsWith("- first\n\nsecond\n\n- nested\n"));
});

Deno.test("edit-list.feature: Numbered list on one item splits the list", async () => {
  const w = await opened();
  w.at("second");
  assert(w.control("numbered"));
  assert((await w.save()).endsWith("- first\n\n//-\n\n. second\n.. nested\n"));
});

Deno.test("edit-list.feature: Lists that become the same kind are joined and lose their separator", async () => {
  const w = await opened("* a\n\n//-\n\n. b\n");
  w.at("b");
  assert(w.control("bulleted"));
  assertEquals(await w.save(), "* a\n\n* b\n");
});

Deno.test("edit-list.feature: Lists separated by a comment stay apart", async () => {
  const w = await opened("* a\n\n// two lists on purpose\n\n* b\n");
  assertEquals(w.blocks(), ["item1:a", "item1:b"]);
  assertEquals(w.state.doc.child(1).type.name, "hidden");
  w.at("b");
  w.press("Backspace");
  // Backspace at the start of a level-1 item makes it a paragraph; the comment stays.
  assertEquals(await w.save(), "* a\n\n// two lists on purpose\n\nb\n");
});

Deno.test("edit-list.feature: Delete at the end of the last item joins the next paragraph into it", async () => {
  const w = await opened("* a\n\nMore.\n");
  w.at("a", 1);
  w.press("Delete");
  assertEquals(w.blocks(), ["item1:a More."]);
  assertEquals(await w.save(), "* a More.\n");
});

Deno.test("REQ-066: a separator between two lists of the same kind stays while their kinds do not change", async () => {
  const w = await opened("* a\n\n//-\n\n* b\n");
  w.at("b", 1);
  w.type("c");
  w.at("a", 1);
  w.press("Enter");
  w.type("new");
  assertEquals(await w.save(), "* a\n* new\n\n//-\n\n* bc\n");
});

Deno.test("REQ-064: Enter at the start of an item inserts an empty item before it", async () => {
  const w = await opened();
  w.at("second");
  w.press("Enter");
  assertEquals(w.blocks().slice(1), ["item1:first", "item1:", "item1:second", "item2:nested"]);
  assertEquals(w.session.isDirty, false);
});

Deno.test("BR-25, REQ-065: deleting an item moves its nested items up with it", async () => {
  const w = await opened("Intro.\n\n* a\n** b\n*** c\n** d\n");
  w.select(TextSelection.create(w.state.doc, w.pos("Intro.", 6), w.pos("a", 1)));
  w.press("Backspace");
  assertEquals(w.blocks(), ["paragraph:Intro.", "item1:b", "item2:c", "item1:d"]);
  assertEquals(await w.save(), "Intro.\n\n* b\n** c\n* d\n");
});

Deno.test("REQ-065: Shift+Tab on a nested item takes its nested items along", async () => {
  const w = await opened("* a\n** b\n*** c\n** d\n");
  w.at("b");
  w.press("Shift+Tab");
  assertEquals(await w.save(), "* a\n* b\n** c\n** d\n");
});

Deno.test("REQ-065: outside lists, Tab is left to the browser", async () => {
  const w = await opened();
  w.at("Intro.");
  assertEquals(
    w.state.plugins.some((p) =>
      p.props.handleKeyDown?.call(p, { state: w.state, dispatch: () => {} } as never, {
        key: "Tab",
        keyCode: 9,
        shiftKey: false,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
      } as KeyboardEvent)
    ),
    false,
  );
});

Deno.test("REQ-063, REQ-077: the list controls need a place to type", async () => {
  const w = await opened("Intro.\n\n----\ncode\n----\n");
  w.at("Intro.");
  assertEquals(toolbarState(w.state, false).numbered, { enabled: true, active: false });
  assertEquals(toolbarState(w.state, true).numbered.enabled, false);
});

Deno.test("BR-25: list rules change nothing in a valid document", async () => {
  const w = await opened("* a\n** b\n\n//-\n\n. c\n");
  assertEquals(listFixes(w.state.doc, w.state.doc), []);
});

Deno.test("REQ-065: Tab where an item cannot go deeper changes nothing and leaves no undo step", async () => {
  // b is already deeper than the item before it; f is at the deepest level.
  for (
    const [source, target] of [["* a\n** b\n", "b"], [
      "* a\n** b\n*** c\n**** d\n***** e\n***** f\n",
      "f",
    ]]
  ) {
    const w = await opened(source);
    const before = w.blocks();
    w.at(target);
    w.press("Tab");
    assertEquals(w.blocks(), before);
    assertEquals(undoDepth(w.state), 0);
    assertEquals(w.hints, []);
  }
});

Deno.test("REQ-067: Backspace on a selection that starts an item deletes the selection", async () => {
  const w = await opened("* abc\n");
  w.select(TextSelection.create(w.state.doc, w.pos("abc"), w.pos("abc", 2)));
  w.press("Backspace");
  assertEquals(w.blocks(), ["item1:c"]);
});

Deno.test("REQ-063: a nested item that changes its kind starts a list of its own", async () => {
  const w = await opened("* a\n** b\n");
  w.at("b");
  assert(w.control("numbered"));
  assertEquals(await w.save(), "* a\n\n//-\n\n. b\n");
});

Deno.test("REQ-066: deleting an item of another kind joins the lists around it again", async () => {
  const w = await opened("* a\n* b\n* c\n");
  w.at("b");
  assert(w.control("numbered"));
  w.select(TextSelection.create(w.state.doc, w.pos("a", 1), w.pos("b", 1)));
  w.press("Backspace");
  assertEquals(await w.save(), "* a\n* c\n");
});

Deno.test("BR-25: a separator the editor added goes when the list after it does", async () => {
  const toParagraph = await opened("* a\n* b\n");
  toParagraph.at("b");
  assert(toParagraph.control("numbered"));
  assert(toParagraph.control("numbered"));
  assertEquals(await toParagraph.save(), "* a\n\nb\n");
  const emptied = await opened("* a\n* b\n");
  emptied.at("b");
  assert(emptied.control("numbered"));
  emptied.select(TextSelection.create(emptied.state.doc, emptied.pos("b"), emptied.pos("b", 1)));
  emptied.press("Backspace");
  assertEquals(await emptied.save(), "* a\n");
});

/** REQ-089: each run of items as [text, level, position, set size]. */
function structure(w: Awaited<ReturnType<typeof opened>>) {
  return listStructure(w.state.doc).map((run) =>
    run.items.map((i) => [w.state.doc.nodeAt(i.pos)!.textContent, i.level, i.posinset, i.setsize])
  );
}

Deno.test("edit-list.feature: Screen readers get the list, its length and each item's level", async () => {
  const w = await opened();
  assertEquals(structure(w), [[["first", 1, 1, 2], ["second", 1, 2, 2], ["nested", 2, 1, 1]]]);
  w.at("second");
  w.press("Tab");
  assertEquals(structure(w), [[["first", 1, 1, 1], ["second", 2, 1, 1], ["nested", 3, 1, 1]]]);
});

Deno.test("REQ-089: every run of items is a list; a set is the items of one level under one parent", async () => {
  const w = await opened(
    "* a\n** a1\n** a2\n* b\n** b1\n*** b1x\n** b2\n* c\n\nText.\n\n. one\n. two\n",
  );
  assertEquals(structure(w), [
    [
      ["a", 1, 1, 3],
      ["a1", 2, 1, 2],
      ["a2", 2, 2, 2],
      ["b", 1, 2, 3],
      ["b1", 2, 1, 2],
      ["b1x", 3, 1, 1],
      ["b2", 2, 2, 2],
      ["c", 1, 3, 3],
    ],
    [["one", 1, 1, 2], ["two", 1, 2, 2]],
  ]);
  assertEquals(listStructure(w.state.doc).map((r) => r.start), [
    listStructure(w.state.doc)[0].items[0].pos,
    listStructure(w.state.doc)[1].items[0].pos,
  ]);
});
