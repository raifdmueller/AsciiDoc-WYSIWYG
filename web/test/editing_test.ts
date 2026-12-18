// UC-03, REQ-048 to REQ-053, REQ-061, REQ-083, BR-17, BR-28, ADR-004: the transaction guard and
// key handling, tested on the ProseMirror state (no DOM).
import { assert, assertEquals } from "@std/assert";
import { GapCursor } from "prosemirror-gapcursor";
import { closeHistory, undo } from "prosemirror-history";
import type { Node as PMNode } from "prosemirror-model";
import { EditorState, NodeSelection, TextSelection, type Transaction } from "prosemirror-state";
import {
  deleteAtom,
  editingPlugins,
  gapAllowed,
  joinParagraphs,
  PASTE_MAX_BYTES,
  PASTE_MAX_LINES,
  pastedLines,
  pasteText,
  pasteTooLarge,
  UNDO_DEPTH,
} from "../src/editing.ts";
import { selectionEditable } from "../src/editor-nodes.ts";
import { schema, toProseMirror } from "../src/editor-view.ts";
import type { ViewBlock } from "../src/view-model.ts";
import { para, textRuns } from "./runs.ts";

const DOC: ViewBlock[] = [
  { type: "title", id: 0, text: "Guide", attached: true },
  para(1, "First paragraph."),
  { type: "readonly", id: 2, source: "----\ncode\n----" },
  para(3, "Second paragraph."),
];
/** Two neighbouring paragraphs, then one behind a hidden block. */
const NEIGHBOURS: ViewBlock[] = [
  para(0, "One paragraph"),
  para(1, "Two."),
  { type: "hidden", id: 2 },
  para(3, "Three."),
];

function setup(blocks: readonly ViewBlock[] = DOC) {
  const hints: string[] = [];
  const doc = toProseMirror([...blocks]);
  let state = EditorState.create({
    doc,
    plugins: editingPlugins({ onHint: (h) => hints.push(h), nextKey: blocks.length }),
  });
  const plugins = state.plugins;
  const apply = (tr: Transaction) => (state = state.apply(tr));
  const pos = (text: string, offset = 0) => {
    let found = -1;
    state.doc.descendants((n, p) => {
      if (n.isText && found < 0 && n.text!.includes(text)) {
        found = p + n.text!.indexOf(text) + offset;
      }
    });
    assert(found >= 0, text);
    return found;
  };
  const texts = () => {
    const t: string[] = [];
    state.doc.forEach((n) => n.type.name === "paragraph" && t.push(n.textContent));
    return t;
  };
  return {
    get state() {
      return state;
    },
    apply,
    pos,
    texts,
    hints,
    /** The editor key of every top-level node. */
    keys: () => {
      const k: number[] = [];
      state.doc.forEach((n: PMNode) => k.push(n.attrs.blockId));
      return k;
    },
    start: (index: number) => {
      let start = 0;
      for (let i = 0; i < index; i++) start += state.doc.child(i).nodeSize;
      return start;
    },
    at: (p: number) => apply(state.tr.setSelection(TextSelection.create(state.doc, p))),
    /** Runs the editor's own command for `name`, as the keymap would. */
    key: (name: string) => {
      for (const plugin of plugins) {
        const handled = plugin.props.handleKeyDown?.call(
          plugin,
          { state, dispatch: apply } as never,
          {
            key: name,
            keyCode: 0,
            shiftKey: false,
            altKey: false,
            ctrlKey: false,
            metaKey: false,
          } as KeyboardEvent,
        );
        if (handled) return true;
      }
      return false;
    },
  };
}

Deno.test("REQ-010: typing inside a paragraph changes its text", () => {
  const e = setup();
  const end = e.pos("First paragraph.", "First paragraph.".length);
  e.apply(e.state.tr.insertText(" More.", end));
  assertEquals(e.texts(), ["First paragraph. More.", "Second paragraph."]);
  assertEquals(e.hints, []);
});

Deno.test("REQ-050: a change across a read-only block is rejected with M-05", () => {
  const e = setup();
  const before = e.state.doc;
  const tr = e.state.tr.insertText("x", e.pos("First"), e.pos("Second"));
  assertEquals(e.state.applyTransaction(tr).state.doc.eq(before), true);
  assertEquals(e.hints, ["M-05"]);
});

Deno.test("REQ-050: changing a read-only block or the title is rejected with M-05", () => {
  for (const index of [0, 2]) {
    const e = setup();
    const start = e.start(index);
    const node = e.state.doc.child(index);
    const tr = e.state.tr.delete(start, start + node.nodeSize);
    assertEquals(e.state.applyTransaction(tr).state.doc.eq(e.state.doc), true);
    assertEquals(e.hints, ["M-05"]);
  }
});

Deno.test("BR-17: a read-only block that changes or a fixed block that appears is rejected", () => {
  const e = setup();
  const changed = e.state.tr.setNodeAttribute(e.start(2), "source", "----\nother\n----");
  assertEquals(e.state.applyTransaction(changed).state.doc.eq(e.state.doc), true);
  const extra = e.state.tr.insert(e.start(3), schema.node("hidden", { blockId: 9 }));
  assertEquals(e.state.applyTransaction(extra).state.doc.eq(e.state.doc), true);
  assertEquals(e.hints, ["M-05", "M-05"]);
});

Deno.test("REQ-050: an edit across neighbouring paragraphs joins the remaining parts", () => {
  const e = setup(NEIGHBOURS);
  e.apply(e.state.tr.insertText("x", e.pos("paragraph", 3), e.pos("Two", 1)));
  assertEquals(e.texts(), ["One parxwo.", "Three."]);
  assertEquals(e.hints, []);
});

Deno.test("BR-17: a hidden block between paragraphs is kept like a read-only one", () => {
  const e = setup(NEIGHBOURS);
  const tr = e.state.tr.insertText("x", e.pos("Two", 1), e.pos("Three", 1));
  assertEquals(e.state.applyTransaction(tr).state.doc.eq(e.state.doc), true);
  assertEquals(e.hints, ["M-05"]);
});

Deno.test("REQ-048, BR-16: Enter splits a paragraph at the cursor and drops the whitespace there", () => {
  const e = setup();
  e.at(e.pos("First", 5));
  assert(e.key("Enter"));
  assertEquals(e.texts(), ["First", "paragraph.", "Second paragraph."]);
  // The part after the cursor gets a key of its own.
  assertEquals(e.keys(), [0, 1, 4, 2, 3]);
  assertEquals(e.state.selection.$from.parent.textContent, "paragraph.");
  assertEquals(e.state.selection.$from.parentOffset, 0);
});

Deno.test("REQ-048: Enter at the end of a paragraph creates an empty paragraph after it", () => {
  const e = setup();
  e.at(e.pos("Second paragraph.", 17));
  assert(e.key("Enter"));
  assertEquals(e.texts(), ["First paragraph.", "Second paragraph.", ""]);
  assertEquals(e.state.selection.$from.parent.content.size, 0);
});

Deno.test("REQ-048: Enter at the start of a paragraph inserts an empty paragraph before it", () => {
  const e = setup();
  e.at(e.pos("Second"));
  assert(e.key("Enter"));
  assertEquals(e.texts(), ["First paragraph.", "", "Second paragraph."]);
  assertEquals(e.keys(), [0, 1, 2, 4, 3]);
  assertEquals(e.state.selection.$from.parent.textContent, "Second paragraph.");
});

/** An admonition paragraph between a title and a paragraph (C-15). */
const NOTE: ViewBlock[] = [
  { type: "title", id: 0, text: "Guide", attached: true },
  { type: "admonition", id: 1, label: "NOTE", runs: textRuns("Remember this.") },
  para(2, "After."),
];
const kinds = (state: EditorState) => {
  const k: string[] = [];
  state.doc.forEach((n) => k.push(`${n.type.name}:${n.textContent}`));
  return k;
};

Deno.test("REQ-095: Enter at the end of an admonition paragraph starts a normal paragraph", () => {
  const e = setup(NOTE);
  e.at(e.pos("Remember this.", 14));
  assert(e.key("Enter"));
  assertEquals(kinds(e.state), [
    "title:",
    "admonition:Remember this.",
    "paragraph:",
    "paragraph:After.",
  ]);
  assertEquals(e.state.selection.$from.parent.type.name, "paragraph");
});

Deno.test("REQ-095: Enter inside an admonition paragraph keeps the note and moves the rest out", () => {
  const e = setup(NOTE);
  e.at(e.pos("Remember", 8));
  assert(e.key("Enter"));
  assertEquals(kinds(e.state), [
    "title:",
    "admonition:Remember",
    "paragraph:this.",
    "paragraph:After.",
  ]);
  assertEquals(e.state.doc.child(1).attrs.label, "NOTE");
});

Deno.test("REQ-095: Enter in an empty admonition paragraph turns it into a normal paragraph", () => {
  const e = setup([
    { type: "title", id: 0, text: "Guide", attached: true },
    { type: "admonition", id: 1, label: "TIP", runs: [] },
    para(2, "After."),
  ]);
  e.at(e.start(1) + 1);
  assert(e.key("Enter"));
  assertEquals(kinds(e.state), ["title:", "paragraph:", "paragraph:After."]);
  assertEquals(e.keys(), [0, 1, 2]);
  assertEquals(e.state.selection.$from.parent.type.name, "paragraph");
});

Deno.test("REQ-048, REQ-095: Enter at the start of an admonition paragraph inserts a paragraph before it", () => {
  const e = setup(NOTE);
  e.at(e.pos("Remember"));
  assert(e.key("Enter"));
  assertEquals(kinds(e.state), [
    "title:",
    "paragraph:",
    "admonition:Remember this.",
    "paragraph:After.",
  ]);
});

Deno.test("REQ-050: Enter on a selection across a read-only block changes nothing", () => {
  const e = setup();
  e.apply(
    e.state.tr.setSelection(TextSelection.create(e.state.doc, e.pos("First"), e.pos("Second"))),
  );
  const before = e.state.doc;
  assert(e.key("Enter"));
  assertEquals(e.state.doc.eq(before), true);
  assertEquals(e.hints, ["M-05"]);
});

Deno.test("REQ-049: Backspace at the start of a paragraph joins it with one space", () => {
  const e = setup(NEIGHBOURS);
  e.at(e.pos("Two"));
  assert(e.key("Backspace"));
  assertEquals(e.texts(), ["One paragraph Two.", "Three."]);
  assertEquals(e.keys(), [0, 2, 3]);
  assertEquals(e.state.selection.from, e.pos("One paragraph", 13));
});

Deno.test("REQ-049: Delete at the end of a paragraph joins the next one into it", () => {
  const e = setup(NEIGHBOURS);
  e.at(e.pos("One paragraph", 13));
  assert(e.key("Delete"));
  assertEquals(e.texts(), ["One paragraph Two.", "Three."]);
  assertEquals(e.keys(), [0, 2, 3]);
});

Deno.test("REQ-049: a join with an empty paragraph adds no space", () => {
  const e = setup(NEIGHBOURS);
  e.at(e.pos("One paragraph", 13));
  e.key("Enter");
  assert(e.key("Backspace"));
  assertEquals(e.texts(), ["One paragraph", "Two.", "Three."]);
  e.at(e.pos("Two."));
  e.key("Enter");
  assert(e.key("Backspace"));
  assertEquals(e.texts(), ["One paragraph", "Two.", "Three."]);
});

Deno.test("REQ-049: a join next to whitespace adds no second space", () => {
  const e = setup([para(0, "One"), para(1, "Two.")]);
  e.apply(e.state.tr.insertText(" ", e.pos("One", 3)));
  e.at(e.pos("Two."));
  assert(e.key("Backspace"));
  assertEquals(e.texts(), ["One Two."]);
});

Deno.test("BR-16: a split after a space drops the space from the first part", () => {
  const e = setup();
  e.at(e.pos("paragraph."));
  assert(e.key("Enter"));
  assertEquals(e.texts(), ["First", "paragraph.", "Second paragraph."]);
});

Deno.test("REQ-049, BR-17: Backspace after a read-only or hidden block changes nothing", () => {
  for (const [doc, text] of [[undefined, "Second"], [NEIGHBOURS, "Three"]] as const) {
    const e = setup(doc);
    e.at(e.pos(text));
    const before = e.state.doc;
    assert(e.key("Backspace"));
    assertEquals(e.state.doc.eq(before), true);
    assertEquals(e.hints, []);
  }
});

Deno.test("REQ-049: inside a paragraph Backspace and Delete stay ordinary", () => {
  const e = setup();
  e.at(e.pos("First", 3));
  assertEquals(joinParagraphs("backward")(e.state), false);
  assertEquals(joinParagraphs("forward")(e.state), false);
});

Deno.test("BR-20: typed text is text without marks; markup characters stay characters", () => {
  const e = setup();
  e.apply(e.state.tr.insertText(" *not bold*", e.pos("First paragraph.", 16)));
  const p = e.state.doc.child(1);
  assertEquals(p.textContent, "First paragraph. *not bold*");
  p.forEach((n) => assertEquals(n.marks, []));
});

Deno.test("UC-01 4e: undo restores the loaded text", () => {
  const e = setup();
  e.apply(e.state.tr.insertText("x", e.pos("First")));
  assertEquals(e.texts()[0], "xFirst paragraph.");
  assert(undo(e.state, (tr) => e.apply(tr)));
  assertEquals(e.texts()[0], "First paragraph.");
});

Deno.test("REQ-050: typing is possible in paragraphs that no other block separates", () => {
  const e = setup(NEIGHBOURS);
  const select = (from: number, to: number) =>
    selectionEditable(
      e.state.apply(e.state.tr.setSelection(TextSelection.create(e.state.doc, from, to))),
    );
  assert(select(e.pos("One", 1), e.pos("One", 3)));
  assert(select(e.pos("One"), e.pos("Two", 2)));
  assertEquals(select(e.pos("One"), e.pos("Three")), false);
  const node = NodeSelection.create(e.state.doc, e.start(0));
  assertEquals(selectionEditable(e.state.apply(e.state.tr.setSelection(node))), false);
});

Deno.test("structure-text.feature: Undo keeps the last 200 edits (state)", () => {
  const e = setup();
  for (let i = 0; i < 221; i++) {
    e.apply(closeHistory(e.state.tr.insertText("x", e.pos("First"))));
  }
  let undone = 0;
  while (undo(e.state, (tr) => e.apply(tr))) undone++;
  assertEquals(undone, UNDO_DEPTH);
  assertEquals(e.texts()[0], "x".repeat(21) + "First paragraph.");
});

Deno.test("REQ-052, BR-13: pasted line breaks of every kind split lines; control characters vanish", () => {
  assertEquals(pastedLines("a\r\nb\rc\nd"), ["a", "b", "c", "d"]);
  assertEquals(pastedLines("a\u000bb\u000cc\u0085d\u2028e\u2029f"), ["a", "b", "c", "d", "e", "f"]);
  assertEquals(pastedLines("x\u0000y\u0007z\u007f"), ["xyz"]);
  assertEquals(pastedLines("l\u202eeft\u2066i\u200fs"), ["leftis"]);
  assertEquals(pastedLines("tab\tstays"), ["tab\tstays"]);
});

Deno.test("REQ-052: further non-empty lines become paragraphs; the rest follows the last line", () => {
  const e = setup();
  e.at(e.pos("First", 5));
  e.apply(pasteText(e.state, "A\n\nB\nC")!);
  assertEquals(e.texts(), ["FirstA", "B", "C paragraph.", "Second paragraph."]);
  assertEquals(e.keys(), [0, 1, 4, 5, 2, 3]);
  e.at(e.pos("Second paragraph.", 17));
  e.apply(pasteText(e.state, "\n*one*\n\n== two")!);
  assertEquals(e.texts().slice(3), ["Second paragraph.", "*one*", "== two"]);
});

Deno.test("REQ-052: one pasted line stays in the paragraph", () => {
  const e = setup();
  e.at(e.pos("First", 5));
  e.apply(pasteText(e.state, "X\n\n")!);
  assertEquals(e.texts(), ["FirstX paragraph.", "Second paragraph."]);
  assertEquals(pasteText(e.state, "\n\n"), null);
});

Deno.test("REQ-052: in link text, pasted lines are joined with spaces", () => {
  const link = schema.marks.link.create({ target: "https://example.org" });
  const doc = schema.node("doc", null, [
    schema.node("paragraph", { blockId: 0 }, [schema.text("see "), schema.text("here", [link])]),
  ]);
  let state = EditorState.create({ doc });
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 7)));
  state = state.apply(pasteText(state, "a\nb")!);
  assertEquals(state.doc.childCount, 1);
  assertEquals(state.doc.child(0).textContent, "see hea bre");
});

Deno.test("REQ-083: a paste over 5,000 lines or 1 MiB is refused", () => {
  const lines = (n: number) => Array.from({ length: n }, () => "x").join("\n");
  assertEquals(pasteTooLarge(lines(PASTE_MAX_LINES)), false);
  assertEquals(pasteTooLarge(lines(PASTE_MAX_LINES) + "\n"), false);
  assertEquals(pasteTooLarge(lines(PASTE_MAX_LINES + 1)), true);
  assertEquals(pasteTooLarge("x".repeat(PASTE_MAX_BYTES)), false);
  assertEquals(pasteTooLarge("x".repeat(PASTE_MAX_BYTES + 1)), true);
  assertEquals(pasteTooLarge("\u00e4".repeat(PASTE_MAX_BYTES / 2 + 1)), true);
});

Deno.test("REQ-051: a new paragraph goes after hidden blocks, never before an attached block", () => {
  const doc = toProseMirror([
    { type: "title", id: 0, text: "T", attached: true },
    { type: "readonly", id: 1, source: "----\na\n----" },
    { type: "hidden", id: 2 },
    { type: "readonly", id: 3, source: "----\nb\n----" },
    { type: "readonly", id: 4, source: "[source]\n----\nc\n----", attached: true },
  ]);
  const gaps: number[] = [];
  let pos = 0;
  doc.forEach((n, _, i) => {
    if (gapAllowed(doc, pos)) gaps.push(i);
    pos += n.nodeSize;
  });
  if (gapAllowed(doc, pos)) gaps.push(doc.childCount);
  // Before the title: no; before the hidden block: no; after it: yes; before the attached: no.
  assertEquals(gaps, [1, 3, 5]);
});

/** The indices before which `doc` offers a place to type (REQ-051). */
function gapsOf(doc: PMNode): number[] {
  const gaps: number[] = [];
  let pos = 0;
  doc.forEach((n, _, i) => {
    if (gapAllowed(doc, pos)) gaps.push(i);
    pos += n.nodeSize;
  });
  if (gapAllowed(doc, pos)) gaps.push(doc.childCount);
  return gaps;
}

Deno.test("REQ-132: no place to type between blocks of one list", () => {
  // fixes-r2.feature: an item, a block attached to it, and the next item of the same list.
  const doc = toProseMirror([
    { type: "readonly", id: 0, source: ". Step one\n+" },
    { type: "readonly", id: 1, source: "--\ninside\n--", attached: true },
    { type: "readonly", id: 2, source: ". Step two" },
    { type: "readonly", id: 3, source: "----\ncode\n----" },
  ]);
  // Before "Step two": no, Asciidoctor is still in the list; before the code block: yes.
  assertEquals(gapsOf(doc), [0, 3, 4]);
});

Deno.test("REQ-132: blocks that touch keep a list open, hidden ones too; a blank line ends it", () => {
  const doc = toProseMirror([
    { type: "item", id: 0, list: "bulleted", level: 1, runs: textRuns("one") },
    { type: "readonly", id: 1, source: "----\ncode\n----", attached: true },
    { type: "hidden", id: 2, attached: true },
    { type: "readonly", id: 3, source: "* [x] task" },
    { type: "hidden", id: 4, separator: true },
    { type: "readonly", id: 5, source: "* [ ] other list" },
  ]);
  // After the touching comment (index 3): still the list; after the separator (index 5): a new list.
  assertEquals(gapsOf(doc), [0, 5, 6]);
  const ended = toProseMirror([
    { type: "item", id: 0, list: "numbered", level: 1, runs: textRuns("one") },
    { type: "hidden", id: 1 },
    { type: "readonly", id: 2, source: ". two" },
    { type: "readonly", id: 3, source: "----\ncode\n----" },
    { type: "readonly", id: 4, source: ". three" },
  ]);
  // A comment or a block after a blank line has ended the list already.
  assertEquals(gapsOf(ended), [0, 2, 3, 4, 5]);
});

Deno.test("REQ-051: a gap cursor at a forbidden place moves on to the next shown block", () => {
  const doc = toProseMirror([
    { type: "readonly", id: 0, source: "a" },
    { type: "hidden", id: 1 },
    { type: "readonly", id: 2, source: "b" },
  ]);
  let state = EditorState.create({
    doc,
    plugins: editingPlugins({ onHint: () => {}, nextKey: 3 }),
  });
  const beforeHidden = doc.child(0).nodeSize;
  state = state.apply(state.tr.setSelection(new GapCursor(state.doc.resolve(beforeHidden))));
  assert(state.selection instanceof NodeSelection);
  assertEquals(state.selection.from, beforeHidden + doc.child(1).nodeSize);
});

function withAtom() {
  const doc = toProseMirror([{
    type: "paragraph",
    id: 1,
    runs: [{ text: "see ", marks: {} }, { atom: "<<intro>>", marks: {} }, {
      text: " and",
      marks: {},
    }],
  }]);
  let state = EditorState.create({
    doc,
    plugins: editingPlugins({ onHint: () => {}, nextKey: 2 }),
  });
  const atomAt = 1 + "see ".length;
  const at = (
    pos: number,
  ) => (state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos))));
  const run = (cmd: ReturnType<typeof deleteAtom>) => cmd(state, (tr) => (state = state.apply(tr)));
  return {
    at,
    run,
    atomAt,
    get state() {
      return state;
    },
  };
}

Deno.test("REQ-061: Backspace directly after an inline atom removes it whole", () => {
  const e = withAtom();
  e.at(e.atomAt + 1);
  assert(e.run(deleteAtom("backward")));
  assertEquals(e.state.doc.child(0).textContent, "see  and");
  assertEquals(e.state.doc.child(0).childCount, 1);
});

Deno.test("REQ-061: Delete directly before an inline atom removes it whole", () => {
  const e = withAtom();
  e.at(e.atomAt);
  assert(e.run(deleteAtom("forward")));
  assertEquals(e.state.doc.child(0).textContent, "see  and");
});

Deno.test("REQ-061: away from an atom, Backspace and Delete stay ordinary", () => {
  const e = withAtom();
  e.at(e.atomAt - 1);
  assertEquals(e.run(deleteAtom("backward")), false);
  assertEquals(e.run(deleteAtom("forward")), false);
});

Deno.test("REQ-061: pasting onto a selected atom is refused", () => {
  const e = withAtom();
  const hints: string[] = [];
  let state = e.state.apply(e.state.tr.setSelection(NodeSelection.create(e.state.doc, e.atomAt)));
  state = EditorState.create({
    doc: state.doc,
    selection: state.selection,
    plugins: editingPlugins({ onHint: (h) => hints.push(h), nextKey: 2 }),
  });
  const event = { preventDefault() {}, clipboardData: { getData: () => "x" } };
  const view = { state, dispatch: (tr: Transaction) => (state = state.apply(tr)) };
  assert(
    state.plugins.some((p) =>
      p.props.handleDOMEvents?.paste?.call(p, view as never, event as never)
    ),
  );
  assertEquals(state.doc.child(0).childCount, 3);
  assertEquals(hints, ["M-05"]);
});

Deno.test("REQ-061: a selected atom is not a place to type", () => {
  const e = withAtom();
  const state = e.state.apply(e.state.tr.setSelection(NodeSelection.create(e.state.doc, e.atomAt)));
  assertEquals(selectionEditable(state), false);
});
