/**
 * Style menu (REQ-055 to REQ-057, BR-24): Normal text and Heading 1 to 3 for the block at the
 * cursor, with Heading 4 or 5 shown only as the current style. No DOM: main.ts draws it.
 */
import type { Node as PMNode } from "prosemirror-model";
import { type EditorState, TextSelection, type Transaction } from "prosemirror-state";
import { breaksSectionSequence, headingsWithMetadataKept, selectionEditable } from "./editing.ts";
import { MAX_LEVEL } from "./model/headings.ts";

/** "normal" or a heading level (1 is `==`). */
export type StyleChoice = "normal" | number;

export interface StyleOption {
  readonly value: StyleChoice;
  readonly label: string;
  /** Levels 4 and 5 are shown only as the current style (REQ-055). */
  readonly shown: boolean;
  readonly enabled: boolean;
}

export interface StyleMenu {
  readonly enabled: boolean;
  /** The style of the block at the cursor; null outside editable text. */
  readonly current: StyleChoice | null;
  readonly options: readonly StyleOption[];
}

const CHOICES: StyleChoice[] = ["normal", 1, 2, 3, 4, 5];
/** The deepest level the menu offers as a choice; deeper levels only show as current. */
const OFFERED = 3;

export const styleLabel = (c: StyleChoice) => c === "normal" ? "Normal text" : `Heading ${c}`;

/** The paragraph or editable heading that holds the whole selection, with its position. */
function blockAtCursor(state: EditorState): { node: PMNode; pos: number } | null {
  const sel = state.selection;
  if (!(sel instanceof TextSelection) || !selectionEditable(state)) return null;
  if (sel.$from.parent !== sel.$to.parent) return null;
  return { node: sel.$from.parent, pos: sel.$from.before() };
}

/** REQ-055 to REQ-057: the menu for the block at the cursor. */
export function styleMenu(state: EditorState): StyleMenu {
  const block = blockAtCursor(state);
  const current: StyleChoice | null = block === null
    ? null
    : block.node.type.name === "heading"
    ? block.node.attrs.level
    : "normal";
  const locked = block === null || block.node.attrs.style === "none";
  const options = CHOICES.map((value): StyleOption => {
    const shown = value === "normal" || value <= OFFERED || value === current;
    const enabled = !locked && shown && value !== current && applyStyle(state, value) !== null;
    return { value, label: styleLabel(value), shown, enabled };
  });
  return { enabled: !locked, current, options };
}

/**
 * The block at the cursor in `choice`, or null if the menu does not offer it: the block keeps its
 * key and its text; a paragraph of several lines becomes a heading of one line when written
 * (BR-16). Null where BR-18 or BR-24 would break.
 */
export function applyStyle(state: EditorState, choice: StyleChoice): Transaction | null {
  const block = blockAtCursor(state);
  if (block === null || block.node.attrs.style === "none") return null;
  if (choice !== "normal" && (choice < 1 || choice > MAX_LEVEL)) return null;
  const { node, pos } = block;
  const { paragraph, heading } = state.schema.nodes;
  const tr = choice === "normal"
    ? state.tr.setNodeMarkup(pos, paragraph, { blockId: node.attrs.blockId })
    : state.tr.setNodeMarkup(pos, heading, {
      blockId: node.attrs.blockId,
      level: choice,
      style: node.type === heading ? node.attrs.style : "all",
      attached: node.attrs.attached ?? false,
    });
  if (!headingsWithMetadataKept(state.doc, tr.doc)) return null;
  if (breaksSectionSequence(state.doc, tr.doc)) return null;
  return tr;
}
