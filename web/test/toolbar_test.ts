// REQ-076, REQ-077, REQ-062: which toolbar controls are enabled and active, from the editor state.
import { assert, assertEquals } from "@std/assert";
import { GapCursor } from "prosemirror-gapcursor";
import { EditorState, TextSelection } from "prosemirror-state";
import { editingPlugins } from "../src/editing.ts";
import { schema, toProseMirror } from "../src/editor-view.ts";
import { CONTROLS, runControl, toolbarState, tooltip } from "../src/toolbar.ts";
import type { ViewBlock } from "../src/view-model.ts";
import { para } from "./runs.ts";

const BOLD: ViewBlock = {
  type: "paragraph",
  id: 0,
  runs: [{ text: "Some ", marks: {} }, { text: "bold", marks: { strong: true } }, {
    text: " words",
    marks: {},
  }],
};
const BLOCKS: ViewBlock[] = [
  BOLD,
  { type: "readonly", id: 1, source: "----\ncode\n----" },
  para(2, "After."),
];

function setup() {
  let state = EditorState.create({
    doc: toProseMirror(BLOCKS),
    plugins: editingPlugins({ onHint: () => {}, nextKey: BLOCKS.length }),
  });
  return {
    get state() {
      return state;
    },
    at(from: number, to = from) {
      state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
    },
    run(id: Parameters<typeof runControl>[0]) {
      return runControl(id, state, (tr) => (state = state.apply(tr)));
    },
    type(text: string) {
      state = state.apply(state.tr.insertText(text));
    },
  };
}

Deno.test("format-text.feature: The toolbar names every control with its shortcut (state)", () => {
  assertEquals(CONTROLS.map((c) => c.label), [
    "Open",
    "Save",
    "Undo",
    "Redo",
    "Style",
    "Bold",
    "Italic",
    "Monospace",
    "Link",
    "Bulleted list",
    "Numbered list",
    "Insert",
    "Box",
    "Code",
    "Table",
  ]);
  const bold = CONTROLS.find((c) => c.id === "bold")!;
  assertEquals(tooltip(bold, false), "Bold (Ctrl+B)");
  assertEquals(tooltip(bold, true), "Bold (Cmd+B)");
  assertEquals(
    tooltip(CONTROLS.find((c) => c.id === "monospace")!, false),
    "Monospace (Ctrl+Shift+M)",
  );
  assertEquals(tooltip(CONTROLS.find((c) => c.id === "bulleted")!, false), "Bulleted list");
  const e = setup();
  e.at(8); // in "bold"
  assertEquals(toolbarState(e.state, false).bold, { enabled: true, active: true });
  assertEquals(toolbarState(e.state, false).italic, { enabled: true, active: false });
  e.at(2);
  assertEquals(toolbarState(e.state, false).bold.active, false);
});

Deno.test("REQ-076: a control is active for a selection only if it applies to all of it", () => {
  const e = setup();
  e.at(6, 10); // "bold"
  assertEquals(toolbarState(e.state, false).bold.active, true);
  e.at(2, 10); // "me bold"
  assertEquals(toolbarState(e.state, false).bold.active, false);
});

Deno.test("format-text.feature: Controls are disabled in read-only parts (state)", () => {
  const e = setup();
  const readonlyAt = e.state.doc.child(0).nodeSize;
  e.at(1);
  const inText = toolbarState(e.state, false);
  e.at(1, readonlyAt + 2);
  const across = toolbarState(e.state, false);
  for (
    const id of ["style", "bold", "italic", "monospace", "link", "bulleted", "numbered"] as const
  ) {
    assert(inText[id].enabled, id);
    assertEquals(across[id].enabled, false, id);
  }
  // Open follows the Session alone (SM-02).
  assertEquals(inText.open.enabled, false);
  assertEquals(toolbarState(e.state, false, true).open.enabled, true);
});

Deno.test("SM-02, UC-06 5e: Open follows the Session, also while the text is read-only", () => {
  const e = setup();
  e.at(1);
  assertEquals(toolbarState(e.state, true, true).open, { enabled: true, active: false });
  assertEquals(toolbarState(e.state, false, false).open, { enabled: false, active: false });
});

Deno.test("REQ-077: while the text is read-only, every control is disabled", () => {
  const e = setup();
  e.at(1);
  e.type("x");
  const state = toolbarState(e.state, true);
  for (const control of CONTROLS) {
    if (control.id !== "save") assertEquals(state[control.id].enabled, false, control.id);
  }
});

Deno.test("REQ-062: Undo and Redo are enabled only when there is something to undo or redo", () => {
  const e = setup();
  e.at(1);
  assertEquals(toolbarState(e.state, false).undo.enabled, false);
  assertEquals(toolbarState(e.state, false).redo.enabled, false);
  e.type("x");
  assertEquals(toolbarState(e.state, false).undo.enabled, true);
  assert(e.run("undo"));
  assertEquals(e.state.doc.child(0).textContent, "Some bold words");
  assertEquals(toolbarState(e.state, false).redo.enabled, true);
  assert(e.run("redo"));
  assertEquals(e.state.doc.child(0).textContent, "xSome bold words");
});

Deno.test("REQ-058: Bold, Italic and Monospace toggle their mark on the selection", () => {
  const e = setup();
  e.at(11, 16); // "words"
  assert(e.run("italic"));
  assertEquals(toolbarState(e.state, false).italic.active, true);
  const words = e.state.doc.child(0).child(3);
  assertEquals(words.text, "words");
  assertEquals(words.marks.map((m) => m.type), [schema.marks.emphasis]);
  assert(e.run("italic"));
  assertEquals(toolbarState(e.state, false).italic.active, false);
});

Deno.test("REQ-076: Bold shows as active for the next characters after it is switched on", () => {
  const e = setup();
  e.at(2);
  assert(e.run("bold"));
  assertEquals(toolbarState(e.state, false).bold.active, true);
  e.type("x");
  assertEquals(e.state.doc.child(0).child(1).marks.map((m) => m.type), [schema.marks.strong]);
});

Deno.test("REQ-076: a selection without text shows no formatting as active", () => {
  let state = EditorState.create({ doc: toProseMirror([para(0, ""), para(1, "")]) });
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1, 3)));
  assertEquals(toolbarState(state, false).bold.active, false);
});

Deno.test("REQ-050: formatting a selection across a read-only block changes nothing", () => {
  const e = setup();
  const before = e.state.doc;
  e.at(2, before.child(0).nodeSize + before.child(1).nodeSize + 3);
  e.run("bold");
  assert(e.state.doc.eq(before));
});

Deno.test("REQ-077: at a gap cursor between blocks, formatting is disabled", () => {
  let state = EditorState.create({
    doc: toProseMirror([{ type: "readonly", id: 0, source: "a" }, {
      type: "readonly",
      id: 1,
      source: "b",
    }]),
  });
  state = state.apply(
    state.tr.setSelection(new GapCursor(state.doc.resolve(state.doc.child(0).nodeSize))),
  );
  assertEquals(toolbarState(state, false).bold.enabled, false);
});
