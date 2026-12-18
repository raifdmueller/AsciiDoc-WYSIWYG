/**
 * Table commands (UC-08 steps 3 to 5, 8a, 8b, #73): the Table menu inserts and deletes rows and
 * columns at the cursor's cell and deletes the table (REQ-100, REQ-101); *Insert* > *Table* adds a
 * new one; Tab in the last cell adds a row. Each command is one transaction, and so one undo step
 * (REQ-102). Only these commands change the shape of a table: the transaction guard lets them pass
 * with `STRUCTURE_COMMAND` set (BR-31, BR-36). New rows and columns come without keys; `tableKeys`
 * gives them fresh ones, which the Session maps to the rows and columns of the saved table (BR-28).
 */
import { Fragment, type Node as PMNode } from "prosemirror-model";
import {
  type Command,
  type EditorState,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type Transaction,
} from "prosemirror-state";
import { changedSpan, STRUCTURE_COMMAND } from "./editor-nodes.ts";
import { codeInsertPos } from "./code-commands.ts";
import type { MessageId } from "./messages.ts";
import { MAX_TABLE_CELLS, MAX_TABLE_COLUMNS } from "./model/table-reader.ts";
import { cellAt, isTable } from "./tables.ts";

/** REQ-100: the commands of the Table menu. */
export type TableAction =
  | "rowAbove"
  | "rowBelow"
  | "deleteRow"
  | "columnLeft"
  | "columnRight"
  | "deleteColumn"
  | "deleteTable";

/** REQ-100: which commands the Table menu offers at the cursor. */
export type TableMenu = Record<TableAction, boolean>;

type At = NonNullable<ReturnType<typeof cellAt>>;

/**
 * REQ-100, BR-35, D-R2-11: the Table menu at the cursor's cell; null outside a table. No row goes
 * above the header row and the header row stays; the only body row and the only column stay; no
 * row or column takes the table over its limits.
 */
export function tableMenu(state: EditorState): TableMenu | null {
  const at = cellAt(state);
  if (at === null) return null;
  const { table, row } = at;
  const rows = table.childCount;
  const width = table.child(0).childCount;
  const header = table.attrs.header === true;
  const inHeader = header && row === 0;
  const moreRows = (rows + 1) * width <= MAX_TABLE_CELLS;
  const moreCols = width < MAX_TABLE_COLUMNS && rows * (width + 1) <= MAX_TABLE_CELLS;
  return {
    rowAbove: !inHeader && moreRows,
    rowBelow: moreRows,
    deleteRow: !inHeader && rows - (header ? 1 : 0) > 1,
    columnLeft: moreCols,
    columnRight: moreCols,
    deleteColumn: width > 1,
    deleteTable: true,
  };
}

/** REQ-100, REQ-101: the command behind a choice in the Table menu; false where it is not offered. */
export function tableAction(action: TableAction): Command {
  return (state, dispatch) => {
    if (tableMenu(state)?.[action] !== true) return false;
    if (dispatch) {
      const tr = ACTIONS[action](state.tr, cellAt(state)!);
      dispatch(tr.setMeta(STRUCTURE_COMMAND, true).scrollIntoView());
    }
    return true;
  };
}

/**
 * REQ-100: Tab in the last cell adds a row and moves to its first cell; at the table's limit it
 * changes nothing and says why (M-34).
 */
export function addRowAtEnd(onHint: (hint: MessageId) => void): Command {
  return (state, dispatch, view) => {
    if (tableAction("rowBelow")(state, dispatch, view)) return true;
    onHint("M-34");
    return true;
  };
}

const ACTIONS: Record<TableAction, (tr: Transaction, at: At) => Transaction> = {
  rowAbove: (tr, at) => withRow(tr, at, at.row),
  rowBelow: (tr, at) => withRow(tr, at, at.row + 1),
  deleteRow: withoutRow,
  columnLeft: (tr, at) => withColumn(tr, at, at.col),
  columnRight: (tr, at) => withColumn(tr, at, at.col + 1),
  deleteColumn: withoutColumn,
  deleteTable: (tr, at) => {
    tr.delete(at.tablePos, at.tablePos + at.table.nodeSize);
    return tr.setSelection(
      Selection.near(tr.doc.resolve(Math.min(at.tablePos, tr.doc.content.size)), -1),
    );
  },
};

/** The position before row `r` of the table at `tablePos`. */
function rowPos(table: PMNode, tablePos: number, r: number): number {
  let pos = tablePos + 1;
  for (let i = 0; i < r; i++) pos += table.child(i).nodeSize;
  return pos;
}

/** The position before cell `c` of the row at `pos`. */
function cellPos(row: PMNode, pos: number, c: number): number {
  let p = pos + 1;
  for (let i = 0; i < c; i++) p += row.child(i).nodeSize;
  return p;
}

/** The cursor at the start, or the end, of the cell before position `pos` of `tr.doc`. */
function into(tr: Transaction, pos: number, end = false): Transaction {
  const cell = tr.doc.nodeAt(pos)!;
  return tr.setSelection(TextSelection.create(tr.doc, pos + 1 + (end ? cell.content.size : 0)));
}

/**
 * A new empty cell that looks like `like`: its alignment and style, as the writer gives a new
 * column its neighbour's `cols` entry (D-R2-12). It is a header cell in the header row.
 */
function newCell(like: PMNode, colId: number | null, header: boolean): PMNode {
  const { halign, valign, style } = like.attrs;
  return like.type.create({ colId, header, halign, valign, style });
}

/** BR-36: a new row at index `r`, the cursor in its first cell. */
function withRow(tr: Transaction, at: At, r: number): Transaction {
  const { table, tablePos } = at;
  // A body row next to the new one gives its look; the header row only without another one.
  const header = table.attrs.header === true;
  const like = table.child(Math.min(Math.max(r - 1, header ? 1 : 0), table.childCount - 1));
  const cells: PMNode[] = [];
  like.forEach((cell) => cells.push(newCell(cell, cell.attrs.colId, false)));
  const row = like.type.create({ rowId: null }, cells);
  const pos = rowPos(table, tablePos, r);
  tr.insert(pos, row);
  return into(tr, pos + 1);
}

/** BR-36: the cursor's row goes; the cursor to its column in the row that takes its place. */
function withoutRow(tr: Transaction, at: At): Transaction {
  const { table, tablePos, row, col } = at;
  const pos = rowPos(table, tablePos, row);
  tr.delete(pos, pos + table.child(row).nodeSize);
  const next = row < table.childCount - 1 ? row : row - 1;
  const after = tr.doc.nodeAt(tablePos)!;
  return into(tr, cellPos(after.child(next), rowPos(after, tablePos, next), col));
}

/** BR-36, D-R2-12: a new column at index `c`, the cursor in its cell of the cursor's row. */
function withColumn(tr: Transaction, at: At, c: number): Transaction {
  const { table, tablePos } = at;
  const header = table.attrs.header === true;
  table.forEach((row, offset, r) => {
    const pos = cellPos(row, tr.mapping.map(tablePos + 1 + offset), c);
    tr.insert(pos, newCell(row.child(Math.max(c - 1, 0)), null, header && r === 0));
  });
  const widths = table.attrs.widths as number[] | null;
  if (widths !== null) {
    const copied = [...widths.slice(0, c), widths[Math.max(c - 1, 0)], ...widths.slice(c)];
    tr.setNodeAttribute(tablePos, "widths", normalized(copied));
  }
  const after = tr.doc.nodeAt(tablePos)!;
  return into(tr, cellPos(after.child(at.row), rowPos(after, tablePos, at.row), c));
}

/** BR-36: the cursor's column goes; the cursor to the start of the next cell, else the end of the previous. */
function withoutColumn(tr: Transaction, at: At): Transaction {
  const { table, tablePos, col } = at;
  table.forEach((row, offset) => {
    const pos = cellPos(row, tr.mapping.map(tablePos + 1 + offset), col);
    tr.delete(pos, pos + row.child(col).nodeSize);
  });
  const widths = table.attrs.widths as number[] | null;
  if (widths !== null) {
    tr.setNodeAttribute(tablePos, "widths", normalized(widths.filter((_, i) => i !== col)));
  }
  const after = tr.doc.nodeAt(tablePos)!;
  const last = col >= after.child(0).childCount;
  const row = after.child(at.row);
  return into(tr, cellPos(row, rowPos(after, tablePos, at.row), last ? col - 1 : col), last);
}

/** Relative widths that sum to 1. */
function normalized(widths: number[]): number[] {
  const sum = widths.reduce((a, b) => a + b, 0);
  return widths.map((w) => w / sum);
}

/** REQ-101: where *Insert* > *Table* puts the new table: where a code block would go. */
export const tableInsertPos = codeInsertPos;

/**
 * REQ-101, D-R2-3: *Insert* > *Table*: three columns, a header row and two body rows, the cursor
 * in the first cell.
 */
export const insertTable: Command = (state, dispatch) => {
  const at = tableInsertPos(state);
  if (at === null) return false;
  if (dispatch) {
    const { table, tableRow, tableCell } = state.schema.nodes;
    const rows = [0, 1, 2].map((r) =>
      tableRow.create(
        { rowId: null },
        Fragment.from([0, 1, 2].map(() => tableCell.create({ header: r === 0 }))),
      )
    );
    const tr = state.tr.insert(at, table.create({ header: true }, rows));
    tr.setSelection(TextSelection.create(tr.doc, at + 3));
    dispatch(tr.setMeta(STRUCTURE_COMMAND, true).scrollIntoView());
  }
  return true;
};

const tableKeys = new PluginKey<number>("tableKeys");

/**
 * BR-28: every new row and column gets a key of its own, as part of its command. Keys start above
 * every row and column index of a table (BR-35), so that no new key names a base row or column.
 */
export function tableKeysPlugin(): Plugin {
  return new Plugin({
    key: tableKeys,
    state: { init: () => MAX_TABLE_CELLS, apply: (tr, next) => tr.getMeta(tableKeys) ?? next },
    appendTransaction(trs, old, state) {
      if (!trs.some((tr) => tr.docChanged)) return null;
      let next = tableKeys.getState(state)!;
      const tr = state.tr;
      const span = changedSpan(old.doc, state.doc);
      let pos = 0;
      for (let i = 0; i < span.afterEnd; i++) {
        const node = state.doc.child(i);
        if (i >= span.start && isTable(node)) {
          const cols: number[] = [];
          node.forEach((row, rowOffset) => {
            const rowAt = pos + 1 + rowOffset;
            if (row.attrs.rowId === null) tr.setNodeAttribute(rowAt, "rowId", next++);
            row.forEach((cell, cellOffset, c) => {
              if (cell.attrs.colId !== null) return;
              cols[c] ??= next++;
              tr.setNodeAttribute(rowAt + 1 + cellOffset, "colId", cols[c]);
            });
          });
        }
        pos += node.nodeSize;
      }
      return tr.docChanged ? tr.setMeta(tableKeys, next).setMeta(STRUCTURE_COMMAND, true) : null;
    },
  });
}
