/**
 * Editor View (arc42 chapter 5, ADR-004): renders the view model with ProseMirror.
 * Text reaches the page only as text nodes (REQ-043). Only paragraphs hold editable text; the
 * transaction guard in editing.ts keeps everything else unchanged.
 */
import { type Node as PMNode, Schema } from "prosemirror-model";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { editingPlugins } from "./editing.ts";
import type { MessageId } from "./messages.ts";
import type { ViewBlock } from "./view-model.ts";

export const schema = new Schema({
  nodes: {
    doc: { content: "block*" },
    text: {},
    title: {
      group: "block",
      atom: true,
      attrs: { text: {} },
      toDOM: (node) => ["h1", { class: "doc-title", contenteditable: "false" }, node.attrs.text],
    },
    heading: {
      group: "block",
      atom: true,
      attrs: { level: { default: 1 }, text: {} },
      toDOM: (node) => [
        `h${Math.min(node.attrs.level + 1, 6)}`,
        { contenteditable: "false" },
        node.attrs.text,
      ],
    },
    paragraph: {
      group: "block",
      attrs: { blockId: {} },
      content: "text*",
      marks: "",
      toDOM: (node) => ["p", { class: "editable", "data-block": String(node.attrs.blockId) }, 0],
    },
    readonly: {
      group: "block",
      atom: true,
      attrs: { blockId: {}, source: {} },
      toDOM: (node) => [
        "div",
        { class: "readonly", "data-block": String(node.attrs.blockId), contenteditable: "false" },
        ["span", { class: "readonly-label" }, "not editable yet"],
        ["pre", node.attrs.source],
      ],
    },
  },
  marks: {},
});

export function toProseMirror(blocks: ViewBlock[]): PMNode {
  const text = (s: string) => (s === "" ? [] : [schema.text(s)]);
  return schema.node(
    "doc",
    null,
    blocks.map((b) => {
      switch (b.type) {
        case "title":
          return schema.node("title", { text: b.text });
        case "heading":
          return schema.node("heading", { level: b.level, text: b.text });
        case "paragraph":
          return schema.node("paragraph", { blockId: b.id }, text(b.text));
        case "readonly":
          return schema.node("readonly", { blockId: b.id, source: b.source });
      }
    }),
  );
}

export interface EditorCallbacks {
  onHint(hint: MessageId): void;
  /** Called after every accepted change with the text of each paragraph, by block id. */
  onTextChange(texts: Map<number, string>): void;
}

export function mountEditor(
  place: HTMLElement,
  blocks: ViewBlock[],
  cb: EditorCallbacks,
): EditorView {
  const view: EditorView = new EditorView(place, {
    state: EditorState.create({
      doc: toProseMirror(blocks),
      plugins: editingPlugins({ onHint: cb.onHint }),
    }),
    dispatchTransaction(tr) {
      const next = view.state.apply(tr);
      // A transaction the guard rejected leaves the document object unchanged.
      const changed = next.doc !== view.state.doc;
      view.updateState(next);
      if (changed) cb.onTextChange(paragraphTexts(next.doc));
    },
  });
  return view;
}

export function paragraphTexts(doc: PMNode): Map<number, string> {
  const texts = new Map<number, string>();
  doc.forEach((n) => n.type.name === "paragraph" && texts.set(n.attrs.blockId, n.textContent));
  return texts;
}
