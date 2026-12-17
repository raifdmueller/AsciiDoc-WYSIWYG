// Questions about editor nodes and transactions that the editing rules, the list rules and the
// toolbar share. Kept apart from editing.ts and lists.ts so neither depends on the other for them.
import type { Node as PMNode } from "prosemirror-model";
import { type EditorState, TextSelection } from "prosemirror-state";
import { GapCursor } from "prosemirror-gapcursor";

export const isText = (node: PMNode | null | undefined) =>
  node?.type.name === "paragraph" || node?.type.name === "heading" || node?.type.name === "item";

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
