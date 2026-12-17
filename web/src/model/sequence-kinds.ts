/**
 * Block-kind registry of the final sequence (ADR-010, #49, QS-14). Each kind of sequence item says
 * which field holds its key (a block id or an editor key) and what the item becomes when its key is
 * mapped to a block id. A new kind registers here; the Session works with every kind through this
 * module and names none.
 */
import type { FinalSequence, SequenceItem } from "./document.ts";
import type { Run } from "./inline.ts";

type Of<K extends string> = Extract<SequenceItem, Record<K, number | null>>;

interface SequenceKind<K extends string> {
  key(item: Of<K>): number | null;
  /** The item with its key mapped by `origin`; null where the key has no block id. */
  rekey(item: Of<K>, origin: (key: number | null) => number | null): SequenceItem;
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
  // BR-36: a table without a block id is a new one; its rows and cells keep their base indices.
  table: {
    key: (it) => it.table,
    rekey: (it, origin) => ({ table: origin(it.table), rows: it.rows }),
  },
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

/** ADR-007: the sequence in editor keys as block ids; a fixed block without one breaks BR-17. */
export function inBlockIds(
  shown: FinalSequence,
  origins: ReadonlyMap<number, number>,
): FinalSequence {
  const origin = (key: number | null) => key === null ? null : origins.get(key) ?? null;
  return shown.map((item) =>
    (KINDS[kindOf(item)] as SequenceKind<string>).rekey(item as Of<string>, origin)
  );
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
