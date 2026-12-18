/**
 * Boxes in the editor (UC-07, C-11, ADR-010): sidebars, examples and admonition blocks stay flat.
 * An opening and a closing fence node frame the blocks of a box; a block's box and depth follow
 * from the fences before it and are never stored. Decorations draw the frame and show each box to
 * assistive technology as a group (REQ-090); the Enter rule lets the writer leave a box (REQ-093);
 * a box keeps one paragraph while it is empty (UC-07 2a).
 */
import type { Node as PMNode } from "prosemirror-model";
import { type Command, Plugin, TextSelection } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import { isText } from "./editor-nodes.ts";
import { listOwnerId } from "./lists.ts";
import { boxName } from "./messages.ts";

/** REQ-053 for boxes (UC-07 2a): the placeholder of an empty box, by whether it has a name. */
export const EMPTY_BOX_PLACEHOLDER = "Empty boxes are not saved.";
export const NAMED_BOX_PLACEHOLDER = "Empty box";

export const isFence = (node: PMNode | null | undefined, side?: "open" | "close") =>
  node?.type.name === "fence" && (side === undefined || node.attrs.side === side);

/** A box in the editor document: the indices of its fences among the top-level blocks. */
export interface Box {
  open: number;
  close: number;
  /** 1 for a box at the top level (D-R2-8). */
  depth: number;
  /** The opening fence: kind, label, title and whether the box has a title or an ID. */
  fence: PMNode;
}

/** C-11: every box of the document, in the order of its opening fence. */
export function boxes(doc: PMNode): Box[] {
  const found: Box[] = [];
  const open: Box[] = [];
  doc.forEach((node, _pos, index) => {
    if (isFence(node, "open")) {
      const box = { open: index, close: -1, depth: open.length + 1, fence: node };
      open.push(box);
      found.push(box);
    } else if (isFence(node, "close")) {
      const box = open.pop();
      if (box !== undefined) box.close = index;
    }
  });
  return found;
}

/** D-R2-8: boxes nest at most two levels. */
export const MAX_BOX_DEPTH = 2;

/**
 * REQ-135: the fences pair up in order, every closing fence closes a box of its own kind and label,
 * and boxes nest at most two levels.
 */
export function fencesPair(doc: PMNode): boolean {
  const open: PMNode[] = [];
  let paired = true;
  doc.forEach((node) => {
    if (!paired || !isFence(node)) return;
    if (node.attrs.side === "open") {
      open.push(node);
      paired = open.length <= MAX_BOX_DEPTH;
      return;
    }
    const top = open.pop();
    paired = top !== undefined && top.attrs.box === node.attrs.box &&
      top.attrs.label === node.attrs.label;
  });
  return paired && open.length === 0;
}

/** The innermost box around top-level block `index`, or null at the top level. */
export function boxAround(doc: PMNode, index: number): Box | null {
  let around: Box | null = null;
  for (const box of boxes(doc)) {
    if (box.open < index && index < box.close) around = box;
  }
  return around;
}

/**
 * BR-33: the box holds nothing the writer would save: every block in it is an empty paragraph,
 * heading or item, or a fence of a box inside it.
 */
export function isEmptyBox(doc: PMNode, box: Box): boolean {
  for (let i = box.open + 1; i < box.close; i++) {
    const node = doc.child(i);
    if (!(isFence(node) || (isText(node) && node.content.size === 0))) return false;
  }
  return true;
}

/** REQ-053, UC-07 2a: the placeholder of an empty paragraph in an empty box; null elsewhere. */
export function emptyBoxPlaceholder(doc: PMNode, index: number): string | null {
  const box = boxAround(doc, index);
  if (box === null || !isEmptyBox(doc, box)) return null;
  return box.fence.attrs.named ? NAMED_BOX_PLACEHOLDER : EMPTY_BOX_PLACEHOLDER;
}

/**
 * BR-32, REQ-091: a block from `from` to `to` (top-level indices) is an editable heading inside a
 * box; Asciidoctor reads no section there.
 */
export function headingInBox(doc: PMNode, from: number, to: number): boolean {
  let depth = 0;
  for (let i = 0; i < to && i < doc.childCount; i++) {
    const node = doc.child(i);
    if (isFence(node, "open")) depth++;
    else if (isFence(node, "close")) depth--;
    else if (i >= from && depth > 0 && node.type.name === "heading") return true;
  }
  return false;
}

/** REQ-090: a box as assistive technology sees it. `members`: indices of its direct blocks. */
export interface BoxGroup {
  name: string;
  depth: number;
  open: number;
  members: number[];
}

/** REQ-090: the group of every box, named by its kind and title. A box inside one is a member. */
export function boxGroups(doc: PMNode): BoxGroup[] {
  return boxes(doc).map((box) => {
    const members: number[] = [];
    for (let i = box.open + 1; i < box.close; i++) {
      const node = doc.child(i);
      if (node.type.name === "hidden") continue;
      members.push(i);
      // A box inside is one member; its blocks belong to its own group.
      if (isFence(node, "open")) {
        let depth = 1;
        while (depth > 0) {
          i++;
          if (isFence(doc.child(i), "open")) depth++;
          if (isFence(doc.child(i), "close")) depth--;
        }
      }
    }
    const { box: kind, label, title } = box.fence.attrs;
    const name = boxName(kind, label) + (title === null ? "" : `: ${title}`);
    return { name, depth: box.depth, open: box.open, members };
  });
}

/**
 * The element id of a block for `aria-owns`; a list item answers for its whole list (REQ-089).
 * `prefix` keeps the ids of several views on one page apart.
 */
function memberId(doc: PMNode, index: number, pos: number, prefix: string): string {
  const node = doc.child(index);
  if (isFence(node, "open")) return groupId(node, pos, prefix);
  if (node.type.name === "item") return listOwnerId(doc, index, pos, prefix);
  return `${prefix}-block-${node.attrs.blockId ?? `at-${pos}`}`;
}

const groupId = (fence: PMNode, pos: number, prefix: string) =>
  `${prefix}-box-${fence.attrs.blockId ?? `at-${pos}`}`;

/**
 * REQ-090, ADR-010: the frame of every box, drawn by depth and kind on the blocks inside it, and a
 * zero-size element with `role="group"` before each box that owns its blocks through `aria-owns`.
 */
export function boxSemantics(prefix = "aw"): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    state: {
      init: (_, state) => boxDecorations(state.doc, prefix),
      apply: (tr, old) => tr.docChanged ? boxDecorations(tr.doc, prefix) : old,
    },
    props: {
      decorations(state) {
        return this.getState(state);
      },
    },
  });
}

function boxDecorations(doc: PMNode, prefix: string): DecorationSet {
  const groups = boxGroups(doc);
  if (groups.length === 0) return DecorationSet.empty;
  const positions: number[] = [];
  doc.forEach((_node, pos) => positions.push(pos));
  const decorations: Decoration[] = [];
  // The boxes around every block, outermost first, for its frame: the innermost box draws its
  // frame, an outer one its sides (D-R2-8 allows two levels).
  const around = new Map<number, Box[]>();
  for (const box of boxes(doc)) {
    for (let i = box.open; i <= box.close; i++) around.set(i, [...(around.get(i) ?? []), box]);
  }
  const kind = (box: Box) => box.fence.attrs.label?.toLowerCase() ?? box.fence.attrs.box;
  for (const [index, stack] of around) {
    const node = doc.child(index);
    const pos = positions[index];
    const box = stack[stack.length - 1];
    const attrs: Record<string, string> = {
      class: isFence(node) ? "boxed" : "boxed in-box",
      "data-box": box.fence.attrs.box,
      "data-kind": kind(box),
      "data-box-depth": String(box.depth),
    };
    if (stack.length > 1) attrs["data-outer-kind"] = kind(stack[0]);
    if (!isFence(node) && node.type.name !== "item") {
      attrs.id = memberId(doc, index, pos, prefix);
    }
    decorations.push(Decoration.node(pos, pos + node.nodeSize, attrs));
  }
  for (const group of groups) {
    const pos = positions[group.open];
    const owns = [
      ...new Set(group.members.map((i) => memberId(doc, i, positions[i], prefix))),
    ].join(" ");
    const id = groupId(doc.child(group.open), pos, prefix);
    decorations.push(Decoration.widget(pos, () => {
      const owner = document.createElement("span");
      owner.className = "box-owner";
      owner.id = id;
      owner.setAttribute("role", "group");
      owner.setAttribute("aria-label", group.name);
      owner.setAttribute("aria-owns", owns);
      owner.contentEditable = "false";
      return owner;
    }, { key: `box:${id}:${group.name}:${owns}`, side: -1, ignoreSelection: true }));
  }
  return DecorationSet.create(doc, decorations);
}

/**
 * REQ-093: Enter in an empty paragraph that is the last block of a box, and not its only one,
 * moves the paragraph out of the box, directly after its closing fence.
 */
export const leaveBox: Command = (state, dispatch) => {
  const sel = state.selection;
  if (!(sel instanceof TextSelection) || !sel.empty) return false;
  const { $from } = sel;
  const node = $from.parent;
  if (node.type.name !== "paragraph" || node.content.size > 0) return false;
  const index = $from.index(0);
  const close = state.doc.maybeChild(index + 1);
  if (!isFence(close, "close") || isFence(state.doc.maybeChild(index - 1), "open")) return false;
  if (dispatch) {
    const start = $from.before();
    const tr = state.tr.delete(start, start + node.nodeSize);
    const after = start + close!.nodeSize;
    tr.insert(after, node);
    dispatch(tr.setSelection(TextSelection.create(tr.doc, after + 1)).scrollIntoView());
  }
  return true;
};

/** UC-07 2a: a box whose last block went keeps one empty paragraph, so the writer can type there. */
export function boxRules(): Plugin {
  return new Plugin({
    appendTransaction(trs, old, state) {
      if (!trs.some((tr) => tr.docChanged)) return null;
      const before = new Set(
        boxes(old.doc).filter((b) => b.close === b.open + 1).map((b) => b.fence.attrs.blockId),
      );
      const tr = state.tr;
      for (const box of boxes(state.doc)) {
        if (box.close !== box.open + 1 || before.has(box.fence.attrs.blockId)) continue;
        let pos = 0;
        for (let i = 0; i < box.close; i++) pos += state.doc.child(i).nodeSize;
        tr.insert(tr.mapping.map(pos), state.schema.nodes.paragraph.create());
      }
      return tr.docChanged ? tr : null;
    },
  });
}
