/**
 * Picture commands (UC-09 steps 5 to 8, REQ-105, REQ-106, SM-03): *Insert* > *Picture* adds a
 * block image after the cursor's block and selects it, so that the picture dialog opens on it; a
 * new file renamed after `409 NAME_TAKEN` changes the targets that name it. Each is one
 * transaction, and so one undo step; the transaction guard lets them pass with `STRUCTURE_COMMAND`.
 */
import { type EditorState, NodeSelection, type Transaction } from "prosemirror-state";
import { codeInsertPos } from "./code-commands.ts";
import { isImage, STRUCTURE_COMMAND } from "./editor-nodes.ts";

/** REQ-105: a picture goes where a code block would: after a text or code block, or at a gap. */
export const pictureInsertPos = codeInsertPos;

/** REQ-105, REQ-106: a block image of `target` without description, selected; null if none fits. */
export function insertPicture(state: EditorState, target: string): Transaction | null {
  const at = pictureInsertPos(state);
  if (at === null) return null;
  const node = state.schema.nodes.image.create({ target });
  const tr = state.tr.insert(at, node);
  return tr.setSelection(NodeSelection.create(tr.doc, at)).setMeta(STRUCTURE_COMMAND, true)
    .scrollIntoView();
}

/** SM-03: every block image with a renamed target gets the new one; null if none has. */
export function renamePictures(
  state: EditorState,
  renamed: readonly { target: string; to: string }[],
): Transaction | null {
  const to = new Map(renamed.map((r) => [r.target, r.to]));
  const tr = state.tr;
  state.doc.descendants((node, pos) => {
    const target = isImage(node) ? to.get(node.attrs.target) : undefined;
    if (target !== undefined) tr.setNodeAttribute(pos, "target", target);
    return !isImage(node);
  });
  return tr.docChanged ? tr.setMeta(STRUCTURE_COMMAND, true) : null;
}
