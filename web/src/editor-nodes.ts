// Questions about editor nodes and transactions that the editing rules, the list rules and the
// toolbar share. Kept apart from editing.ts and lists.ts so neither depends on the other for them.
import type { Node as PMNode } from "prosemirror-model";
import { type EditorState, TextSelection } from "prosemirror-state";
import { GapCursor } from "prosemirror-gapcursor";
import type { SequenceItem } from "./model/document.ts";
import type { Run } from "./model/inline.ts";
import { inlineImage } from "./model/image-macro.ts";

/**
 * Block-kind registry of the editor (ADR-010, #49): the nodes that hold text the writer edits, and
 * the sequence item each becomes (ADR-007). A new text kind registers here.
 */
// deno-lint-ignore no-explicit-any -- node attributes are untyped in ProseMirror
type Attrs = Readonly<Record<string, any>>;
const TEXT_NODES: Readonly<Record<string, (attrs: Attrs, runs: readonly Run[]) => SequenceItem>> = {
  paragraph: (a, runs) => ({ paragraph: a.blockId, runs }),
  heading: (a, runs) => ({ heading: a.blockId, level: a.level, runs }),
  item: (a, runs) => ({ item: a.blockId, list: a.list, level: a.level, runs }),
  admonition: (a, runs) => ({ admonition: a.blockId, label: a.label, runs }),
};

/**
 * BR-31: the transaction meta of a structure command (box and code commands): it may add, change
 * and remove managed pieces, which typing never changes.
 */
export const STRUCTURE_COMMAND = "structureCommand";

export const isText = (node: PMNode | null | undefined) =>
  node !== null && node !== undefined && Object.hasOwn(TEXT_NODES, node.type.name);

/** C-14: a code block, whose text is plain and raw (REQ-114). */
export const isCode = (node: PMNode | null | undefined) => node?.type.name === "code";

/** C-13: a block image, which the writer selects, edits and deletes as a whole (REQ-107). */
export const isImage = (node: PMNode | null | undefined) => node?.type.name === "image";

/** REQ-104: a picture the picture dialog edits: a block image or an inline image atom. */
export const isPicture = (node: PMNode | null | undefined) =>
  isImage(node) || (node?.type.name === "atom" && inlineImage(node.attrs.source) !== null);

/** REQ-114: the selection is text in one code block. */
export function inCode(state: EditorState): boolean {
  const sel = state.selection;
  return sel instanceof TextSelection && isCode(sel.$from.parent) && sel.$from.sameParent(sel.$to);
}

/** The sequence item of a text node with these runs. */
export function textItem(node: PMNode, runs: readonly Run[]): SequenceItem {
  return TEXT_NODES[node.type.name](node.attrs, runs);
}

/**
 * REQ-050: the selection is a place to type: a gap cursor, or text in paragraphs only, with no
 * other block between them.
 */
export function selectionEditable(state: EditorState): boolean {
  const sel = state.selection;
  if (sel instanceof GapCursor) return true;
  if (!(sel instanceof TextSelection)) return false;
  if (!isText(sel.$from.parent) || !isText(sel.$to.parent)) return false;
  for (let i = sel.$from.index(0); i <= sel.$to.index(0); i++) {
    if (!isText(state.doc.child(i))) return false;
  }
  return true;
}

/**
 * The top-level blocks a transaction changed: `before` from `start` to `beforeEnd` became `after`
 * from `start` to `afterEnd`. Blocks outside are the same nodes (ProseMirror keeps them); a block
 * that only looks the same makes the span larger, never wrong. Keeps the checks per keystroke
 * local (REQ-082).
 */
export interface Span {
  start: number;
  beforeEnd: number;
  afterEnd: number;
}

export function changedSpan(before: PMNode, after: PMNode): Span {
  const n = Math.min(before.childCount, after.childCount);
  let start = 0;
  while (start < n && before.child(start) === after.child(start)) start++;
  let end = 0;
  while (
    end < n - start &&
    before.child(before.childCount - 1 - end) === after.child(after.childCount - 1 - end)
  ) end++;
  return { start, beforeEnd: before.childCount - end, afterEnd: after.childCount - end };
}
