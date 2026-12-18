/**
 * Block-kind registry of the final sequence (ADR-010, #49, QS-14). Each kind of sequence item says
 * which field holds its key (a block id or an editor key) and what the item becomes when its key is
 * mapped to a block id. A new kind registers here; the Session works with every kind through this
 * module and names none.
 */
import type { Block, FinalSequence, SequenceItem, TableItem } from "./document.ts";
import type { Run } from "./inline.ts";

type Of<K extends string> = Extract<SequenceItem, Record<K, number | null>>;

/**
 * BR-28, BR-36: the row and column of the base table that each row key and column key of a table
 * names. Keys stay with the editor's rows and columns across saves; a key without one is new.
 */
export interface TableOrigins {
  readonly rows: ReadonlyMap<number, number>;
  readonly cols: ReadonlyMap<number, number>;
}

/** Table origins by the editor key of their table. */
export type TablesOrigins = ReadonlyMap<number, TableOrigins>;

interface SequenceKind<K extends string> {
  key(item: Of<K>): number | null;
  /** The item with its key mapped by `origin`; null where the key has no block id. */
  rekey(
    item: Of<K>,
    origin: (key: number | null) => number | null,
    tables: TablesOrigins,
  ): SequenceItem;
}

/** The table items already rekeyed, with the origins they were rekeyed by (REQ-082). */
const rekeyed = new WeakMap<
  TableItem,
  { by: TableOrigins | undefined; id: number | null; item: TableItem }
>();

/** BR-28: a table's rows and columns in base indices; all of them new in a new table. */
function rekeyTable(
  it: TableItem,
  origin: (key: number | null) => number | null,
  tables: TablesOrigins,
): TableItem {
  const id = origin(it.table);
  const by = id === null || it.table === null ? undefined : tables.get(it.table);
  const cached = rekeyed.get(it);
  if (cached !== undefined && cached.by === by && cached.id === id) return cached.item;
  const map = (m: ReadonlyMap<number, number> | undefined, key: number | null) =>
    key === null || m === undefined ? null : m.get(key) ?? null;
  const item: TableItem = {
    table: id,
    rows: it.rows.map((r) => ({
      row: map(by?.rows, r.row),
      cells: r.cells.map((c) => ({ col: map(by?.cols, c.col), runs: c.runs })),
    })),
  };
  rekeyed.set(it, { by, id, item });
  return item;
}

const KINDS: { [K in Kind]: SequenceKind<K> } = {
  // BR-17: a fixed block without a block id cannot be placed; -1 makes the plan refuse it.
  fixed: { key: (it) => it.fixed, rekey: (it, origin) => ({ fixed: origin(it.fixed) ?? -1 }) },
  paragraph: {
    key: (it) => it.paragraph,
    rekey: (it, origin) => ({ paragraph: origin(it.paragraph), runs: it.runs }),
  },
  heading: {
    key: (it) => it.heading,
    rekey: (it, origin) => ({ heading: origin(it.heading), level: it.level, runs: it.runs }),
  },
  item: {
    key: (it) => it.item,
    rekey: (it, origin) => ({
      item: origin(it.item),
      list: it.list,
      level: it.level,
      runs: it.runs,
    }),
  },
  admonition: {
    key: (it) => it.admonition,
    rekey: (it, origin) => ({ admonition: origin(it.admonition), label: it.label, runs: it.runs }),
  },
  // BR-33: a fence without a block id belongs to a new box.
  fence: {
    key: (it) => it.fence,
    rekey: (it, origin) => ({
      fence: origin(it.fence),
      side: it.side,
      box: it.box,
      label: it.label,
    }),
  },
  // BR-40: a code block without a block id is a new one.
  code: {
    key: (it) => it.code,
    rekey: (it, origin) => ({
      code: origin(it.code),
      language: it.language,
      literal: it.literal,
      text: it.text,
    }),
  },
  // BR-39: an image without a block id is a new one.
  image: {
    key: (it) => it.image,
    rekey: (it, origin) => ({
      image: origin(it.image),
      target: it.target,
      description: it.description,
      title: it.title,
    }),
  },
  // BR-36: a table without a block id is a new one; its row and column keys map like block keys.
  table: { key: (it) => it.table, rekey: rekeyTable },
  // BR-25: a separator the editor added is a hidden block of the base once it is saved.
  separator: {
    key: (it) => it.separator,
    rekey: (it, origin) => {
      const id = origin(it.separator);
      return id === null ? { separator: null } : { fixed: id };
    },
  },
};

type Kind =
  | "fixed"
  | "paragraph"
  | "heading"
  | "item"
  | "admonition"
  | "fence"
  | "code"
  | "table"
  | "image"
  | "separator";

/** The names of all sequence kinds. */
export const SEQUENCE_KINDS = Object.keys(KINDS) as readonly Kind[];

function kindOf(item: SequenceItem): Kind {
  for (const kind of SEQUENCE_KINDS) if (kind in item) return kind;
  throw new Error("unknown sequence item");
}

/** The key of an item: the block id or editor key it came from, null for a new one. */
export function keyOf(item: SequenceItem): number | null {
  const kind = kindOf(item);
  return (KINDS[kind] as SequenceKind<string>).key(item as Of<string>);
}

/**
 * ADR-007: the sequence in editor keys as block ids, and the rows and columns of tables as their
 * base indices (`tables`); a fixed block without a block id breaks BR-17.
 */
export function inBlockIds(
  shown: FinalSequence,
  origins: ReadonlyMap<number, number>,
  tables: TablesOrigins = new Map(),
): FinalSequence {
  const origin = (key: number | null) => key === null ? null : origins.get(key) ?? null;
  return shown.map((item) =>
    (KINDS[kindOf(item)] as SequenceKind<string>).rekey(item as Of<string>, origin, tables)
  );
}

/**
 * BR-28: the rows and columns of the tables of freshly read `blocks`: each key is its base index.
 * Keyed by block id, which is the editor key of a freshly shown block.
 */
export function baseTablesOrigins(blocks: readonly Block[]): Map<number, TableOrigins> {
  const identity = (n: number) => new Map(Array.from({ length: n }, (_, i) => [i, i]));
  const tables = new Map<number, TableOrigins>();
  blocks.forEach((b, id) => {
    if (b.kind === "table") {
      tables.set(id, { rows: identity(b.rows.length), cols: identity(b.rows[0].length) });
    }
  });
  return tables;
}

/**
 * BR-28: after a save, the rows and columns of each shown table are the base rows and columns in
 * their order: every table is written as shown. Keyed by the tables' editor keys.
 */
export function savedTablesOrigins(shown: FinalSequence): Map<number, TableOrigins> {
  const tables = new Map<number, TableOrigins>();
  for (const item of shown) {
    if (!("table" in item) || item.table === null) continue;
    const rows = new Map<number, number>();
    const cols = new Map<number, number>();
    item.rows.forEach((r, i) => r.row !== null && rows.set(r.row, i));
    item.rows[0]?.cells.forEach((c, j) => c.col !== null && cols.set(c.col, j));
    tables.set(item.table, { rows, cols });
  }
  return tables;
}

/** The sequence with new runs for the first paragraph of each key in `contents` (R0 edits). */
export function withParagraphRuns(
  sequence: FinalSequence,
  contents: ReadonlyMap<number, readonly Run[]>,
): FinalSequence {
  const done = new Set<number>();
  return sequence.map((item) => {
    if (!("paragraph" in item) || item.paragraph === null || done.has(item.paragraph)) return item;
    done.add(item.paragraph);
    const runs = contents.get(item.paragraph);
    return runs === undefined ? item : { paragraph: item.paragraph, runs };
  });
}

/** REQ-113, VR-23: the targets of the block images of a sequence, in order. */
export function imageTargets(sequence: FinalSequence): string[] {
  return sequence.flatMap((item) => "image" in item ? [item.target] : []);
}

/** SM-03, #100: the sequence with the block images of `to`'s keys aimed at its values. */
export function withImageTargets(
  sequence: FinalSequence,
  to: ReadonlyMap<string, string>,
): FinalSequence {
  return sequence.map((item) =>
    "image" in item && to.has(item.target) ? { ...item, target: to.get(item.target)! } : item
  );
}
