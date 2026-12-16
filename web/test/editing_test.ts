// UC-01 step 4, REQ-004 to REQ-009, REQ-044, ADR-004: the transaction guard and key handling,
// tested on the ProseMirror state (no DOM).
import { assert, assertEquals } from "@std/assert";
import { undo } from "prosemirror-history";
import { EditorState, NodeSelection, TextSelection, type Transaction } from "prosemirror-state";
import {
  deleteAtom,
  editingPlugins,
  guardBoundaryKey,
  pastedText,
  refuseEnter,
  selectionInOneParagraph,
} from "../src/editing.ts";
import { toProseMirror } from "../src/editor-view.ts";
import { para } from "./runs.ts";

function setup() {
  const hints: string[] = [];
  const doc = toProseMirror([
    { type: "title", text: "Guide" },
    para(1, "First paragraph."),
    { type: "readonly", id: 2, source: "----\ncode\n----" },
    para(3, "Second paragraph."),
  ]);
  let state = EditorState.create({
    doc,
    plugins: editingPlugins({ onHint: (h) => hints.push(h) }),
  });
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
    set: (s: EditorState) => (state = s),
  };
}

Deno.test("REQ-010: typing inside a paragraph changes its text", () => {
  const e = setup();
  const end = e.pos("First paragraph.", "First paragraph.".length);
  e.apply(e.state.tr.insertText(" More.", end));
  assertEquals(e.texts(), ["First paragraph. More.", "Second paragraph."]);
  assertEquals(e.hints, []);
});

Deno.test("REQ-004: a change across several blocks is rejected with M-05", () => {
  const e = setup();
  const before = e.state.doc;
  const from = e.pos("First");
  const to = e.pos("Second");
  const tr = e.state.tr.insertText("x", from, to);
  const next = e.state.applyTransaction(tr);
  assertEquals(next.state.doc.eq(before), true);
  assertEquals(e.hints, ["M-05"]);
});

Deno.test("REQ-004: changing a read-only block or the title is rejected with M-05", () => {
  for (const index of [0, 2]) {
    const e = setup();
    let start = 0;
    e.state.doc.forEach((_, offset, i) => i === index && (start = offset));
    const node = e.state.doc.child(index);
    const tr = e.state.tr.delete(start, start + node.nodeSize);
    assertEquals(e.state.applyTransaction(tr).state.doc.eq(e.state.doc), true);
    assertEquals(e.hints, ["M-05"]);
  }
});

Deno.test("REQ-005: Enter leaves the text unchanged and shows M-06", () => {
  const e = setup();
  e.set(
    e.state.apply(e.state.tr.setSelection(TextSelection.create(e.state.doc, e.pos("First", 5)))),
  );
  const before = e.state.doc;
  assert(refuseEnter((h) => e.hints.push(h))(e.state, (tr) => e.apply(tr)));
  assertEquals(e.state.doc.eq(before), true);
  assertEquals(e.hints, ["M-06"]);
});

Deno.test("REQ-044: Backspace at the start and Delete at the end of a paragraph do nothing", () => {
  const e = setup();
  const start = e.pos("Second");
  e.set(e.state.apply(e.state.tr.setSelection(TextSelection.create(e.state.doc, start))));
  assert(guardBoundaryKey("backward")(e.state));
  const end = e.pos("First paragraph.", "First paragraph.".length);
  e.set(e.state.apply(e.state.tr.setSelection(TextSelection.create(e.state.doc, end))));
  assert(guardBoundaryKey("forward")(e.state));
  assertEquals(e.hints, []);
});

Deno.test("REQ-044: inside a paragraph Backspace and Delete keep working", () => {
  const e = setup();
  e.set(
    e.state.apply(e.state.tr.setSelection(TextSelection.create(e.state.doc, e.pos("First", 3)))),
  );
  assertEquals(guardBoundaryKey("backward")(e.state), false);
  assertEquals(guardBoundaryKey("forward")(e.state), false);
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

Deno.test("REQ-004: only a text selection inside one paragraph allows typing", () => {
  const e = setup();
  const inside = TextSelection.create(e.state.doc, e.pos("First", 1), e.pos("First", 4));
  assert(selectionInOneParagraph(e.state.apply(e.state.tr.setSelection(inside))));
  const across = TextSelection.create(e.state.doc, e.pos("First"), e.pos("Second"));
  assertEquals(selectionInOneParagraph(e.state.apply(e.state.tr.setSelection(across))), false);
  let readonlyStart = 0;
  e.state.doc.forEach((n, offset) => n.type.name === "readonly" && (readonlyStart = offset));
  const node = NodeSelection.create(e.state.doc, readonlyStart);
  assertEquals(selectionInOneParagraph(e.state.apply(e.state.tr.setSelection(node))), false);
});

Deno.test("REQ-008, BR-13: pasted line and page breaks become spaces, control characters vanish", () => {
  assertEquals(pastedText("a\r\nb\rc\nd"), "a b c d");
  assertEquals(pastedText("a \u000b b\u000cc\u0085d\u2028e\u2029f"), "a b c d e f");
  assertEquals(pastedText("x\u0000y\u0007z\u007f"), "xyz");
  assertEquals(pastedText("tab\tstays"), "tab\tstays");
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
  let state = EditorState.create({ doc, plugins: editingPlugins({ onHint: () => {} }) });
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

Deno.test("REQ-061: a selected atom is not a place to type", () => {
  const e = withAtom();
  const state = e.state.apply(e.state.tr.setSelection(NodeSelection.create(e.state.doc, e.atomAt)));
  assertEquals(selectionInOneParagraph(state), false);
});
