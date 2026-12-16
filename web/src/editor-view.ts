/**
 * Editor View (arc42 chapter 5, ADR-004): renders the view model with ProseMirror.
 * Text reaches the page only as text nodes (REQ-043). Editing follows in #6 with the transaction guard.
 */
import { type Node as PMNode, Schema } from "prosemirror-model";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import type { ViewBlock } from "./view-model.ts";

export const schema = new Schema({
  nodes: {
    doc: { content: "block*" },
    text: {},
    title: {
      group: "block",
      content: "text*",
      toDOM: () => ["h1", { class: "doc-title" }, 0],
    },
    heading: {
      group: "block",
      attrs: { level: { default: 1 } },
      content: "text*",
      toDOM: (node) => [`h${Math.min(node.attrs.level + 1, 6)}`, 0],
    },
    paragraph: {
      group: "block",
      attrs: { blockId: {} },
      content: "text*",
      toDOM: (node) => ["p", { class: "editable", "data-block": String(node.attrs.blockId) }, 0],
    },
    readonly: {
      group: "block",
      atom: true,
      selectable: false,
      attrs: { blockId: {}, source: {} },
      toDOM: (node) => [
        "div",
        { class: "readonly", "data-block": String(node.attrs.blockId) },
        ["span", { class: "readonly-label" }, "not editable yet"],
        ["pre", node.attrs.source],
      ],
    },
  },
});

export function toProseMirror(blocks: ViewBlock[]): PMNode {
  const text = (s: string) => (s === "" ? [] : [schema.text(s)]);
  return schema.node(
    "doc",
    null,
    blocks.map((b) => {
      switch (b.type) {
        case "title":
          return schema.node("title", null, text(b.text));
        case "heading":
          return schema.node("heading", { level: b.level }, text(b.text));
        case "paragraph":
          return schema.node("paragraph", { blockId: b.id }, text(b.text));
        case "readonly":
          return schema.node("readonly", { blockId: b.id, source: b.source });
      }
    }),
  );
}

export function mountEditor(place: HTMLElement, blocks: ViewBlock[]): EditorView {
  return new EditorView(place, {
    state: EditorState.create({ doc: toProseMirror(blocks) }),
    editable: () => false,
  });
}
