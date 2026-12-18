/**
 * Link dialog logic (UC-04 steps 4–7, REQ-059, BR-21, BR-22): what the dialog edits, and the
 * transactions it applies. No DOM: main.ts shows the dialog, the tests drive these functions.
 */
import type { Mark, Node as PMNode, ResolvedPos } from "prosemirror-model";
import { type EditorState, TextSelection, type Transaction } from "prosemirror-state";
import { isLinkMark } from "./editing.ts";
import { selectionEditable } from "./editor-nodes.ts";
import { inCell } from "./tables.ts";
import { isPlainLinkText, isReadableTarget } from "./model/inline.ts";

/** What the link dialog works on. */
export type LinkContext =
  /** Link is disabled (REQ-059: several blocks, an inline atom, no editable text). */
  | { readonly kind: "none" }
  /** An existing link from `from` to `to`; `bare` when its text is its address. */
  | {
    readonly kind: "edit";
    readonly from: number;
    readonly to: number;
    readonly target: string;
    readonly bare: boolean;
  }
  /** A new link on the text from `from` to `to`; text null: the dialog asks for it. */
  | {
    readonly kind: "new";
    readonly from: number;
    readonly to: number;
    readonly text: string | null;
  };

export type LinkOutcome = { readonly tr: Transaction } | { readonly error: "M-15" | "M-16" };

const NONE: LinkContext = { kind: "none" };
/** VR-12: what a web address may contain. `_` and `~` are encoded afterwards (VR-15). */
const ADDRESS = /^https?:\/\/[A-Za-z0-9._~:/?#@!&()%,;=-]+$/i;
const MAX_ADDRESS = 2048;

/** VR-12: the target for a web address the writer entered, or null (M-15). */
export function webAddress(input: string): string | null {
  const address = input.trim();
  if (!ADDRESS.test(address) || address.split("#").length > 2) return null;
  const scheme = address.indexOf(":");
  // `-` and `.` in runs Asciidoctor would replace (`--`, `...`) are encoded like `_` and `~`;
  // what is left that it would still change is refused (Fagan C-01).
  const target = address.slice(0, scheme).toLowerCase() +
    address.slice(scheme).replaceAll("_", "%5F").replaceAll("~", "%7E")
      .replace(/-{2,}/g, (run) => "%2D".repeat(run.length))
      .replace(/\.{3,}/g, (run) => "%2E".repeat(run.length));
  return target.length <= MAX_ADDRESS && isReadableTarget(target) ? target : null;
}

/** The link around the cursor or the selection, if the selection lies within one. */
function linkAround(state: EditorState): Extract<LinkContext, { kind: "edit" }> | null {
  const { $from, empty, to } = state.selection;
  const parent = $from.parent;
  // The text typed at the cursor would join this link; else the link right after the cursor.
  const typed = empty ? $from.marks().find(isLinkMark) : undefined;
  const at = typed !== undefined ? nodeBefore($from) : $from.index();
  if (at < 0 || at >= parent.childCount) return null;
  const mark = typed ?? parent.child(at).marks.find(isLinkMark);
  if (mark === undefined) return null;
  const range = markRange(parent, $from.start(), at, mark);
  if (range.to < to) return null;
  return {
    kind: "edit",
    ...range,
    target: mark.attrs.target,
    bare: mark.type.name === "url",
  };
}

function nodeBefore($pos: ResolvedPos): number {
  return $pos.textOffset > 0 ? $pos.index() : $pos.index() - 1;
}

/** The positions of the neighbouring children of `parent` that carry `mark`, around child `at`. */
function markRange(parent: PMNode, start: number, at: number, mark: Mark) {
  let first = at;
  let last = at;
  while (first > 0 && mark.isInSet(parent.child(first - 1).marks)) first--;
  while (last < parent.childCount - 1 && mark.isInSet(parent.child(last + 1).marks)) last++;
  let from = start;
  for (let i = 0; i < first; i++) from += parent.child(i).nodeSize;
  let to = from;
  for (let i = first; i <= last; i++) to += parent.child(i).nodeSize;
  return { from, to };
}

/** REQ-059: what the link dialog would work on now. */
export function linkContext(state: EditorState): LinkContext {
  const sel = state.selection;
  if (!(sel instanceof TextSelection) || !(selectionEditable(state) || inCell(state))) return NONE;
  if (sel.$from.parent !== sel.$to.parent) return NONE;
  let atom = false;
  state.doc.nodesBetween(sel.from, sel.to, (node) => {
    if (node.type.name === "atom") atom = true;
  });
  if (atom) return NONE;
  const link = linkAround(state);
  if (link !== null) return link;
  if (sel.empty) return { kind: "new", from: sel.from, to: sel.from, text: null };
  // BR-22: a link starts at the start of a word.
  const { $from } = sel;
  const text = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
  let offset = $from.parentOffset;
  while (offset > 0 && !/[\s\ufffc]/.test(text[offset - 1])) offset--;
  const from = $from.start() + offset;
  return { kind: "new", from, to: sel.to, text: state.doc.textBetween(from, sel.to) };
}

/**
 * Ctrl+K or the Link control: moves a new link's selection to the start of its word and returns
 * what the dialog works on, or null where Link is disabled.
 */
export function startLink(
  state: EditorState,
  dispatch: (tr: Transaction) => void,
): Exclude<LinkContext, { kind: "none" }> | null {
  const context = linkContext(state);
  if (context.kind === "none") return null;
  if (context.kind === "new" && context.text !== null && context.from !== state.selection.from) {
    dispatch(state.tr.setSelection(TextSelection.create(state.doc, context.from, context.to)));
  }
  return context;
}

/**
 * The writer confirms the dialog with `address`, and `text` if the dialog asked for it. Checks
 * VR-12, then VR-13; a new link removes other formatting from its text (BR-22).
 */
export function applyLink(state: EditorState, address: string, text?: string): LinkOutcome {
  const context = linkContext(state);
  if (context.kind === "none") throw new Error("Link is disabled here");
  const { link, url } = state.schema.marks;
  if (context.kind === "edit") {
    // An existing target that is no web address may stay as it is (BR-21).
    const target = address === context.target ? context.target : webAddress(address);
    if (target === null) return { error: "M-15" };
    const tr = state.tr;
    if (context.bare) {
      tr.replaceWith(context.from, context.to, state.schema.text(target, [url.create({ target })]));
    } else {
      tr.removeMark(context.from, context.to, link).addMark(
        context.from,
        context.to,
        link.create({ target }),
      );
    }
    return { tr };
  }
  const target = webAddress(address);
  if (target === null) return { error: "M-15" };
  const linkText = context.text ?? text ?? "";
  if (!isPlainLinkText(linkText) || linkText.includes("\n")) return { error: "M-16" };
  const mark = (linkText === target ? url : link).create({ target });
  if (context.text !== null) {
    const tr = state.tr.removeMark(context.from, context.to).addMark(
      context.from,
      context.to,
      mark,
    );
    return { tr };
  }
  return { tr: insertLink(state, context.from, linkText, mark) };
}

/**
 * A link at the cursor, as a word of its own (BR-22): a space goes before it after a word, and
 * after it before a word. The writer types on after the link, outside it.
 */
function insertLink(state: EditorState, at: number, text: string, mark: Mark): Transaction {
  const $at = state.doc.resolve(at);
  const parent = $at.parent;
  const before = parent.textBetween(0, $at.parentOffset, undefined, "\ufffc");
  const after = parent.textBetween($at.parentOffset, parent.content.size, undefined, "\ufffc");
  const spaceBefore = before !== "" && !/\s$/.test(before);
  const spaceAfter = /^[^\s.,;:!?)]/.test(after);
  const space = () => state.schema.text(" ");
  const nodes = [
    ...(spaceBefore ? [space()] : []),
    state.schema.text(text, [mark]),
    ...(spaceAfter ? [space()] : []),
  ];
  const tr = state.tr.insert(at, nodes);
  const end = at + text.length + (spaceBefore ? 1 : 0);
  return tr.setSelection(TextSelection.create(tr.doc, end)).setStoredMarks([]);
}

/** "Remove link": the text stays, without the link. */
export function removeLink(state: EditorState): Transaction {
  const context = linkContext(state);
  if (context.kind !== "edit") throw new Error("no link here");
  const { link, url } = state.schema.marks;
  return state.tr.removeMark(context.from, context.to, link).removeMark(
    context.from,
    context.to,
    url,
  );
}
