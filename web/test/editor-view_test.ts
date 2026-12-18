// REQ-001, REQ-002, REQ-043: the view model becomes a ProseMirror document of text nodes only.
import { assertEquals } from "@std/assert";
import { EditorState, TextSelection } from "prosemirror-state";
import { editorSequence, settleChange, toProseMirror } from "../src/editor-view.ts";
import { para, textRuns } from "./runs.ts";

Deno.test("REQ-001 REQ-002: every view block becomes one ProseMirror node", () => {
  const doc = toProseMirror([
    { type: "title", id: 0, text: "Guide", attached: true },
    { type: "heading", id: 1, level: 1, text: "Start" },
    para(3, "Text <b>not bold</b> & more"),
    { type: "readonly", id: 4, source: "* item" },
    { type: "hidden", id: 5 },
  ]);
  assertEquals(doc.childCount, 5);
  assertEquals(doc.child(4).type.name, "hidden");
  assertEquals(doc.child(0).type.name, "title");
  assertEquals(doc.child(0).attrs.text, "Guide");
  assertEquals(doc.child(1).attrs.level, 1);
  assertEquals(doc.child(1).attrs.text, "Start");
  assertEquals(doc.child(2).textContent, "Text <b>not bold</b> & more");
  assertEquals(doc.child(2).attrs.blockId, 3);
  assertEquals(doc.child(3).attrs.source, "* item");
});

Deno.test("ADR-007: the editor document is the final sequence in editor keys", () => {
  const doc = toProseMirror([
    { type: "readonly", id: 0, source: "----" },
    para(1, "One."),
    { type: "hidden", id: 2 },
  ]);
  assertEquals(editorSequence(doc), [
    { fixed: 0 },
    { paragraph: 1, runs: [{ text: "One.", marks: {} }] },
    { fixed: 2 },
  ]);
});

Deno.test("REQ-082: an unchanged paragraph keeps its runs object, a changed one gets new runs", () => {
  const blocks = [para(1, "One."), para(2, "Two.")];
  const before = toProseMirror(blocks);
  const first = editorSequence(before);
  // The runs the view model gave are the runs the Session holds: no keystroke compares them.
  assertEquals(
    (first[0] as { runs: unknown }).runs === (blocks[0] as { runs: unknown }).runs,
    true,
  );
  const tr = EditorState.create({ doc: before }).tr.insertText("!", before.child(0).nodeSize + 5);
  const after = editorSequence(tr.doc);
  assertEquals((after[0] as { runs: unknown }).runs === (first[0] as { runs: unknown }).runs, true);
  assertEquals((after[1] as { runs: unknown }).runs, [{ text: "Two.!", marks: {} }]);
});

Deno.test("REQ-121, REQ-075: a change is kept, refused by the Session, or dropped while read-only", () => {
  const before = EditorState.create({
    doc: toProseMirror([{ type: "paragraph", id: 0, runs: textRuns("Text.") }]),
  });
  const typed = before.apply(before.tr.insertText("X", 1));
  const moved = before.apply(before.tr.setSelection(TextSelection.create(before.doc, 3)));
  const asked: string[] = [];
  const session = (answer: boolean) => (sequence: unknown[]) => {
    asked.push(`${sequence.length}`);
    return answer;
  };
  const yes = () => true;
  const no = () => false;
  assertEquals(settleChange(before, typed, yes, session(true)), { state: typed, hint: null });
  assertEquals(settleChange(before, typed, yes, session(false)), { state: before, hint: "M-19" });
  assertEquals(asked, ["1", "1"]);
  // While read-only the change goes back without a hint, and the Session is not asked.
  assertEquals(settleChange(before, typed, no, session(true)), { state: before, hint: null });
  // A selection change is no document change.
  assertEquals(settleChange(before, moved, no, session(false)), { state: moved, hint: null });
  assertEquals(asked.length, 2);
});
