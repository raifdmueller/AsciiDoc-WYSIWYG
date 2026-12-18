/**
 * Editing rules (ADR-004, ADR-007): one transaction guard enforces what the writer may change,
 * whatever the input path (keyboard, paste, drop, IME). Paragraphs may change, split, join, appear
 * and vanish; every other block stays unchanged and in its place (BR-17, REQ-050).
 */
import { baseKeymap, chainCommands, toggleMark } from "prosemirror-commands";
import { GapCursor, gapCursor } from "prosemirror-gapcursor";
import { history, isHistoryTransaction, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { Fragment, type Mark, type Node as PMNode, Slice } from "prosemirror-model";
import {
  type Command,
  type EditorState,
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
} from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import {
  backspaceAtItemStart,
  enterInEmptyItem,
  indentItem,
  isSeparator,
  listRules,
  listSemantics,
  outdentItem,
} from "./lists.ts";
import {
  boxRules,
  boxSemantics,
  emptyBoxPlaceholder,
  fencesPair,
  headingInBox,
  isFence,
  leaveBox,
} from "./boxes.ts";
import { codeKeys } from "./code.ts";
import { clearCells, inCell, inTable, isTable, sameTableShape, tablePlugins } from "./tables.ts";
import { addRowAtEnd, tableKeysPlugin } from "./table-commands.ts";
import {
  changedSpan,
  inCode,
  isCode,
  isImage,
  isPicture,
  isText,
  selectionEditable,
  type Span,
  STRUCTURE_COMMAND,
} from "./editor-nodes.ts";
import { closesCode } from "./model/code-writer.ts";
import { P } from "./model/patterns.ts";
import type { MessageId } from "./messages.ts";
import { refusedInLinkText } from "./model/inline.ts";

export type HintSink = (hint: MessageId) => void;

/** BR-28: undo and redo cover the last 200 edits. */
export const UNDO_DEPTH = 200;
/** REQ-083: the largest paste, in UTF-8 bytes and in lines. */
export const PASTE_MAX_BYTES = 1024 * 1024;
export const PASTE_MAX_LINES = 5000;
/** REQ-053: the placeholder of an empty paragraph. */
export const EMPTY_PLACEHOLDER = "Empty paragraphs are not saved.";

export interface EditingOptions {
  onHint: HintSink;
  /** The key of the next new paragraph (BR-28). */
  nextKey: number;
  /** Ctrl+K: the link dialog opens (REQ-059); main.ts shows it. */
  onLink?: () => void;
  /** Enter on a selected picture: the picture dialog opens (REQ-104); editor-app.ts shows it. */
  onPicture?: () => void;
}

export function editingPlugins(opts: EditingOptions): Plugin[] {
  const enter = chainCommands(
    openPicture(opts.onPicture),
    refuseOutside(opts.onHint),
    enterInEmptyItem,
    leaveBox,
    leaveAdmonition,
    splitParagraph,
  );
  const backward = chainCommands(
    deletePicture,
    deleteAtom("backward"),
    backspaceAtItemStart,
    joinParagraphs("backward"),
  );
  const forward = chainCommands(deletePicture, deleteAtom("forward"), joinParagraphs("forward"));
  const nothing: Command = () => true;
  return [
    history({ depth: UNDO_DEPTH }),
    ...codeKeys(),
    ...tablePlugins(() => opts.onHint("M-05"), addRowAtEnd(opts.onHint)),
    keymap({
      "Enter": enter,
      // R1 creates no hard line breaks: Shift+Enter is Enter (keyboard map).
      "Shift-Enter": enter,
      "Mod-Enter": enter,
      "Backspace": backward,
      "Mod-Backspace": backward,
      "Shift-Backspace": backward,
      "Delete": forward,
      "Mod-Delete": forward,
      // REQ-065: in a list item; elsewhere the browser keeps the keys.
      "Tab": indentItem,
      "Shift-Tab": outdentItem,
      // REQ-058, REQ-088: formatting; the browser's own formatting would bypass the model.
      "Mod-b": toggleFormat("strong"),
      "Mod-i": toggleFormat("emphasis"),
      "Shift-Mod-m": toggleFormat("monospace"),
      "Mod-u": nothing,
      // REQ-088: Link and Open (#34) are the editor's; the browser's own action never runs.
      "Mod-k": () => {
        opts.onLink?.();
        return true;
      },
      "Mod-o": nothing,
      "Mod-z": undo,
      "Mod-y": redo,
      "Shift-Mod-z": redo,
    }),
    keymap(baseKeymap),
    gapCursor(),
    gapRules(),
    uniqueKeys(opts.nextKey),
    tableKeysPlugin(),
    listRules(),
    listSemantics(),
    boxRules(),
    boxSemantics(),
    transactionGuard(opts.onHint),
    inputOutsideParagraphs(opts.onHint),
    linkTextInput(opts.onHint),
    plainTextInput(opts.onHint),
    placeholder(),
  ];
}

const isParagraph = (node: PMNode | null | undefined) => node?.type.name === "paragraph";
const isHeading = (node: PMNode | null | undefined) => node?.type.name === "heading";
/** A block with text the writer edits: a paragraph, an editable heading or a list item. */

/**
 * REQ-058: Bold, Italic or Monospace on the selection, only where the text is editable and not
 * link text (BR-22).
 */
export function toggleFormat(mark: "strong" | "emphasis" | "monospace"): Command {
  return (state, dispatch) => {
    if (!formattable(state)) return true;
    return toggleMark(state.schema.marks[mark])(state, dispatch);
  };
}

/** REQ-058, REQ-077, BR-22: Bold, Italic and Monospace apply here, in a cell too (REQ-099). */
export function formattable(state: EditorState): boolean {
  return (selectionEditable(state) || inCell(state)) &&
    state.selection.$from.parent.inlineContent && !touchesLink(state);
}

/** A link with its own text, or a bare web address that is its own text (editor-view.ts). */
export const isLinkMark = (mark: Mark) => mark.type.name === "link" || mark.type.name === "url";

/**
 * BR-22: the text typed at the cursor would be link text, or the selection holds link text.
 */
export function touchesLink(state: EditorState): boolean {
  const { empty, $from, from, to } = state.selection;
  if (empty) return (state.storedMarks ?? $from.marks()).some(isLinkMark);
  let link = false;
  state.doc.nodesBetween(from, to, (node) => {
    if (node.isInline && node.marks.some(isLinkMark)) link = true;
  });
  return link;
}

/** REQ-059: typed or pasted text with a VR-13 character never becomes link text (M-16). */
function linkTextInput(onHint: HintSink): Plugin {
  return new Plugin({
    props: {
      handleTextInput(view, _from, _to, text) {
        if (!touchesLink(view.state) || !refusedInLinkText(text)) return false;
        onHint("M-16");
        return true;
      },
    },
  });
}

/**
 * REQ-050, REQ-114, REQ-099: the selection is a place to type: editable text, text in one code
 * block, or text in one editable cell.
 */
const typeable = (state: EditorState) => selectionEditable(state) || inCode(state) || inCell(state);

/**
 * REQ-050: stops typing and deleting before the browser changes the DOM when the selection touches
 * another block. Browsers apply typed text to the DOM first; a transaction rejected afterwards would
 * leave the typed text on screen.
 */
export function inputOutsideParagraphs(onHint: HintSink): Plugin {
  const refuse = () => {
    onHint("M-05");
    return true;
  };
  return new Plugin({
    props: {
      handleKeyPress: (view) => !typeable(view.state) && refuse(),
      handleDOMEvents: {
        beforeinput: (view, event) => {
          const type = (event as InputEvent).inputType;
          if (typeable(view.state) || !/^(insert|delete)/.test(type)) return false;
          event.preventDefault();
          return refuse();
        },
      },
    },
  });
}

/**
 * BR-17, REQ-050: rejects every transaction that changes, removes, adds or moves a fixed block;
 * BR-18: that removes, empties or makes text of a heading with metadata; BR-24: that makes a heading
 * skip a level where none did; BR-32: that puts a heading into a box; REQ-135: after which the
 * fences of the boxes do not pair up. BR-31: fences change only by a box command, or by undo and
 * redo, which return to a document the editor had. BR-40, BR-36: code blocks and tables are managed
 * like fences, and their text changes only on its own; REQ-116: no line of code ends the block
 * (M-23).
 */
export function transactionGuard(onHint: HintSink): Plugin {
  return new Plugin({
    filterTransaction(tr, state) {
      if (!tr.docChanged) return true;
      const before = state.doc;
      const after = tr.doc;
      const span = changedSpan(before, after);
      const structureFree = tr.getMeta(STRUCTURE_COMMAND) === true || isHistoryTransaction(tr);
      if (codeClosed(after, span)) {
        onHint("M-23");
        return false;
      }
      if (
        (structureFree || managedTextChangesAlone(before, after, span)) &&
        fixedBlocksKept(before, after, structureFree) &&
        headingsWithMetadataKept(before, after, span) &&
        !breaksSectionSequence(before, after, span) &&
        !headingInBox(after, span.start, span.afterEnd) && fencesPair(after)
      ) {
        return true;
      }
      onHint("M-05");
      return false;
    },
  });
}

/** REQ-116: a code block among the changed blocks has a line that would end it. */
export function codeClosed(after: PMNode, span: Span): boolean {
  for (let i = span.start; i < span.afterEnd; i++) {
    const node = after.child(i);
    if (isCode(node) && closesCode(node.textContent, node.attrs.delimiter)) return true;
  }
  return false;
}

/** Blocks whose text changes only on its own: code blocks and tables. */
const managedText = (node: PMNode) => isCode(node) || isTable(node);

/** The code and table nodes among the top-level blocks `from` to `to` of `doc`. */
function managedTextIn(doc: PMNode, from: number, to: number): PMNode[] {
  const nodes: PMNode[] = [];
  for (let i = from; i < to; i++) if (managedText(doc.child(i))) nodes.push(doc.child(i));
  return nodes;
}

/**
 * BR-40, BR-36: typing changes the text of a code block or a table only on its own: text never
 * moves between them and the blocks around them. Either every code block and table among the
 * changed blocks stays as it was, or the change is one of them, with the same key and managed
 * pieces (a table's rows and cells: `fixedBlocksKept`).
 */
export function managedTextChangesAlone(before: PMNode, after: PMNode, span: Span): boolean {
  const old = managedTextIn(before, span.start, span.beforeEnd);
  const now = managedTextIn(after, span.start, span.afterEnd);
  if (old.length === now.length && old.every((n, i) => n.eq(now[i]))) return true;
  if (span.beforeEnd - span.start !== 1 || span.afterEnd - span.start !== 1) return false;
  const [a, b] = [before.child(span.start), after.child(span.start)];
  return managedText(a) && a.hasMarkup(b.type, b.attrs);
}

/** BR-18, REQ-057: every heading with metadata is still a heading with text, at a level it may have. */
export function headingsWithMetadataKept(
  before: PMNode,
  after: PMNode,
  span = changedSpan(before, after),
): boolean {
  const kept = new Map<number, PMNode>();
  for (let i = span.start; i < span.afterEnd; i++) {
    const node = after.child(i);
    if (node.type.name === "heading" && node.attrs.blockId !== null) {
      kept.set(node.attrs.blockId, node);
    }
  }
  for (let i = span.start; i < span.beforeEnd; i++) {
    const node = before.child(i);
    if (node.type.name !== "heading" || node.attrs.style === "all") continue;
    const now = kept.get(node.attrs.blockId);
    if (now === undefined || now.content.size === 0) return false;
    if (node.attrs.style === "none" && now.attrs.level !== node.attrs.level) return false;
  }
  return true;
}

/** A heading Asciidoctor will see: an emptied heading is not written (BR-16), so it does not count. */
export const isSectionHeading = (node: PMNode) =>
  (node.type.name === "heading" && node.content.size > 0) || node.type.name === "fixedHeading";

/**
 * BR-24: the headings from block `from` to `to`, and the first heading after `to`, whose level is
 * more than one deeper than the heading before them (the document title, which comes first, is
 * level 0), by their key and level.
 */
function sectionBreaks(doc: PMNode, from: number, to: number): Set<string> {
  let previous = 0;
  for (let i = from - 1; i >= 0; i--) {
    if (isSectionHeading(doc.child(i))) {
      previous = doc.child(i).attrs.level;
      break;
    }
  }
  const breaks = new Set<string>();
  for (let i = from; i < doc.childCount; i++) {
    const node = doc.child(i);
    if (!isSectionHeading(node)) continue;
    if (node.attrs.level > previous + 1) breaks.add(`${node.attrs.blockId}:${node.attrs.level}`);
    previous = node.attrs.level;
    // Past the changed blocks, only the first heading can change: its previous level is new.
    if (i >= to) break;
  }
  return breaks;
}

/** BR-24: `after` has a heading that skips a level which did not skip it in `before`. */
export function breaksSectionSequence(
  before: PMNode,
  after: PMNode,
  span = changedSpan(before, after),
): boolean {
  const old = sectionBreaks(before, span.start, span.beforeEnd);
  return [...sectionBreaks(after, span.start, span.afterEnd)].some((b) => !old.has(b));
}

/**
 * The blocks other than paragraphs, editable headings, list items and list separators are the same,
 * in the same order; code blocks keep their key and managed pieces, their text may change; tables
 * keep their rows, cells and locked cells, the text of other cells may change (BR-36).
 * Separators come and go with the lists around them (BR-25); with `structureFree`, fences and code
 * blocks too (BR-31, BR-40).
 */
export function fixedBlocksKept(before: PMNode, after: PMNode, structureFree = false): boolean {
  const managed = (node: PMNode) => isFence(node) || isCode(node) || isTable(node) || isImage(node);
  const free = (node: PMNode) =>
    isText(node) || isSeparator(node) || (structureFree && managed(node));
  let j = 0;
  const nextFixed = () => {
    while (j < after.childCount && free(after.child(j))) j++;
    return j < after.childCount ? after.child(j++) : null;
  };
  for (let i = 0; i < before.childCount; i++) {
    const a = before.child(i);
    if (free(a)) continue;
    const b = nextFixed();
    if (b === null) return false;
    const kept = isCode(a) || isImage(a)
      ? a.hasMarkup(b.type, b.attrs)
      : isTable(a)
      ? a === b || sameTableShape(a, b)
      : a === b || a.eq(b);
    if (!kept) return false;
  }
  return nextFixed() === null;
}

/** REQ-050: Enter on a selection that touches another block changes nothing and says why. */
export function refuseOutside(onHint: HintSink): Command {
  return (state) => {
    if (selectionEditable(state)) return false;
    if (state.selection instanceof TextSelection) onHint("M-05");
    return true;
  };
}

/**
 * REQ-095: Enter in an empty admonition paragraph turns it into a paragraph with the same key, as
 * Enter in an empty item leaves the list (REQ-064).
 */
export const leaveAdmonition: Command = (state, dispatch) => {
  const sel = state.selection;
  if (!(sel instanceof TextSelection) || !sel.empty) return false;
  const node = sel.$from.parent;
  if (node.type.name !== "admonition" || node.content.size > 0) return false;
  dispatch?.(
    state.tr.setNodeMarkup(sel.$from.before(), state.schema.nodes.paragraph, {
      blockId: node.attrs.blockId,
    }),
  );
  return true;
};

/**
 * REQ-048, REQ-064, REQ-095, BR-16: Enter splits the paragraph, heading, admonition paragraph or
 * list item at the cursor and drops the whitespace at the cut; at its end the new part is an empty
 * block. The part after the cut of a heading or an admonition paragraph is a paragraph; that of an
 * item an item at the same level. At the start of a non-empty block, an empty paragraph, or an
 * empty item for an item, goes before it instead.
 */
export const splitParagraph: Command = (state, dispatch) => {
  const sel = state.selection;
  if (!(sel instanceof TextSelection)) return true;
  const { $from } = sel;
  if (sel.empty && $from.parentOffset === 0 && $from.parent.content.size > 0) {
    const { item, paragraph } = state.schema.nodes;
    const parent = $from.parent;
    const node = parent.type === item
      ? item.create({ list: parent.attrs.list, level: parent.attrs.level })
      : paragraph.create();
    dispatch?.(state.tr.insert($from.before(), node));
    return true;
  }
  if (!dispatch) return true;
  const tr = state.tr.deleteSelection();
  const $cut = tr.selection.$from;
  const start = $cut.start();
  // An inline atom counts as one character that is no whitespace.
  const text = $cut.parent.textBetween(0, $cut.parent.content.size, undefined, "\ufffc");
  let from = $cut.parentOffset;
  let to = from;
  while (from > 0 && /\s/.test(text[from - 1])) from--;
  while (to < text.length && /\s/.test(text[to])) to++;
  const toParagraph = ["heading", "admonition"].includes($cut.parent.type.name);
  tr.delete(start + from, start + to).split(
    start + from,
    1,
    toParagraph ? [{ type: state.schema.nodes.paragraph }] : undefined,
  );
  dispatch(tr.setSelection(TextSelection.create(tr.doc, start + from + 2)).scrollIntoView());
  return true;
};

/** REQ-104: Enter on a selected picture, block or inline, opens the picture dialog. */
export function openPicture(onPicture: (() => void) | undefined): Command {
  return (state) => {
    const sel = state.selection;
    if (!(sel instanceof NodeSelection) || !isPicture(sel.node)) return false;
    onPicture?.();
    return true;
  };
}

/** REQ-107: Backspace or Delete on a selected block image removes it as a whole. */
export const deletePicture: Command = (state, dispatch) => {
  const sel = state.selection;
  if (!(sel instanceof NodeSelection) || !isImage(sel.node)) return false;
  dispatch?.(state.tr.deleteSelection().setMeta(STRUCTURE_COMMAND, true).scrollIntoView());
  return true;
};

/** REQ-061: Backspace directly after an inline atom and Delete directly before it remove it whole. */
export function deleteAtom(direction: "backward" | "forward"): Command {
  return (state, dispatch) => {
    const { empty, $from } = state.selection;
    if (!empty || !isText($from.parent)) return false;
    const node = direction === "backward" ? $from.nodeBefore : $from.nodeAfter;
    if (node?.type.name !== "atom") return false;
    const from = direction === "backward" ? $from.pos - node.nodeSize : $from.pos;
    dispatch?.(state.tr.delete(from, from + node.nodeSize).scrollIntoView());
    return true;
  };
}

/**
 * REQ-049, BR-16, BR-17: Backspace at the start and Delete at the end of a paragraph or heading
 * join it with the paragraph or heading next to it, into the first of the two; the joined text
 * reads with one space at the join. Next to any other block, hidden ones included, nothing happens.
 * The transaction guard refuses a join that removes a heading with metadata or breaks BR-24.
 */
export function joinParagraphs(direction: "backward" | "forward"): Command {
  return (state, dispatch) => {
    const sel = state.selection;
    if (!(sel instanceof TextSelection) || !sel.empty || !isText(sel.$from.parent)) {
      return false;
    }
    const { $from } = sel;
    const backward = direction === "backward";
    if ($from.parentOffset !== (backward ? 0 : $from.parent.content.size)) return false;
    const index = $from.index(0) + (backward ? -1 : 1);
    const other = state.doc.maybeChild(index);
    if (!isText(other)) return true;
    if (dispatch) {
      const [first, second] = backward ? [other!, $from.parent] : [$from.parent, other!];
      const boundary = backward ? $from.before() : $from.after();
      const space = first.content.size > 0 && second.content.size > 0 &&
        !/\s$/.test(first.textContent) && !/^\s/.test(second.textContent);
      const tr = state.tr.join(boundary);
      if (space) tr.insert(boundary - 1, state.schema.text(" "));
      tr.setSelection(TextSelection.create(tr.doc, boundary - 1)).scrollIntoView();
      dispatch(tr);
    }
    return true;
  };
}

/**
 * REQ-051: where the gap cursor may stand. A new paragraph goes directly before the next shown
 * block, after any hidden blocks, and never before an attached block or the header.
 */
export function gapAllowed(doc: PMNode, pos: number): boolean {
  const index = doc.resolve(pos).index(0);
  const after = doc.maybeChild(index);
  if (after === null || after === undefined) return true;
  if (after.type.name === "hidden" || after.attrs.attached === true) return false;
  // REQ-132: a paragraph here would end a list that Asciidoctor continues with this item.
  return !(index > 0 && startsItem(after) && listOpenAfter(doc, index - 1));
}

/** REQ-132: a list item, editable or read-only. */
function startsItem(node: PMNode): boolean {
  if (node.type.name === "item") return true;
  return node.type.name === "readonly" && P.LIST.test(node.attrs.source.split("\n", 1)[0]);
}

/**
 * REQ-132: whether Asciidoctor may still be inside a list after the block at `index`: the block is
 * an item, or attached to one through blocks attached in turn. Hidden blocks count like any other:
 * a comment or `//-` after a blank line ends the list, one that touches the block before does not.
 */
function listOpenAfter(doc: PMNode, index: number): boolean {
  for (let i = index; i >= 0; i--) {
    const node = doc.child(i);
    if (startsItem(node)) return true;
    if (node.attrs.attached !== true) return false;
  }
  return false;
}

const shown = (node: PMNode) => node.type.name !== "hidden";

/** The selection near `pos` that is no forbidden gap and no hidden block, moving in `dir`. */
function settle(doc: PMNode, pos: number, dir: 1 | -1): Selection {
  let index = doc.resolve(pos).index(0);
  if (dir < 0) index--;
  while (index >= 0 && index < doc.childCount && !shown(doc.child(index))) index += dir;
  if (index < 0 || index >= doc.childCount) {
    const end = dir < 0 ? 0 : doc.content.size;
    return gapAllowed(doc, end) && dir > 0
      ? new GapCursor(doc.resolve(end))
      : Selection.near(doc.resolve(end), -dir);
  }
  let start = 0;
  for (let i = 0; i < index; i++) start += doc.child(i).nodeSize;
  const node = doc.child(index);
  if (isText(node) || isCode(node)) {
    return TextSelection.create(doc, dir > 0 ? start + 1 : start + node.nodeSize - 1);
  }
  // REQ-097: into a table's first or last cell.
  if (isTable(node)) {
    const inside = Selection.findFrom(
      doc.resolve(dir > 0 ? start + 1 : start + node.nodeSize - 1),
      dir,
      true,
    );
    if (inside !== null) return inside;
  }
  return NodeSelection.create(doc, start);
}

/** REQ-051: a gap cursor at a forbidden place or a selected hidden block moves on to a shown block. */
export function gapRules(): Plugin {
  return new Plugin({
    appendTransaction(_trs, old, state) {
      const sel = state.selection;
      const hidden = sel instanceof NodeSelection && !shown(sel.node);
      if (!hidden && !(sel instanceof GapCursor && !gapAllowed(state.doc, sel.from))) return null;
      const dir = sel.from <= old.selection.from ? -1 : 1;
      return state.tr.setSelection(settle(state.doc, hidden ? sel.to : sel.from, dir));
    },
    props: {
      // REQ-051: typing at a gap cursor creates a paragraph with the typed character, at the key
      // down instead of the browser's own input. Made in one step with the text, or left to the
      // browser, WebKit or Chromium put the next characters before the first one.
      handleKeyDown(view, event) {
        const sel = view.state.selection;
        if (!(sel instanceof GapCursor) || event.key.length !== 1) return false;
        if (event.ctrlKey || event.metaKey || event.altKey) return false;
        // Two steps: the gap cursor's hidden selection ends before the text arrives.
        view.dispatch(paragraphAtGap(view.state));
        view.dispatch(view.state.tr.insertText(event.key));
        return true;
      },
      // Text that arrives without a key down (input methods, tests) at a gap cursor.
      handleTextInput(view, from, to, text) {
        const sel = view.state.selection;
        if (!(sel instanceof GapCursor) || from !== to || from !== sel.from) return false;
        const tr = paragraphAtGap(view.state);
        view.dispatch(tr.insertText(text));
        return true;
      },
    },
  });
}

/** REQ-051: an empty paragraph at the gap cursor, the caret in it. */
export function paragraphAtGap(state: EditorState) {
  const at = state.selection.from;
  const tr = state.tr.insert(at, state.schema.nodes.paragraph.create());
  return tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView();
}

/**
 * BR-28: every paragraph has a key of its own; a new or split-off paragraph gets a fresh one, and
 * so does a new fence, code block or table, as part of its command (BR-31).
 */
export function uniqueKeys(firstFree: number): Plugin {
  const key = new PluginKey<number>("uniqueKeys");
  return new Plugin({
    key,
    state: { init: () => firstFree, apply: (tr, next) => tr.getMeta(key) ?? next },
    appendTransaction(trs, _old, state) {
      if (!trs.some((tr) => tr.docChanged)) return null;
      const seen = new Set<number>();
      let next = key.getState(state)!;
      const tr = state.tr;
      let pos = 0;
      let managed = false;
      state.doc.forEach((node) => {
        const id = node.attrs.blockId as number | null;
        const piece = isFence(node) || isCode(node) || isTable(node) || isImage(node);
        const own = isText(node) || node.attrs.separator === "added" || piece;
        if (own && (id === null || seen.has(id))) {
          tr.setNodeAttribute(pos, "blockId", next++);
          managed ||= piece;
        } else if (id !== null) seen.add(id);
        pos += node.nodeSize;
      });
      if (managed) tr.setMeta(STRUCTURE_COMMAND, true);
      return tr.docChanged ? tr.setMeta(key, next) : null;
    },
  });
}

/**
 * REQ-053: the placeholder of top-level block `index` if it is an empty paragraph; in an empty box,
 * the box's placeholder (UC-07 2a, BR-33).
 */
export function placeholderAt(doc: PMNode, index: number): string | null {
  const node = doc.child(index);
  if (!isParagraph(node) || node.content.size > 0) return null;
  return emptyBoxPlaceholder(doc, index) ?? EMPTY_PLACEHOLDER;
}

/** REQ-053: an empty paragraph shows the placeholder. */
function placeholder(): Plugin {
  return new Plugin({
    props: {
      decorations(state) {
        const marks: Decoration[] = [];
        let pos = 0;
        state.doc.forEach((node, _pos, index) => {
          const text = isParagraph(node) && node.content.size === 0
            ? placeholderAt(state.doc, index)
            : null;
          if (text !== null) {
            marks.push(
              Decoration.node(pos, pos + node.nodeSize, {
                class: "empty",
                "data-placeholder": text,
              }),
            );
          }
          pos += node.nodeSize;
        });
        return marks.length === 0 ? null : DecorationSet.create(state.doc, marks);
      },
    },
  });
}

/**
 * REQ-052: pasted text as lines. `\r\n`, `\r`, U+0085, U+2028, U+2029, vertical tab and form feed
 * break lines; other control characters and the bidirectional controls of VR-13 vanish, because a
 * lone carriage return would change the line ending (BR-13) and bidi controls hide text.
 */
export function pastedLines(raw: string): string[] {
  return raw
    .replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, "\n")
    // deno-lint-ignore no-control-regex
    .replace(/[\u0000-\u0008\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]/g, "")
    .split("\n");
}

/** REQ-083: a paste over 1 MiB or 5,000 lines is refused. */
export function pasteTooLarge(raw: string): boolean {
  if (raw.length > PASTE_MAX_BYTES || new TextEncoder().encode(raw).length > PASTE_MAX_BYTES) {
    return true;
  }
  const lines = pastedLines(raw);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines.length > PASTE_MAX_LINES;
}

/**
 * REQ-052: the first line goes at the cursor, each further non-empty line becomes a paragraph, and
 * the text after the cursor follows the last line. In a heading, a cell (REQ-131) or in link text
 * the lines are joined with spaces.
 */
export function pasteText(state: EditorState, raw: string) {
  const lines = pastedLines(raw);
  const oneLine = touchesLink(state) || isHeading(state.selection.$from.parent) || inCell(state);
  const [first, ...rest] = oneLine ? [lines.join(" ")] : lines;
  const further = rest.filter((line) => line.trim() !== "");
  if (further.length === 0) return first === "" ? null : state.tr.insertText(first);
  const { paragraph } = state.schema.nodes;
  const node = (text: string) =>
    paragraph.create(null, text === "" ? null : state.schema.text(text));
  const slice = new Slice(Fragment.from([node(first), ...further.map(node)]), 1, 1);
  return state.tr.replaceSelection(slice);
}

/** REQ-052, REQ-083, REQ-009: paste inserts plain text as paragraphs; drops are ignored. */
function plainTextInput(onHint: HintSink): Plugin {
  return new Plugin({
    props: {
      handleDOMEvents: {
        paste: (view, event) => {
          event.preventDefault();
          const raw = event.clipboardData?.getData("text/plain") ?? "";
          if (pasteTooLarge(raw)) {
            onHint("M-21");
            return true;
          }
          // REQ-114: in code, pasted text goes in literally, line breaks included.
          if (inCode(view.state)) {
            view.dispatch(view.state.tr.insertText(pastedLines(raw).join("\n")).scrollIntoView());
            return true;
          }
          // REQ-131: over several cells, the pasted line goes into the first editable one.
          if (inTable(view.state) && !inCell(view.state)) {
            const tr = clearCells(view.state, pastedLines(raw).join(" "));
            if (tr === null) onHint("M-05");
            else view.dispatch(tr);
            return true;
          }
          if (!selectionEditable(view.state) && !inCell(view.state)) {
            onHint("M-05");
            return true;
          }
          if (touchesLink(view.state) && refusedInLinkText(raw)) {
            onHint("M-16");
            return true;
          }
          const tr = pasteText(view.state, raw);
          if (tr !== null) view.dispatch(tr.scrollIntoView());
          return true;
        },
        drop: (_view, event) => {
          event.preventDefault();
          return true;
        },
      },
    },
  });
}
