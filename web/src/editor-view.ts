/**
 * Editor View (arc42 chapter 5, ADR-004, ADR-008): renders the view model with ProseMirror.
 * Document content reaches the page only as text nodes and as attributes set through the DOM API
 * (REQ-043, REQ-087). A link is styled text with its target as tooltip, never an element that
 * navigates (REQ-081). Only paragraphs hold editable content; the transaction guard in editing.ts
 * keeps every other block unchanged and in its place (BR-17). Hidden blocks are invisible nodes, so
 * that the editor document is the final sequence of ADR-007.
 *
 * Every top-level node has a key (`blockId`) that stays with it for the life of the editor, also
 * across saves (BR-28); the Session maps keys to the blocks of the current base. A new paragraph
 * gets a fresh key (editing.ts).
 */
import { type DOMOutputSpec, type Mark, type Node as PMNode, Schema } from "prosemirror-model";
import { EditorState, NodeSelection, type Transaction } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { boxSemantics } from "./boxes.ts";
import { editingPlugins } from "./editing.ts";
import { listSemantics } from "./lists.ts";
import { isCode, isImage, isPicture, isText, textItem } from "./editor-nodes.ts";
import { unusualTarget } from "./link-targets.ts";
import { type PictureSource, pictureViews } from "./pictures.ts";
import type { MessageId } from "./messages.ts";
import type { SequenceItem, TableCellItem, TableRowItem } from "./model/document.ts";
import { type Marks, normaliseRuns, type Run, toUnits } from "./model/inline.ts";
import type { ViewBlock } from "./view-model.ts";
import { admonitionName, boxName } from "./messages.ts";

/** REQ-061: the tooltip of an inline atom. */
export const ATOM_TOOLTIP = "This part cannot be edited yet.";

const linkSpec = (inclusive: boolean) => ({
  attrs: { target: {} },
  inclusive,
  // REQ-081: a span, not `a[href]`; the target is a text attribute (REQ-087).
  toDOM: (mark: Mark) => {
    const target: string = mark.attrs.target;
    // REQ-124: a target a rendered site may run or open gets a warning icon (app.css).
    const kind = unusualTarget(target) ? "link link-unusual" : "link";
    return ["span", { class: kind, title: target }, 0] as const;
  },
});

/**
 * REQ-082, QS-16: blocks out of view skip layout (`content-visibility: auto`, app.css). WebKit puts
 * the caret at the start of a block it has not laid out yet, such as one that a style change or an
 * undo draws anew. A text block drawn after the editor's first rendering is therefore always laid
 * out (class `redrawn`); the first rendering keeps the saving for every block.
 */
let firstRendering = false;
export const REDRAWN = "redrawn";
const textClass = () => firstRendering ? "editable" : `editable ${REDRAWN}`;

/** REQ-114: the label of a code block: its own language, or "Code" (AL-15). */
export const codeLabel = (language: string | null) => language ?? "Code";

export const schema = new Schema({
  nodes: {
    doc: { content: "block*" },
    text: { group: "inline" },
    title: {
      group: "block",
      atom: true,
      attrs: { blockId: {}, text: {}, attached: { default: false } },
      toDOM: (node) => ["h1", { class: "doc-title", contenteditable: "false" }, node.attrs.text],
    },
    /** A heading the writer cannot edit (REQ-057): shown with its text, never changed. */
    fixedHeading: {
      group: "block",
      atom: true,
      attrs: { blockId: {}, level: { default: 1 }, text: {}, attached: { default: false } },
      toDOM: (node) => [
        `h${Math.min(node.attrs.level + 1, 6)}`,
        { contenteditable: "false" },
        node.attrs.text,
      ],
    },
    /**
     * An editable heading (REQ-055): its text like a paragraph's, its level (1 is `==`), and what
     * the style menu may do with it (`all`, `levels` or `none`, REQ-057).
     */
    heading: {
      group: "block",
      content: "inline*",
      marks: "_",
      attrs: {
        blockId: { default: null },
        level: { default: 1 },
        style: { default: "all" },
        attached: { default: false },
      },
      toDOM: (node) => [
        `h${Math.min(node.attrs.level + 1, 6)}`,
        { class: textClass(), "data-block": String(node.attrs.blockId) },
        0,
      ],
    },
    /**
     * A list item (UC-05): text like a paragraph's, its list kind and level (1 is the outermost).
     * Items are flat blocks; app.css draws markers and indentation from the attributes.
     */
    item: {
      group: "block",
      content: "inline*",
      marks: "_",
      attrs: {
        blockId: { default: null },
        list: { default: "bulleted" },
        level: { default: 1 },
        attached: { default: false },
      },
      toDOM: (node) => [
        "p",
        {
          class: `${textClass()} item`,
          "data-block": String(node.attrs.blockId),
          "data-list": node.attrs.list,
          "data-level": String(node.attrs.level),
        },
        0,
      ],
    },
    /**
     * An admonition paragraph (C-15, REQ-090): text like a paragraph's and its label, drawn as a box
     * whose label app.css shows from `data-label`; the label itself is no text (BR-31).
     */
    admonition: {
      group: "block",
      content: "inline*",
      marks: "_",
      attrs: {
        blockId: { default: null },
        label: { default: "NOTE" },
        attached: { default: false },
      },
      toDOM: (node) => [
        "p",
        {
          class: `${textClass()} admonition`,
          "data-block": String(node.attrs.blockId),
          "data-label": admonitionName(node.attrs.label),
          "data-kind": node.attrs.label.toLowerCase(),
          role: "note",
          "aria-label": admonitionName(node.attrs.label),
        },
        0,
      ],
    },
    /**
     * A code block (C-14, REQ-114): plain text with every space, tab and line break, no marks. Its
     * label shows the language and is drawn by app.css from `data-label`, so it is no text. The
     * delimiter, the language and whether it is a literal block are managed pieces (BR-31, BR-40);
     * `blockId` null: a new block that has no key yet (editing.ts gives it one).
     */
    code: {
      group: "block",
      content: "text*",
      marks: "",
      code: true,
      defining: true,
      attrs: {
        blockId: { default: null },
        language: { default: null },
        literal: { default: false },
        delimiter: { default: "----" },
        attached: { default: false },
      },
      toDOM: (node) => {
        const label = codeLabel(node.attrs.language);
        return [
          "div",
          {
            class: `${textClass()} code`,
            "data-block": String(node.attrs.blockId),
            "data-label": label,
            role: "group",
            "aria-label": node.attrs.language === null ? "Code" : `Code: ${label}`,
          },
          ["pre", ["code", 0]],
        ];
      },
    },
    /**
     * A simple table (C-12, REQ-098): rows of cells, its title as caption, its column widths from
     * `cols`. Its structure and managed pieces never change by typing (BR-31, tables.ts); ids of
     * rows and columns are their indices in the base table (ADR-011).
     */
    table: {
      group: "block",
      content: "tableRow+",
      tableRole: "table",
      isolating: true,
      attrs: {
        blockId: { default: null },
        title: { default: null },
        header: { default: false },
        widths: { default: null },
        attached: { default: false },
      },
      toDOM: (node) => {
        const { title, widths } = node.attrs as { title: string | null; widths: number[] | null };
        const parts: DOMOutputSpec[] = [];
        if (title !== null) parts.push(["caption", { contenteditable: "false" }, title]);
        if (widths !== null) {
          const col = (w: number) => ["col", { style: `width: ${(w * 100).toFixed(2)}%` }];
          parts.push(["colgroup", ...widths.map(col)] as DOMOutputSpec);
        }
        return [
          "div",
          { class: `${textClass()} table-block`, "data-block": String(node.attrs.blockId) },
          ["table", ...parts, ["tbody", 0]],
        ];
      },
    },
    tableRow: {
      content: "tableCell+",
      tableRole: "row",
      attrs: { rowId: { default: null } },
      toDOM: () => ["tr", 0],
    },
    /**
     * A cell (REQ-098, REQ-099): text like a paragraph's, or a locked cell whose text is one inline
     * atom (BR-35). Spans stay 1: prosemirror-tables needs the attributes, the editor never sets them.
     */
    tableCell: {
      content: "inline*",
      marks: "_",
      tableRole: "cell",
      isolating: true,
      attrs: {
        colspan: { default: 1 },
        rowspan: { default: 1 },
        colwidth: { default: null },
        colId: { default: null },
        header: { default: false },
        locked: { default: false },
        halign: { default: null },
        valign: { default: null },
        style: { default: null },
      },
      toDOM: (node) => {
        const { header, locked, halign, valign, style } = node.attrs;
        const attrs: Record<string, string> = {};
        const classes = [locked ? "cell locked" : "cell"];
        if (style !== null) classes.push(`cell-${style}`);
        attrs.class = classes.join(" ");
        const css: string[] = [];
        if (halign !== null) css.push(`text-align: ${halign}`);
        if (valign !== null) css.push(`vertical-align: ${valign}`);
        if (css.length > 0) attrs.style = css.join("; ");
        if (header) attrs.scope = "col";
        return [header ? "th" : "td", attrs, 0];
      },
    },
    /** `blockId` null: a new paragraph that has no key yet (editing.ts gives it one). */
    paragraph: {
      group: "block",
      attrs: { blockId: { default: null } },
      content: "inline*",
      marks: "_",
      toDOM: (node) => ["p", { class: textClass(), "data-block": String(node.attrs.blockId) }, 0],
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
    /**
     * A fence of a box (C-11, REQ-090): a managed piece, never changed by typing (BR-31). The
     * opening fence shows the kind and the title; app.css draws the frame from the decorations of
     * boxes.ts. Assistive technology meets the box as a group instead (REQ-090).
     */
    fence: {
      group: "block",
      atom: true,
      attrs: {
        blockId: {},
        side: {},
        box: {},
        label: { default: null },
        title: { default: null },
        named: { default: false },
      },
      toDOM: (node) => {
        const { side, box, label, title } = node.attrs;
        const attrs = {
          class: `fence fence-${side}`,
          "data-block": String(node.attrs.blockId),
          contenteditable: "false",
          "aria-hidden": "true",
        };
        if (side === "close") return ["div", attrs];
        // REQ-090: sidebars show no label, only their title.
        const parts: DOMOutputSpec[] = [];
        if (box !== "sidebar") parts.push(["span", { class: "fence-label" }, boxName(box, label)]);
        if (title !== null) parts.push(["span", { class: "fence-title" }, title]);
        return ["div", attrs, ...parts];
      },
    },
    /**
     * A block image (C-13, REQ-103, REQ-107): one block the writer selects and deletes as a whole.
     * Its target is never changed; description and title change only by the picture dialog
     * (BR-39). The picture itself is drawn by the node view of pictures.ts; this is its form
     * without one, the target as text.
     */
    image: {
      group: "block",
      atom: true,
      selectable: true,
      draggable: false,
      attrs: {
        blockId: { default: null },
        target: {},
        description: { default: null },
        title: { default: null },
        attached: { default: false },
      },
      toDOM: (node) => [
        "figure",
        {
          class: "picture",
          "data-block": String(node.attrs.blockId),
          contenteditable: "false",
        },
        ["span", { class: "picture-placeholder" }, node.attrs.target],
      ],
    },
    readonly: {
      group: "block",
      atom: true,
      attrs: { blockId: {}, source: {}, attached: { default: false } },
      toDOM: (node) => [
        "div",
        { class: "readonly", "data-block": String(node.attrs.blockId), contenteditable: "false" },
        ["span", { class: "readonly-label" }, "not editable yet"],
        ["pre", node.attrs.source],
      ],
    },
    /**
     * A hidden block (comment, attribute entry, ...): not shown, never selected or changed. A list
     * separator `//-` (`separator` "base", or "added" by the editor) comes and goes with the lists
     * around it (BR-25).
     */
    hidden: {
      group: "block",
      atom: true,
      selectable: false,
      attrs: { blockId: {}, separator: { default: null }, attached: { default: false } },
      toDOM: () => ["div", { class: "hidden-block", hidden: "", contenteditable: "false" }],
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

/**
 * REQ-082: the runs of each paragraph node. ProseMirror keeps the node of an unchanged block, so
 * an unchanged paragraph keeps its runs object, and the Session finds it unchanged by identity.
 */
const runsOfNode = new WeakMap<PMNode, readonly Run[]>();

/** The runs of a paragraph or heading node (ADR-008: no ProseMirror type leaves the Editor View). */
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
      const attached = "attached" in b && b.attached === true;
      switch (b.type) {
        case "title":
          return schema.node("title", { blockId: b.id, text: b.text, attached });
        case "heading": {
          if (b.runs === undefined) {
            return schema.node("fixedHeading", {
              blockId: b.id,
              level: b.level,
              text: b.text,
              attached,
            });
          }
          const attrs = { blockId: b.id, level: b.level, style: b.style, attached };
          const node = schema.node("heading", attrs, inlineNodes(b.runs));
          runsOfNode.set(node, b.runs);
          return node;
        }
        case "paragraph": {
          const node = schema.node("paragraph", { blockId: b.id }, inlineNodes(b.runs));
          runsOfNode.set(node, b.runs);
          return node;
        }
        case "code": {
          const { language, literal, delimiter } = b;
          const attrs = { blockId: b.id, language, literal, delimiter, attached };
          return schema.node("code", attrs, b.text === "" ? [] : [schema.text(b.text)]);
        }
        case "image": {
          const { target, description, title } = b;
          return schema.node("image", { blockId: b.id, target, description, title, attached });
        }
        case "readonly":
          return schema.node("readonly", { blockId: b.id, source: b.source, attached });
        case "table":
          return tableNode(b, attached);
        case "item": {
          const attrs = { blockId: b.id, list: b.list, level: b.level, attached };
          const node = schema.node("item", attrs, inlineNodes(b.runs));
          runsOfNode.set(node, b.runs);
          return node;
        }
        case "admonition": {
          const attrs = { blockId: b.id, label: b.label, attached };
          const node = schema.node("admonition", attrs, inlineNodes(b.runs));
          runsOfNode.set(node, b.runs);
          return node;
        }
        case "fence":
          return schema.node("fence", {
            blockId: b.id,
            side: b.side,
            box: b.box,
            label: b.label,
            title: b.title,
            named: b.named,
          });
        case "hidden":
          return schema.node("hidden", {
            blockId: b.id,
            separator: b.separator ? "base" : null,
            attached,
          });
      }
    }),
  );
}

/** C-12, REQ-098: the table node of a view block; each editable cell keeps its runs (REQ-082). */
function tableNode(b: Extract<ViewBlock, { type: "table" }>, attached: boolean): PMNode {
  const rows = b.rows.map((cells, r) =>
    schema.node(
      "tableRow",
      { rowId: r },
      cells.map((c, col) => {
        const attrs = {
          colId: col,
          header: b.header && r === 0,
          locked: c.runs === null,
          halign: c.halign,
          valign: c.valign,
          style: c.style,
        };
        // BR-35: a locked cell shows its text as one atom; the guard keeps it unchanged.
        const content = c.runs === null
          ? [schema.node("atom", { source: c.text })]
          : inlineNodes(c.runs);
        const node = schema.node("tableCell", attrs, content);
        if (c.runs !== null) runsOfNode.set(node, c.runs);
        return node;
      }),
    )
  );
  const { id, title, header, widths } = b;
  return schema.node("table", { blockId: id, title, header, widths, attached }, rows);
}

/** REQ-082: the sequence item of each table node; an unchanged table keeps its item. */
const tableOfNode = new WeakMap<PMNode, SequenceItem>();

function tableItem(node: PMNode): SequenceItem {
  let item = tableOfNode.get(node);
  if (item === undefined) {
    const rows: TableRowItem[] = [];
    node.forEach((row) => {
      const cells: TableCellItem[] = [];
      row.forEach((cell) => {
        if (cell.attrs.locked) {
          cells.push({ col: cell.attrs.colId, runs: null });
          return;
        }
        let runs = runsOfNode.get(cell);
        if (runs === undefined) {
          runs = paragraphRuns(cell);
          runsOfNode.set(cell, runs);
        }
        cells.push({ col: cell.attrs.colId, runs });
      });
      rows.push({ row: row.attrs.rowId, cells });
    });
    item = { table: node.attrs.blockId, rows };
    tableOfNode.set(node, item);
  }
  return item;
}

/** REQ-082: the sequence item of each code node; an unchanged block keeps its item. */
const codeOfNode = new WeakMap<PMNode, SequenceItem>();

function codeItem(node: PMNode): SequenceItem {
  let item = codeOfNode.get(node);
  if (item === undefined) {
    const { blockId, language, literal } = node.attrs;
    item = { code: blockId, language, literal, text: node.textContent };
    codeOfNode.set(node, item);
  }
  return item;
}

/** ADR-007: the final sequence the editor shows, in editor keys. */
export function editorSequence(doc: PMNode): SequenceItem[] {
  const items: SequenceItem[] = [];
  doc.forEach((node) => {
    if (isCode(node)) {
      items.push(codeItem(node));
      return;
    }
    if (node.type.name === "table") {
      items.push(tableItem(node));
      return;
    }
    if (isImage(node)) {
      const { blockId, target, description, title } = node.attrs;
      items.push({ image: blockId, target, description, title });
      return;
    }
    if (node.type.name === "fence") {
      const { blockId, side, box, label } = node.attrs;
      items.push({ fence: blockId, side, box, label });
      return;
    }
    if (!isText(node)) {
      // BR-25: a separator the editor added has no block in the base until it is saved.
      const added = node.attrs.separator === "added";
      items.push(added ? { separator: node.attrs.blockId } : { fixed: node.attrs.blockId });
      return;
    }
    let runs = runsOfNode.get(node);
    if (runs === undefined) {
      runs = paragraphRuns(node);
      runsOfNode.set(node, runs);
    }
    items.push(textItem(node, runs));
  });
  return items;
}

export interface EditorCallbacks {
  onHint(hint: MessageId): void;
  /**
   * Called for every change with the final sequence in editor keys. False refuses the change: the
   * editor shows the document as before and hint M-19 (REQ-075).
   */
  onContentChange(sequence: SequenceItem[]): boolean;
  /** REQ-121: false while the text is read-only; a change then never reaches the screen. */
  canChange(): boolean;
  /** Called with every new editor state, also for a selection change (toolbar, REQ-076). */
  onState?(state: EditorState): void;
  /** Ctrl+K: the link dialog opens (REQ-059). */
  onLink?(): void;
  /** Enter or a double-click on a picture: the picture dialog opens (REQ-104). */
  onPicture?(): void;
  /** The pictures of the opened document (REQ-103); without it, pictures show their target. */
  pictures?: PictureSource;
}

/**
 * The state after a transaction (REQ-075, REQ-121): a selection change or an accepted change is
 * kept; a change the Session refuses goes back with M-19; a change while the text is read-only
 * goes back without a hint, and the Session is not asked.
 */
export function settleChange(
  previous: EditorState,
  next: EditorState,
  canChange: () => boolean,
  accepted: (sequence: SequenceItem[]) => boolean,
): { state: EditorState; hint: "M-19" | null } {
  if (next.doc === previous.doc) return { state: next, hint: null };
  if (!canChange()) return { state: previous, hint: null };
  return accepted(editorSequence(next.doc))
    ? { state: next, hint: null }
    : { state: previous, hint: "M-19" };
}

export function mountEditor(
  place: HTMLElement,
  blocks: ViewBlock[],
  cb: EditorCallbacks,
): EditorView {
  firstRendering = true;
  const view: EditorView = new EditorView(place, {
    state: EditorState.create({
      doc: toProseMirror(blocks),
      plugins: editingPlugins({
        onHint: cb.onHint,
        nextKey: blocks.length,
        onLink: cb.onLink,
        onPicture: cb.onPicture,
      }),
    }),
    nodeViews: cb.pictures === undefined ? {} : pictureViews(cb.pictures),
    handleDOMEvents: {
      // REQ-121: ProseMirror ignores DOM changes while it is not editable, so input that still
      // arrives would stay on the screen; the browser must not make it.
      beforeinput(_view, event) {
        if (cb.canChange()) return false;
        event.preventDefault();
        return true;
      },
    },
    // REQ-104: a double-click on a picture selects it and opens the picture dialog.
    handleDoubleClickOn(view, _pos, node, nodePos) {
      if (!isPicture(node) || !view.editable) return false;
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, nodePos)));
      cb.onPicture?.();
      return true;
    },
    dispatchTransaction(tr) {
      const previous = view.state;
      const next = previous.apply(tr);
      // A transaction the guard rejected leaves the document object unchanged.
      const settled = settleChange(previous, next, cb.canChange, cb.onContentChange);
      view.updateState(next);
      // The browser may already show the change: draw it, then go back to the state before, in one
      // task, so that the browser never paints it.
      if (settled.state !== next) view.updateState(settled.state);
      if (settled.hint !== null) cb.onHint(settled.hint);
      cb.onState?.(view.state);
    },
  });
  firstRendering = false;
  cb.onState?.(view.state);
  return view;
}

/**
 * BR-28, REQ-057: after a save the editor keeps its nodes; what the style menu may do with each
 * heading follows the saved source (a changed heading got an anchor line, BR-29). The written
 * blocks are the editor's blocks without the empty paragraphs and headings, in order.
 */
export function syncHeadingStyles(view: EditorView, blocks: readonly ViewBlock[]): void {
  const tr = headingStyles(view.state, blocks);
  if (tr !== null) view.dispatch(tr);
}

/** The transaction that gives each heading the style of its saved block; null if none changes. */
export function headingStyles(
  state: EditorState,
  blocks: readonly ViewBlock[],
): Transaction | null {
  const tr = state.tr;
  let next = 0;
  state.doc.forEach((node, pos) => {
    if (isText(node) && toUnits(paragraphRuns(node)).length === 0) return;
    const block = blocks[next++];
    if (node.type.name !== "heading" || block?.type !== "heading") return;
    const style = block.style ?? "none";
    if (node.attrs.style !== style) tr.setNodeAttribute(pos, "style", style);
  });
  return tr.docChanged ? tr.setMeta("addToHistory", false) : null;
}

/**
 * REQ-117: blocks shown as the editor shows them, read-only and without editing commands, such as
 * one version of a conflict. `idPrefix` keeps the element ids of lists and boxes apart from those
 * of the editor and of other views (REQ-089, REQ-090).
 */
export function showBlocks(
  place: HTMLElement,
  blocks: ViewBlock[],
  idPrefix: string,
  pictures?: PictureSource,
): EditorView {
  return new EditorView(place, {
    state: EditorState.create({
      doc: toProseMirror(blocks),
      plugins: [listSemantics(idPrefix), boxSemantics(idPrefix)],
    }),
    nodeViews: pictures === undefined ? {} : pictureViews(pictures),
    editable: () => false,
  });
}
