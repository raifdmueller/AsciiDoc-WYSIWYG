// REQ-001, REQ-002, REQ-043: the view model becomes a ProseMirror document of text nodes only.
import { assertEquals } from "@std/assert";
import { EditorState } from "prosemirror-state";
import { changedContents, toProseMirror } from "../src/editor-view.ts";
import { para } from "./runs.ts";

Deno.test("REQ-001 REQ-002: every view block becomes one ProseMirror node", () => {
  const doc = toProseMirror([
    { type: "title", text: "Guide" },
    { type: "heading", level: 1, text: "Start" },
    para(3, "Text <b>not bold</b> & more"),
    { type: "readonly", id: 4, source: "* item" },
  ]);
  assertEquals(doc.childCount, 4);
  assertEquals(doc.child(0).type.name, "title");
  assertEquals(doc.child(0).attrs.text, "Guide");
  assertEquals(doc.child(1).attrs.level, 1);
  assertEquals(doc.child(1).attrs.text, "Start");
  assertEquals(doc.child(2).textContent, "Text <b>not bold</b> & more");
  assertEquals(doc.child(2).attrs.blockId, 3);
  assertEquals(doc.child(3).attrs.source, "* item");
});

Deno.test("REQ-082: only paragraphs whose content changed are reported", () => {
  const before = toProseMirror([para(1, "One."), para(2, "Two."), para(3, "Three.")]);
  const second = before.child(1);
  const tr = EditorState.create({ doc: before }).tr.insertText("!", second.nodeSize + 1 + 4);
  const changed = changedContents(before, tr.doc);
  assertEquals([...changed.keys()], [2]);
  assertEquals(changed.get(2), [{ text: "Two.!", marks: {} }]);
  assertEquals(changedContents(before, before).size, 0);
});
