/**
 * Picture dialog logic (UC-09 steps 2 to 4, REQ-104, BR-39): what the dialog edits and the
 * transaction it applies. No DOM: editor-app.ts shows the dialog, the tests drive these functions.
 */
import { type EditorState, NodeSelection, type Transaction } from "prosemirror-state";
import { isImage, STRUCTURE_COMMAND } from "./editor-nodes.ts";
import {
  descriptionProblem,
  type InlineImage,
  inlineImage,
  inlineImageWith,
} from "./model/image-macro.ts";
import { titleProblem } from "./model/image-writer.ts";

/** What the dialog shows: a block image has a title, an inline image none (REQ-104). */
export interface PictureFields {
  readonly kind: "block" | "inline";
  readonly description: string;
  readonly title: string | null;
}

type Context =
  | { kind: "block"; pos: number; description: string | null; title: string | null }
  | { kind: "inline"; pos: number; image: InlineImage };

export type PictureOutcome =
  | { readonly tr: Transaction; readonly hint?: "M-26" }
  | { readonly error: "M-33" };

/** REQ-104: the picture the selection is, or null. */
function context(state: EditorState): Context | null {
  const sel = state.selection;
  if (!(sel instanceof NodeSelection)) return null;
  const node = sel.node;
  if (isImage(node)) {
    const { description, title } = node.attrs;
    return { kind: "block", pos: sel.from, description, title };
  }
  if (node.type.name !== "atom") return null;
  const image = inlineImage(node.attrs.source);
  return image === null ? null : { kind: "inline", pos: sel.from, image };
}

/** REQ-104: the fields of the picture dialog for the selected picture, or null for none. */
export function pictureFields(state: EditorState): PictureFields | null {
  const c = context(state);
  if (c === null) return null;
  if (c.kind === "inline") {
    return { kind: "inline", description: c.image.attributes.description ?? "", title: null };
  }
  return { kind: "block", description: c.description ?? "", title: c.title };
}

/**
 * REQ-104: the writer confirms the dialog. VR-21 refuses a description or title that cannot be
 * written (M-33); an empty description is accepted with hint M-26; an empty title removes it.
 */
export function applyPicture(
  state: EditorState,
  description: string,
  title: string | null,
): PictureOutcome {
  const c = context(state);
  if (c === null) throw new Error("no picture selected");
  const hint = description === "" ? { hint: "M-26" as const } : {};
  if (c.kind === "inline") {
    if (descriptionProblem(description, true)) return { error: "M-33" };
    const source = inlineImageWith(c.image, description);
    const node = state.doc.nodeAt(c.pos)!;
    const tr = state.tr.setNodeMarkup(c.pos, undefined, { ...node.attrs, source });
    return { tr: tr.setSelection(NodeSelection.create(tr.doc, c.pos)), ...hint };
  }
  const newTitle = title === null || title === "" ? null : title;
  if (descriptionProblem(description, false) || (newTitle !== null && titleProblem(newTitle))) {
    return { error: "M-33" };
  }
  // An image without a description keeps none when the writer leaves it empty (BR-39).
  const kept = description === "" && c.description === null ? null : description;
  const tr = state.tr.setNodeAttribute(c.pos, "description", kept)
    .setNodeAttribute(c.pos, "title", newTitle)
    .setMeta(STRUCTURE_COMMAND, true);
  return { tr: tr.setSelection(NodeSelection.create(tr.doc, c.pos)), ...hint };
}
