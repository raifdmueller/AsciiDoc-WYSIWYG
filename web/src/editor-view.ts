/**
 * Editor View (arc42 chapter 5, ADR-004, ADR-008): renders the view model with ProseMirror.
 * Document content reaches the page only as text nodes and as attributes set through the DOM API
 * (REQ-043, REQ-087). A link is styled text with its target as tooltip, never an element that
 * navigates (REQ-081). Only paragraphs hold editable content; the transaction guard in editing.ts
 * keeps everything else unchanged.
 */
import { type Mark, type Node as PMNode, Schema } from "prosemirror-model";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { editingPlugins } from "./editing.ts";
import type { MessageId } from "./messages.ts";
import { type Marks, normaliseRuns, type Run } from "./model/inline.ts";
import type { ViewBlock } from "./view-model.ts";

/** REQ-061: the tooltip of an inline atom. */
export const ATOM_TOOLTIP = "This part cannot be edited yet.";

const linkSpec = (inclusive: boolean) => ({
  attrs: { target: {} },
  inclusive,
  // REQ-081: a span, not `a[href]`; the target is a text attribute (REQ-087).
  toDOM: (mark: Mark) => ["span", { class: "link", title: mark.attrs.target }, 0] as const,
});

export const schema = new Schema({
  nodes: {
    doc: { content: "block*" },
    text: { group: "inline" },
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
      content: "inline*",
      marks: "_",
      toDOM: (node) => ["p", { class: "editable", "data-block": String(node.attrs.blockId) }, 0],
    },
    /** BR-23, REQ-061: shown with its source, read-only, deleted as a whole. */
    atom: {
      group: "inline",
      inline: true,
      atom: true,
      selectable: true,
      draggable: false,
      attrs: { source: {} },
      toDOM: (node) => [
        "span",
        { class: "atom", contenteditable: "false", title: ATOM_TOOLTIP },
        node.attrs.source,
      ],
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
  marks: {
    strong: { toDOM: () => ["strong", 0], parseDOM: [{ tag: "strong" }] },
    emphasis: { toDOM: () => ["em", 0], parseDOM: [{ tag: "em" }] },
    monospace: { toDOM: () => ["code", 0], parseDOM: [{ tag: "code" }] },
    /** Typing at the end of link text extends it (format-text.feature). */
    link: linkSpec(true),
    /** A bare URL is its own text: typing after it does not extend it. */
    url: linkSpec(false),
  },
});

function toMarks(run: Run): Mark[] {
  const m = run.marks;
  const marks: Mark[] = [];
  if (m.strong) marks.push(schema.marks.strong.create());
  if (m.emphasis) marks.push(schema.marks.emphasis.create());
  if (m.monospace) marks.push(schema.marks.monospace.create());
  if (m.link !== undefined) {
    const bare = "text" in run && run.text === m.link;
    marks.push(schema.marks[bare ? "url" : "link"].create({ target: m.link }));
  }
  return marks;
}

function fromMarks(marks: readonly Mark[]): Marks {
  const m: { strong?: true; emphasis?: true; monospace?: true; link?: string } = {};
  for (const mark of marks) {
    const name = mark.type.name;
    if (name === "strong" || name === "emphasis" || name === "monospace") m[name] = true;
    else m.link = mark.attrs.target;
  }
  return m;
}

function inlineNodes(runs: readonly Run[]): PMNode[] {
  return runs.flatMap((r) => {
    if ("atom" in r) return [schema.node("atom", { source: r.atom }, undefined, toMarks(r))];
    return r.text === "" ? [] : [schema.text(r.text, toMarks(r))];
  });
}

/** The runs of a paragraph node (ADR-008: no ProseMirror type leaves the Editor View). */
export function paragraphRuns(node: PMNode): Run[] {
  const runs: Run[] = [];
  node.forEach((child) => {
    const marks = fromMarks(child.marks);
    if (child.type.name === "atom") runs.push({ atom: child.attrs.source, marks });
    else if (child.isText) runs.push({ text: child.text!, marks });
  });
  return normaliseRuns(runs);
}

export function toProseMirror(blocks: ViewBlock[]): PMNode {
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
          return schema.node("paragraph", { blockId: b.id }, inlineNodes(b.runs));
        case "readonly":
          return schema.node("readonly", { blockId: b.id, source: b.source });
      }
    }),
  );
}

export interface EditorCallbacks {
  onHint(hint: MessageId): void;
  /**
   * Called for every change with the content of each paragraph, by block id. False refuses the
   * change: the editor shows the document as before and hint M-19 (REQ-075).
   */
  onContentChange(contents: Map<number, Run[]>): boolean;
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
      const previous = view.state;
      const next = previous.apply(tr);
      // A transaction the guard rejected leaves the document object unchanged.
      const changed = next.doc !== previous.doc;
      view.updateState(next);
      if (changed && !cb.onContentChange(changedContents(previous.doc, next.doc))) {
        // The browser may already show the change: draw it, then go back to the state before.
        view.updateState(previous);
        cb.onHint("M-19");
      }
    },
  });
  return view;
}

/**
 * REQ-082: the contents of the paragraphs a transaction changed. ProseMirror keeps the node of an
 * unchanged block, so comparing nodes finds them without reading every paragraph.
 */
export function changedContents(before: PMNode, after: PMNode): Map<number, Run[]> {
  if (before.childCount !== after.childCount) return paragraphContents(after);
  const contents = new Map<number, Run[]>();
  after.forEach((n, _, i) => {
    if (n !== before.child(i) && n.type.name === "paragraph") {
      contents.set(n.attrs.blockId, paragraphRuns(n));
    }
  });
  return contents;
}

export function paragraphContents(doc: PMNode): Map<number, Run[]> {
  const contents = new Map<number, Run[]>();
  doc.forEach((n) =>
    n.type.name === "paragraph" && contents.set(n.attrs.blockId, paragraphRuns(n))
  );
  return contents;
}
