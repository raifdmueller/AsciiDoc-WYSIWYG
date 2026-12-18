/**
 * Tables in the editor (UC-08, ADR-011, #72): the only module that imports prosemirror-tables
 * (layer-boundary test). The writer edits the text of cells as in a paragraph; typing leaves the
 * table's rows, columns, header and locked cells as they are (BR-35, BR-36): only the table
 * commands change them (table-commands.ts). prosemirror-tables gives cell selection and moving
 * between cells with the arrow keys; merging, splitting and resizing cells stay off.
 */
import type { Node as PMNode } from "prosemirror-model";
import { keymap } from "prosemirror-keymap";
import {
  type Command,
  type EditorState,
  Plugin,
  type Selection,
  TextSelection,
  type Transaction,
} from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import { CellSelection, nextCell, tableEditing } from "prosemirror-tables";

export const isTable = (node: PMNode | null | undefined) => node?.type.name === "table";
export const isCell = (node: PMNode | null | undefined) => node?.type.name === "tableCell";
const isLocked = (node: PMNode) => isCell(node) && node.attrs.locked === true;

/** REQ-099: the selection is text in one cell that is not locked. */
export function inCell(state: EditorState): boolean {
  const sel = state.selection;
  return sel instanceof TextSelection && isCell(sel.$from.parent) &&
    !isLocked(sel.$from.parent) && sel.$from.sameParent(sel.$to);
}

/** The selection lies in a table: in a cell, or over several cells. */
export function inTable(state: EditorState): boolean {
  const sel = state.selection;
  return sel instanceof CellSelection || isCell(sel.$from.parent) || isCell(sel.$to.parent);
}

/** REQ-131: a selection of the cells from the one at `anchor` to the one at `head` (positions before them). */
export function cellSelection(doc: PMNode, anchor: number, head: number): Selection {
  return CellSelection.create(doc, anchor, head);
}

/**
 * BR-36, ADR-011: `b` is table `a` with other cell text only: the same key and managed pieces,
 * the same rows and cells with the same attributes, and locked cells unchanged.
 */
export function sameTableShape(a: PMNode, b: PMNode): boolean {
  if (!a.hasMarkup(b.type, b.attrs) || a.childCount !== b.childCount) return false;
  for (let r = 0; r < a.childCount; r++) {
    const [ra, rb] = [a.child(r), b.child(r)];
    if (!ra.hasMarkup(rb.type, rb.attrs) || ra.childCount !== rb.childCount) return false;
    for (let c = 0; c < ra.childCount; c++) {
      const [ca, cb] = [ra.child(c), rb.child(c)];
      if (!ca.hasMarkup(cb.type, cb.attrs)) return false;
      if (isLocked(ca) && ca !== cb && !ca.content.eq(cb.content)) return false;
    }
  }
  return true;
}

/** The positions of the cells of the table at `tablePos`, in reading order. */
function cellPositions(table: PMNode, tablePos: number): number[] {
  const out: number[] = [];
  let pos = tablePos + 1;
  table.forEach((row) => {
    let p = pos + 1;
    row.forEach((cell) => {
      out.push(p);
      p += cell.nodeSize;
    });
    pos += row.nodeSize;
  });
  return out;
}

/** The cell around the selection's head, with its table: depths from the cell up. */
function cellAround(
  state: EditorState,
): { cellPos: number; table: PMNode; tablePos: number } | null {
  const sel = state.selection;
  const $pos = sel instanceof CellSelection ? sel.$headCell : sel.$head;
  for (let d = $pos.depth; d > 0; d--) {
    if ($pos.node(d).type.name === "tableRow") {
      // A CellSelection's $headCell points before the cell, at the depth of its row.
      const cellPos = d === $pos.depth ? $pos.pos : $pos.before(d + 1);
      return { cellPos, table: $pos.node(d - 1), tablePos: $pos.before(d - 1) };
    }
  }
  return null;
}

/** The cell at the selection's head: its table with position, its row and its column. */
export function cellAt(
  state: EditorState,
): { table: PMNode; tablePos: number; row: number; col: number } | null {
  const sel = state.selection;
  const $pos = sel instanceof CellSelection ? sel.$headCell : sel.$head;
  for (let d = $pos.depth; d > 0; d--) {
    if ($pos.node(d).type.name === "tableRow") {
      return {
        table: $pos.node(d - 1),
        tablePos: $pos.before(d - 1),
        row: $pos.index(d - 1),
        col: $pos.index(d),
      };
    }
  }
  return null;
}

/**
 * REQ-097: Tab moves the cursor to the start of the next cell, Shift+Tab to the previous one.
 * Past the last cell `atEnd` runs: for Tab, it adds a row (REQ-100); Shift+Tab has none.
 */
export function goToCell(dir: 1 | -1, atEnd?: Command): Command {
  return (state, dispatch, view) => {
    const around = cellAround(state);
    if (around === null) return false;
    const cells = cellPositions(around.table, around.tablePos);
    const target = cells[cells.indexOf(around.cellPos) + dir];
    if (target === undefined && atEnd !== undefined) {
      atEnd(state, dispatch, view);
    } else if (target !== undefined) {
      dispatch?.(
        state.tr.setSelection(TextSelection.create(state.doc, target + 1)).scrollIntoView(),
      );
    }
    return true;
  };
}

/**
 * REQ-131: Shift+arrow at the edge of a cell selects the cell and its neighbour in that direction,
 * as in Word; selected cells grow by a cell, and at the table's edge they stay selected.
 * prosemirror-tables does the first step only for cells that hold paragraphs; ours hold text.
 */
export function selectCells(axis: "horiz" | "vert", dir: 1 | -1): Command {
  return (state, dispatch, view) => {
    const sel = state.selection;
    if (sel instanceof CellSelection) {
      const $head = nextCell(sel.$headCell, axis, dir);
      if ($head !== null) {
        dispatch?.(state.tr.setSelection(new CellSelection(sel.$anchorCell, $head)));
      }
      return true;
    }
    if (!(sel instanceof TextSelection) || !isCell(sel.$head.parent) || view === undefined) {
      return false;
    }
    const side = axis === "vert" ? (dir > 0 ? "down" : "up") : (dir > 0 ? "right" : "left");
    if (!view.endOfTextblock(side)) return false;
    const $cell = state.doc.resolve(sel.$head.before());
    const $next = nextCell($cell, axis, dir);
    if ($next === null) return false;
    dispatch?.(state.tr.setSelection(new CellSelection($cell, $next)));
    return true;
  };
}

/**
 * REQ-131: over several cells, typing and deleting empty the editable cells; typed text goes into
 * the first of them, and the cursor after it. Locked cells keep their text. Null without a cell
 * selection or an editable cell in it.
 */
export function clearCells(state: EditorState, text = ""): Transaction | null {
  const sel = state.selection;
  if (!(sel instanceof CellSelection)) return null;
  const cells: { node: PMNode; pos: number }[] = [];
  sel.forEachCell((node, pos) => {
    if (!isLocked(node)) cells.push({ node, pos });
  });
  if (cells.length === 0) return null;
  cells.sort((a, b) => a.pos - b.pos);
  const tr = state.tr;
  for (const { node, pos } of [...cells].reverse()) {
    if (node.content.size > 0) tr.delete(pos + 1, pos + 1 + node.content.size);
  }
  const first = cells[0].pos + 1;
  if (text !== "") tr.insertText(text, first);
  return tr.setSelection(TextSelection.create(tr.doc, first + text.length)).scrollIntoView();
}

/**
 * The plugins of tables; before the editor's own keymap, which they take precedence over. `atEnd`
 * is what Tab does in a table's last cell.
 */
export function tablePlugins(onLocked: () => void, atEnd?: Command): Plugin[] {
  const nothing: Command = (state) => inTable(state);
  const clear: Command = (state, dispatch) => {
    if (!(state.selection instanceof CellSelection)) return false;
    const tr = clearCells(state);
    if (tr === null) onLocked();
    else dispatch?.(tr);
    return true;
  };
  return [
    keymap({
      "Tab": goToCell(1, atEnd),
      "Shift-Tab": goToCell(-1),
      "Shift-ArrowLeft": selectCells("horiz", -1),
      "Shift-ArrowRight": selectCells("horiz", 1),
      "Shift-ArrowUp": selectCells("vert", -1),
      "Shift-ArrowDown": selectCells("vert", 1),
      // REQ-099: a cell holds one line; Enter changes nothing.
      "Enter": nothing,
      "Shift-Enter": nothing,
      "Mod-Enter": nothing,
      "Backspace": clear,
      "Delete": clear,
      "Mod-Backspace": clear,
      "Mod-Delete": clear,
    }),
    new Plugin({
      props: {
        // REQ-131: a character typed over several cells.
        handleKeyDown(view, event) {
          if (!(view.state.selection instanceof CellSelection) || event.key.length !== 1) {
            return false;
          }
          if (event.ctrlKey || event.metaKey || event.altKey) return false;
          const tr = clearCells(view.state, event.key);
          if (tr === null) onLocked();
          else view.dispatch(tr);
          return true;
        },
        // REQ-098: a locked cell with the cursor in it says that it is not editable yet.
        decorations(state) {
          const { $from } = state.selection;
          for (let d = $from.depth; d > 0; d--) {
            const node = $from.node(d);
            if (isLocked(node)) {
              const pos = $from.before(d);
              return DecorationSet.create(state.doc, [
                Decoration.node(pos, pos + node.nodeSize, { class: "focused" }),
              ]);
            }
          }
          return null;
        },
      },
    }),
    tableEditing(),
  ];
}
