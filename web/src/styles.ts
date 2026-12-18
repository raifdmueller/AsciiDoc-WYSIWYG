/**
 * Style menu (REQ-055 to REQ-057, BR-24, REQ-095): Normal text, Heading 1 to 3 and the five
 * admonition kinds for the block at the cursor, with Heading 4 or 5 shown only as the current style.
 * The kinds are offered for a paragraph and an admonition paragraph only (BR-34). No DOM: main.ts
 * draws it.
 */
import type { Node as PMNode } from "prosemirror-model";
import { type EditorState, TextSelection, type Transaction } from "prosemirror-state";
import { boxAround } from "./boxes.ts";
import { isSectionHeading } from "./editing.ts";
import { selectionEditable } from "./editor-nodes.ts";
import { MAX_LEVEL } from "./model/headings.ts";
import { ADMONITION_LABELS, type AdmonitionLabel } from "./model/document.ts";
import { admonitionName } from "./messages.ts";

/** "normal", a heading level (1 is `==`) or an admonition kind (C-15). */
export type StyleChoice = "normal" | number | AdmonitionLabel;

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

const CHOICES: StyleChoice[] = ["normal", 1, 2, 3, 4, 5, ...ADMONITION_LABELS];
const isKind = (c: StyleChoice): c is AdmonitionLabel => typeof c === "string" && c !== "normal";
/** The deepest level the menu offers as a choice; deeper levels only show as current. */
const OFFERED = 3;

export const styleLabel = (c: StyleChoice) =>
  c === "normal" ? "Normal text" : isKind(c) ? admonitionName(c) : `Heading ${c}`;

/** The paragraph or editable heading that holds the whole selection, with its position. */
interface Block {
  node: PMNode;
  pos: number;
  /** Its index among the top-level blocks. */
  index: number;
}

function blockAtCursor(state: EditorState): Block | null {
  const sel = state.selection;
  if (!(sel instanceof TextSelection) || !selectionEditable(state)) return null;
  if (sel.$from.parent !== sel.$to.parent) return null;
  return { node: sel.$from.parent, pos: sel.$from.before(), index: sel.$from.index(0) };
}

/** REQ-057: whether the style menu can be used at all; cheap enough for every keystroke. */
export function styleMenuEnabled(state: EditorState): boolean {
  const block = blockAtCursor(state);
  return block !== null && block.node.attrs.style !== "none";
}

/** REQ-055 to REQ-057: the menu for the block at the cursor. */
export function styleMenu(state: EditorState): StyleMenu {
  const block = blockAtCursor(state);
  const current: StyleChoice | null = block === null
    ? null
    : block.node.type.name === "heading"
    ? block.node.attrs.level
    : block.node.type.name === "admonition"
    ? block.node.attrs.label
    : "normal";
  const locked = block === null || block.node.attrs.style === "none";
  const options = CHOICES.map((value): StyleOption => {
    const shown = typeof value === "string" || value <= OFFERED || value === current;
    const enabled = !locked && shown && value !== current && allowed(state.doc, block, value);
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
  if (typeof choice === "number" && (choice < 1 || choice > MAX_LEVEL)) return null;
  if (!allowed(state.doc, block, choice)) return null;
  const { node, pos } = block;
  const { paragraph, heading, admonition } = state.schema.nodes;
  if (isKind(choice)) {
    return state.tr.setNodeMarkup(pos, admonition, {
      blockId: node.attrs.blockId,
      label: choice,
      attached: node.attrs.attached ?? false,
    });
  }
  return choice === "normal"
    ? state.tr.setNodeMarkup(pos, paragraph, { blockId: node.attrs.blockId })
    : state.tr.setNodeMarkup(pos, heading, {
      blockId: node.attrs.blockId,
      level: choice,
      style: node.type === heading ? node.attrs.style : "all",
      attached: node.attrs.attached ?? false,
    });
}

/**
 * Whether the transaction guard lets the block become `choice` (BR-18, BR-24), worked out without
 * building the transaction: the menu asks for every option on every keystroke (REQ-082).
 */
function allowed(doc: PMNode, block: Block, choice: StyleChoice): boolean {
  const { node, index } = block;
  // BR-34: a paragraph or an admonition paragraph gains, changes or loses its label.
  if (isKind(choice)) return node.type.name === "paragraph" || node.type.name === "admonition";
  // REQ-091, BR-32: Asciidoctor reads no section inside a box.
  if (choice !== "normal" && boxAround(doc, index) !== null) return false;
  const level = node.type.name === "heading" ? node.attrs.level as number : null;
  // BR-18: a heading with metadata stays a heading (the guard keeps its text from emptying).
  if (level !== null && node.attrs.style !== "all" && choice === "normal") return false;
  let previous = 0;
  for (let i = index - 1; i >= 0; i--) {
    if (isSectionHeading(doc.child(i))) {
      previous = doc.child(i).attrs.level;
      break;
    }
  }
  // BR-24: the block must not skip a level, unless it already did at the same level.
  if (choice !== "normal" && choice > previous + 1 && choice !== level) return false;
  // Nor may the next heading start to skip one.
  for (let i = index + 1; i < doc.childCount; i++) {
    const next = doc.child(i);
    if (!isSectionHeading(next)) continue;
    const before = level ?? previous;
    const after = choice === "normal" ? previous : choice;
    return !(next.attrs.level > after + 1 && next.attrs.level <= before + 1);
  }
  return true;
}
