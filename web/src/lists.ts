/**
 * Lists in the editor (UC-05, REQ-063 to REQ-067, BR-25): list items are flat text blocks with a
 * list kind and a level; nested items are the items after an item that are deeper than it. The
 * commands change kinds and levels; `listRules` keeps every list valid after any change: the first
 * item at level 1, no item more than one level deeper than the one before it, and a separator line
 * `//-` between two lists of different kinds (BR-25, REQ-066).
 */
import type { Node as PMNode } from "prosemirror-model";
import {
  type Command,
  type EditorState,
  Plugin,
  TextSelection,
  type Transaction,
} from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import { changedSpan, isText, selectionEditable } from "./editor-nodes.ts";
import type { ListKind } from "./model/document.ts";

/** BR-25: lists have at most five levels. */
export const MAX_LIST_LEVEL = 5;

export const isItem = (node: PMNode | null | undefined) => node?.type.name === "item";

/** A separator line of the base (`base`) or one the editor added (`added`); null for other hidden blocks. */
export type SeparatorKind = "base" | "added" | null;

export const isSeparator = (node: PMNode | null | undefined) =>
  node?.type.name === "hidden" && node.attrs.separator !== null;

const isEmptyText = (node: PMNode) => isText(node) && node.content.size === 0;

/** The position of every top-level block, and the end of the document. */
function positions(doc: PMNode): number[] {
  const result: number[] = [];
  let pos = 0;
  doc.forEach((node) => {
    result.push(pos);
    pos += node.nodeSize;
  });
  result.push(pos);
  return result;
}

/** The item that holds the whole selection, with its index; null outside items. */
function itemAtCursor(state: EditorState): { node: PMNode; index: number } | null {
  const sel = state.selection;
  if (!(sel instanceof TextSelection) || !selectionEditable(state)) return null;
  if (sel.$from.parent !== sel.$to.parent || !isItem(sel.$from.parent)) return null;
  return { node: sel.$from.parent, index: sel.$from.index(0) };
}

/** REQ-065: the end (exclusive) of the item at `index` and its nested items. */
function nestedEnd(doc: PMNode, index: number): number {
  const level = doc.child(index).attrs.level;
  let end = index + 1;
  while (end < doc.childCount && isItem(doc.child(end)) && doc.child(end).attrs.level > level) {
    end++;
  }
  return end;
}

/** The item at `index` and its nested items, `delta` levels deeper. */
function shift(state: EditorState, index: number, delta: number): Transaction {
  const pos = positions(state.doc);
  const tr = state.tr;
  for (let i = index; i < nestedEnd(state.doc, index); i++) {
    tr.setNodeAttribute(pos[i], "level", state.doc.child(i).attrs.level + delta);
  }
  return tr;
}

/** The item at `index` as a paragraph; its nested items then start a list of their own (`listRules`). */
function toParagraph(state: EditorState, index: number): Transaction {
  const node = state.doc.child(index);
  return state.tr.setNodeMarkup(positions(state.doc)[index], state.schema.nodes.paragraph, {
    blockId: node.attrs.blockId,
  });
}

/**
 * REQ-065: Tab indents the item at the cursor and its nested items by one level, if the item before
 * it is at least at its level and no item would go deeper than level 5. Outside items the browser
 * keeps the key.
 */
export const indentItem: Command = (state, dispatch) => {
  const item = itemAtCursor(state);
  if (item === null) return false;
  const { doc } = state;
  const before = doc.maybeChild(item.index - 1);
  if (!isItem(before) || before!.attrs.list !== item.node.attrs.list) return true;
  if (before!.attrs.level < item.node.attrs.level) return true;
  for (let i = item.index; i < nestedEnd(doc, item.index); i++) {
    if (doc.child(i).attrs.level >= MAX_LIST_LEVEL) return true;
  }
  dispatch?.(shift(state, item.index, 1).scrollIntoView());
  return true;
};

/**
 * REQ-065: Shift+Tab outdents the item at the cursor and its nested items by one level; at level 1
 * the item becomes a paragraph and its nested items a list after it.
 */
export const outdentItem: Command = (state, dispatch) => {
  const item = itemAtCursor(state);
  if (item === null) return false;
  const tr = item.node.attrs.level > 1
    ? shift(state, item.index, -1)
    : toParagraph(state, item.index);
  dispatch?.(tr.scrollIntoView());
  return true;
};

/** REQ-064: Enter in an empty item ends the list at level 1 and outdents a nested item. */
export const enterInEmptyItem: Command = (state, dispatch) => {
  const item = itemAtCursor(state);
  if (item === null || item.node.content.size > 0) return false;
  return outdentItem(state, dispatch);
};

/** REQ-067: Backspace at the start of an item outdents it, as Shift+Tab does. */
export const backspaceAtItemStart: Command = (state, dispatch) => {
  const item = itemAtCursor(state);
  if (item === null || !state.selection.empty || state.selection.$from.parentOffset > 0) {
    return false;
  }
  return outdentItem(state, dispatch);
};

/** The top-level blocks the selection touches, if the selection is a place to type. */
function selectedRange(state: EditorState): [number, number] | null {
  if (!(state.selection instanceof TextSelection) || !selectionEditable(state)) return null;
  return [state.selection.$from.index(0), state.selection.$to.index(0) + 1];
}

/** REQ-063, REQ-077: Bulleted list and Numbered list are active where every selected block is such an item. */
export function listActive(state: EditorState, list: ListKind): boolean {
  const range = selectedRange(state);
  if (range === null) return false;
  for (let i = range[0]; i < range[1]; i++) {
    const node = state.doc.child(i);
    if (!isItem(node) || node.attrs.list !== list) return false;
  }
  return true;
}

/** REQ-063, REQ-077: the list controls need a place to type. */
export function listEnabled(state: EditorState): boolean {
  return selectedRange(state) !== null;
}

/**
 * REQ-063: Bulleted list or Numbered list. Selected items of that kind become paragraphs. Otherwise
 * selected paragraphs and headings become items of that kind at level 1, and selected items of the
 * other kind change their kind together with their nested items.
 */
export function toggleList(list: ListKind): Command {
  return (state, dispatch) => {
    const range = selectedRange(state);
    if (range === null) return false;
    const { doc } = state;
    const pos = positions(doc);
    const tr = state.tr;
    const { paragraph, item } = state.schema.nodes;
    if (listActive(state, list)) {
      for (let i = range[0]; i < range[1]; i++) {
        tr.setNodeMarkup(pos[i], paragraph, { blockId: doc.child(i).attrs.blockId });
      }
    } else {
      let i = range[0];
      while (i < range[1]) {
        const node = doc.child(i);
        if (!isItem(node)) {
          tr.setNodeMarkup(pos[i], item, {
            blockId: node.attrs.blockId,
            list,
            level: 1,
            attached: node.attrs.attached ?? false,
          });
          i++;
        } else if (node.attrs.list === list) i++;
        else {
          const end = nestedEnd(doc, i);
          for (; i < end; i++) tr.setNodeAttribute(pos[i], "list", list);
        }
      }
    }
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/** One change of `listRules`, at a block position of the new document. */
type Fix =
  | { pos: number; level: number }
  | { pos: number; insert: true }
  | { pos: number; remove: number };

/**
 * BR-25, REQ-065, REQ-066: after every change, around the blocks it changed, each list starts at
 * level 1 and no item is more than one level deeper than the item before it: a deeper item moves up
 * with its nested items. Two lists of different kinds that only empty blocks separate get a
 * separator line before the second; a separator between two lists of the same kind goes if an edit
 * gave them the same kind or if the editor added it, and an added one goes once it no longer lies
 * between two lists.
 */
export function listRules(): Plugin {
  return new Plugin({
    appendTransaction(trs, old, state) {
      if (!trs.some((tr) => tr.docChanged)) return null;
      const fixes = listFixes(old.doc, state.doc);
      if (fixes.length === 0) return null;
      const tr = state.tr;
      const { hidden } = state.schema.nodes;
      // From the end, so that earlier positions stay valid.
      for (const fix of fixes.sort((a, b) => b.pos - a.pos)) {
        if ("level" in fix) tr.setNodeAttribute(fix.pos, "level", fix.level);
        else if ("insert" in fix) {
          tr.insert(fix.pos, hidden.create({ blockId: null, separator: "added" }));
        } else tr.delete(fix.pos, fix.pos + fix.remove);
      }
      return tr;
    },
  });
}

/** The fixes of `listRules` for the change from `before` to `after`. */
export function listFixes(before: PMNode, after: PMNode): Fix[] {
  const span = changedSpan(before, after);
  const inList = (n: PMNode) => isItem(n) || isEmptyText(n) || isSeparator(n);
  let from = span.start;
  while (from > 0 && inList(after.child(from - 1))) from--;
  let to = span.afterEnd;
  while (to < after.childCount && inList(after.child(to))) to++;
  // The kinds the items had before the change, by key: a separator stays between lists that
  // already had the same kind (REQ-066).
  const kinds = new Map<number, ListKind>();
  const oldTo = span.beforeEnd + (to - span.afterEnd);
  for (let i = from; i < oldTo && i < before.childCount; i++) {
    const node = before.child(i);
    if (isItem(node) && node.attrs.blockId !== null) kinds.set(node.attrs.blockId, node.attrs.list);
  }
  const pos = positions(after);
  const fixes: Fix[] = [];
  // Levels: within each run of items of one kind; empty blocks do not end a run.
  let stack: { level: number; now: number }[] = [];
  let kind: ListKind | null = null;
  // Separators: the last item, and the separators after it.
  let last: PMNode | null = null;
  let separators: number[] = [];
  for (let i = from; i < to; i++) {
    const node = after.child(i);
    if (isItem(node)) {
      if (node.attrs.list !== kind) stack = [];
      kind = node.attrs.list;
      while (stack.length > 0 && stack[stack.length - 1].level >= node.attrs.level) stack.pop();
      const now = (stack.length > 0 ? stack[stack.length - 1].now : 0) + 1;
      stack.push({ level: node.attrs.level, now });
      if (now !== node.attrs.level) fixes.push({ pos: pos[i], level: now });
      // An empty item is not written (BR-18): it neither ends nor starts a list.
      if (node.content.size === 0) continue;
      if (last !== null) {
        fixes.push(...separatorFixes(last, node, separators, pos, after, kinds, i));
      } else fixes.push(...addedOnly(separators, pos, after));
      last = node;
      separators = [];
    } else if (isSeparator(node)) {
      stack = [];
      kind = null;
      separators.push(i);
    } else if (!isEmptyText(node)) {
      fixes.push(...addedOnly(separators, pos, after));
      stack = [];
      kind = null;
      last = null;
      separators = [];
    }
  }
  // Separators after the last list lie before another block or at the end.
  fixes.push(...addedOnly(separators, pos, after));
  return fixes;
}

/** Separators the editor added that no longer lie between two lists go. */
function addedOnly(separators: number[], pos: number[], doc: PMNode): Fix[] {
  return separators
    .filter((i) => doc.child(i).attrs.separator === "added")
    .map((i) => ({ pos: pos[i], remove: doc.child(i).nodeSize }));
}

function separatorFixes(
  last: PMNode,
  node: PMNode,
  separators: number[],
  pos: number[],
  doc: PMNode,
  kinds: ReadonlyMap<number, ListKind>,
  index: number,
): Fix[] {
  if (last.attrs.list !== node.attrs.list) {
    return separators.length === 0 ? [{ pos: pos[index], insert: true }] : [];
  }
  const sameBefore = kinds.get(last.attrs.blockId) === last.attrs.list &&
    kinds.get(node.attrs.blockId) === node.attrs.list;
  return separators
    .filter((i) => doc.child(i).attrs.separator === "added" || !sameBefore)
    .map((i) => ({ pos: pos[i], remove: doc.child(i).nodeSize }));
}

/** REQ-089: one item of a list as assistive technology sees it. */
export interface ItemSemantics {
  pos: number;
  level: number;
  /** Position among the items of its level under the same parent item, from 1. */
  posinset: number;
  setsize: number;
}

/** REQ-089: a run of consecutive items, which Asciidoctor reads as one list; `start` is its first item. */
export interface ListRun {
  start: number;
  items: ItemSemantics[];
}

/**
 * REQ-089: the lists of the document. Any block other than an item ends a list. A set is the items
 * of one level between two items of a lower level.
 */
export function listStructure(doc: PMNode): ListRun[] {
  const runs: ListRun[] = [];
  let run: ListRun | null = null;
  let open: ItemSemantics[][] = [];
  doc.forEach((node, pos) => {
    if (!isItem(node)) {
      run = null;
      return;
    }
    if (run === null) {
      run = { start: pos, items: [] };
      runs.push(run);
      open = [];
    }
    const level: number = node.attrs.level;
    open.length = Math.min(open.length, level + 1);
    const set = open[level] ??= [];
    const item = { pos, level, posinset: set.length + 1, setsize: 0 };
    set.push(item);
    for (const sibling of set) sibling.setsize = set.length;
    run.items.push(item);
  });
  return runs;
}

/**
 * REQ-089, R-23: shows the flat items to assistive technology as lists. A zero-size element with
 * `role="list"` before each run owns its items through `aria-owns`; each item gets
 * `role="listitem"`, its level, position and set size. The document stays flat (ADR-007).
 */
export function listSemantics(prefix = "aw"): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    state: {
      init: (_, state) => listDecorations(state.doc, prefix),
      apply: (tr, old) => tr.docChanged ? listDecorations(tr.doc, prefix) : old,
    },
    props: {
      decorations(state) {
        return this.getState(state);
      },
    },
  });
}

/**
 * REQ-089, REQ-090: the element id of the owner of the list that holds item `index` at `pos`, named
 * after the list's first item, so that a box can own the list as a whole.
 */
export function listOwnerId(doc: PMNode, index: number, pos: number, prefix = "aw"): string {
  let first = index;
  while (first > 0 && isItem(doc.child(first - 1))) {
    first--;
    pos -= doc.child(first).nodeSize;
  }
  return `${prefix}-list-${doc.child(first).attrs.blockId ?? `at-${pos}`}`;
}

function listDecorations(doc: PMNode, prefix: string): DecorationSet {
  const decorations: Decoration[] = [];
  for (const run of listStructure(doc)) {
    const ids = run.items.map((item) => {
      const node = doc.nodeAt(item.pos)!;
      const id = `${prefix}-item-${node.attrs.blockId ?? `at-${item.pos}`}`;
      decorations.push(Decoration.node(item.pos, item.pos + node.nodeSize, {
        id,
        role: "listitem",
        "aria-level": String(item.level),
        "aria-posinset": String(item.posinset),
        "aria-setsize": String(item.setsize),
      }));
      return id;
    });
    const owns = ids.join(" ");
    const first = doc.nodeAt(run.start)!;
    const ownerId = `${prefix}-list-${first.attrs.blockId ?? `at-${run.start}`}`;
    decorations.push(Decoration.widget(run.start, () => {
      const owner = document.createElement("span");
      owner.className = "list-owner";
      owner.id = ownerId;
      owner.setAttribute("role", "list");
      owner.setAttribute("aria-owns", owns);
      owner.contentEditable = "false";
      return owner;
    }, { key: `list:${ownerId}:${owns}`, side: -1, ignoreSelection: true }));
  }
  return DecorationSet.create(doc, decorations);
}
