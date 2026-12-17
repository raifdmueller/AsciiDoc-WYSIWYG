/**
 * Box commands (UC-07 steps 3 to 5, #70): *Insert* puts blocks into a new box (REQ-094), the box
 * menu changes the kind of the box at the cursor (REQ-095) or removes it (REQ-096). Each command is
 * one transaction, and so one undo step (REQ-135). Only these commands change fences (BR-31): the
 * transaction guard lets a fence change pass only with `BOX_COMMAND` set.
 */
import type { Node as PMNode } from "prosemirror-model";
import {
  AllSelection,
  type Command,
  type EditorState,
  TextSelection,
  type Transaction,
} from "prosemirror-state";
import { type Box, boxAround, boxes, isFence, MAX_BOX_DEPTH } from "./boxes.ts";
import { isText } from "./editor-nodes.ts";
import { isSeparator } from "./lists.ts";
import { ADMONITION_LABELS, type AdmonitionLabel, type BoxKind } from "./model/document.ts";

/** The transaction meta of a box command: it may add, change and remove fences (BR-31). */
export const BOX_COMMAND = "boxCommand";

/** C-11: the seven kinds a box can have, as the menus offer them. */
export type BoxChoice = "sidebar" | "example" | AdmonitionLabel;
export const BOX_CHOICES: readonly BoxChoice[] = ["sidebar", "example", ...ADMONITION_LABELS];

const fenceAttrs = (choice: BoxChoice): { box: BoxKind; label: AdmonitionLabel | null } =>
  choice === "sidebar" || choice === "example"
    ? { box: choice, label: null }
    : { box: "admonition", label: choice };

const choiceOf = (fence: PMNode): BoxChoice => fence.attrs.label ?? fence.attrs.box;

/** The position of top-level block `index`. */
function posOf(doc: PMNode, index: number): number {
  let pos = 0;
  for (let i = 0; i < index; i++) pos += doc.child(i).nodeSize;
  return pos;
}

/** The top-level blocks the selection touches, from `from` to `to`; null for other selections. */
function touched(state: EditorState): { from: number; to: number } | null {
  const sel = state.selection;
  if (!(sel instanceof TextSelection) && !(sel instanceof AllSelection)) return null;
  const from = sel.$from.index(0);
  const to = sel.$to.depth === 0 ? sel.$to.index(0) - 1 : sel.$to.index(0);
  return to < from ? null : { from, to };
}

/**
 * REQ-094, BR-32: the top-level blocks a new box would hold, or null where *Insert* offers no box.
 * They are the blocks the selection touches. A box among them counts as a whole when the selection
 * ends in its last block or starts in its first; a selection that reaches further into a box
 * offers none. The blocks must be paragraphs, list items or admonition paragraphs, and the new box
 * may nest at most two levels deep (D-R2-8). A box around some items of a list splits the list.
 */
export function insertRange(state: EditorState): { from: number; to: number } | null {
  const range = touched(state);
  if (range === null) return null;
  let { from, to } = range;
  const doc = state.doc;
  const all = boxes(doc);
  for (let changed = true; changed;) {
    changed = false;
    for (const box of all) {
      const open = from <= box.open && box.open <= to;
      const close = from <= box.close && box.close <= to;
      if (open === close) continue;
      if (open && box.close === to + 1) to = box.close;
      else if (close && box.open === from - 1) from = box.open;
      else return null;
      changed = true;
    }
  }
  let depth = 0;
  let deepest = 0;
  for (let i = from; i <= to; i++) {
    const node = doc.child(i);
    if (isFence(node)) {
      depth += node.attrs.side === "open" ? 1 : -1;
      deepest = Math.max(deepest, depth);
      continue;
    }
    if (node.type.name === "heading") return null;
    if (!isText(node) && !isSeparator(node)) return null;
  }
  const around = all.filter((b) => b.open < from && b.close > to).length;
  return around + 1 + deepest <= MAX_BOX_DEPTH ? { from, to } : null;
}

/** REQ-094: *Insert* > `choice` puts the blocks of `insertRange` into a new box. */
export function insertBox(choice: BoxChoice): Command {
  return (state, dispatch) => {
    const range = insertRange(state);
    if (range === null) return false;
    if (dispatch) {
      const { fence } = state.schema.nodes;
      const attrs = { blockId: null, ...fenceAttrs(choice), title: null, named: false };
      const start = posOf(state.doc, range.from);
      const end = posOf(state.doc, range.to + 1);
      const tr = state.tr.insert(end, fence.create({ ...attrs, side: "close" }));
      tr.insert(start, fence.create({ ...attrs, side: "open" }));
      dispatch(tr.setMeta(BOX_COMMAND, true).scrollIntoView());
    }
    return true;
  };
}

/** The innermost box that holds the whole selection; null outside a box. */
function boxAtCursor(state: EditorState): Box | null {
  const range = touched(state);
  if (range === null) return null;
  const box = boxAround(state.doc, range.from);
  return box !== null && box.close > range.to ? box : null;
}

export interface BoxMenu {
  /** The kind of the box at the cursor. */
  current: BoxChoice;
  /** The box has a block title or an ID, which *Remove box* loses (REQ-096, M-35). */
  named: boolean;
}

/** REQ-095, REQ-096: the box menu for the box at the cursor; null outside a box. */
export function boxMenu(state: EditorState): BoxMenu | null {
  const box = boxAtCursor(state);
  return box === null ? null : { current: choiceOf(box.fence), named: box.fence.attrs.named };
}

/** REQ-095, BR-34: the box at the cursor becomes a box of `choice`; both fences change. */
export function changeBoxKind(choice: BoxChoice): Command {
  return (state, dispatch) => {
    const box = boxAtCursor(state);
    if (box === null || choiceOf(box.fence) === choice) return false;
    if (dispatch) {
      const tr = state.tr;
      for (const index of [box.open, box.close]) {
        const at = posOf(state.doc, index);
        tr.setNodeMarkup(at, null, { ...state.doc.child(index).attrs, ...fenceAttrs(choice) });
      }
      dispatch(tr.setMeta(BOX_COMMAND, true));
    }
    return true;
  };
}

/** REQ-096: the box at the cursor goes; its blocks stay in its place. main.ts asks first (M-35). */
export const removeBox: Command = (state, dispatch) => {
  const box = boxAtCursor(state);
  if (box === null) return false;
  if (dispatch) dispatch(withoutFences(state, box).setMeta(BOX_COMMAND, true));
  return true;
};

function withoutFences(state: EditorState, box: Box): Transaction {
  const close = posOf(state.doc, box.close);
  const open = posOf(state.doc, box.open);
  return state.tr
    .delete(close, close + state.doc.child(box.close).nodeSize)
    .delete(open, open + state.doc.child(box.open).nodeSize);
}
