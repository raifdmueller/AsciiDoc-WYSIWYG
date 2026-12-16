/**
 * Self-check (SUC-07, BR-19, REQ-075): the written source must read back exactly as the editor
 * shows the document: the same blocks in the same order, the same text and marks in every editable
 * paragraph, and every other block byte for byte. Emptied paragraphs are gone (BR-09, BR-18).
 */
import type { Block, Reader } from "./document.ts";
import { type Run, toUnits, unitKey } from "./inline.ts";
import type { Plan, SourceWriter } from "./serializer.ts";

/** The blocks of the written source if it reads back as shown; null if not. */
export function readBack(
  reader: Reader,
  base: string,
  blocks: readonly Block[],
  edits: ReadonlyMap<number, readonly Run[]>,
  written: string,
): Block[] | null {
  const expected: string[] = [];
  blocks.forEach((b, id) => {
    const runs = edits.get(id);
    if (b.kind === "paragraph" && b.content !== null) {
      const units = runs === undefined ? b.content.units.map((u) => u.runs) : toUnits(runs);
      if (runs === undefined || units.length > 0) {
        expected.push(`paragraph:${JSON.stringify(units.map(unitKey))}`);
      }
      return;
    }
    expected.push(shape(b, base));
  });
  const reread = reader.read(written);
  const actual = reread.map((b) => blockShape(b, written));
  const same = actual.length === expected.length && actual.every((a, i) => a === expected[i]);
  return same ? reread : null;
}

/**
 * SUC-07: the blocks to read so that blocks `from` to `to` see the context they have in the whole
 * document: one more block before them, and before that over hidden blocks, because a paragraph
 * after an empty description list term stays read-only across comments (C-08). No block needs the
 * blocks after it; region-read_test.ts proves this on the corpus.
 */
export function contextBounds(
  blocks: readonly Block[],
  from: number,
  to: number,
): [number, number] {
  let first = Math.max(0, from - 1);
  while (first > 0 && blocks[first].kind === "hidden") first--;
  return [first, to];
}

/**
 * REQ-082: the regions of `next` that differ from `previous`. A region is known by its two anchors;
 * it is unchanged if it holds the same paragraphs with the same runs. A new pair of anchors counts
 * as changed.
 */
export function changedRegions(previous: Plan, next: Plan): number[] {
  const key = (p: Plan, k: number) => `${k === 0 ? -1 : p.anchors[k - 1]}:${p.anchors[k] ?? "end"}`;
  const before = new Map(previous.regions.map((items, k) => [key(previous, k), items]));
  const changed: number[] = [];
  next.regions.forEach((items, k) => {
    const old = before.get(key(next, k));
    const same = old !== undefined && old.length === items.length &&
      old.every((o, i) => o.paragraph === items[i].paragraph && o.runs === items[i].runs);
    if (!same) changed.push(k);
  });
  return changed;
}

/**
 * SUC-07 while editing (REQ-075, REQ-082): reads back each changed region (`changed`: region
 * indices of `plan`) with its two anchors, and on both sides over hidden anchors up to the next
 * shown one (see `windows`). The base window and the written window are read alike, so
 * only differences the edit causes count. If the base window does not read as the same blocks, the
 * window cannot be trusted and the whole document is read back.
 */
export function readsBackAround(
  reader: Reader,
  base: string,
  blocks: readonly Block[],
  writer: SourceWriter,
  plan: Plan,
  changed: Iterable<number>,
): boolean {
  for (const [first, last] of windows(blocks, plan, [...changed].sort((a, b) => a - b))) {
    const from = first === -1 ? 0 : blocks[plan.anchors[first]].range.startLine;
    const to = last === plan.anchors.length
      ? writer.lineCount - 1
      : blocks[plan.anchors[last]].range.endLine;
    const firstBlock = first === -1 ? 0 : plan.anchors[first];
    const lastBlock = last === plan.anchors.length ? blocks.length - 1 : plan.anchors[last];
    const before = writer.baseText(from, to);
    const after = writer.window(plan, first, last);
    if (after === null) return false;
    const context = reader.contextAt(base, blocks, firstBlock);
    const baseRead = reader.read(before, context);
    if (baseRead.length !== lastBlock - firstBlock + 1) {
      return readsBackWhole(reader, base, blocks, writer, plan);
    }
    const expected = expectedShapes(
      plan,
      first,
      last,
      (id) => blockShape(baseRead[id - firstBlock], before),
    );
    const actual = reader.read(after, context).map((b) => blockShape(b, after));
    if (!same(actual, expected)) return false;
  }
  return true;
}

/** SUC-07 before a save: the whole written document reads back as the editor shows it. */
export function readsBackWhole(
  reader: Reader,
  base: string,
  blocks: readonly Block[],
  writer: SourceWriter,
  plan: Plan,
): boolean {
  const written = writer.writePlan(plan);
  if (written === null) return false;
  const expected = expectedShapes(
    plan,
    -1,
    plan.anchors.length,
    (id) => blockShape(blocks[id], base),
  );
  return same(reader.read(written).map((b) => blockShape(b, written)), expected);
}

/** Anchors as `anchorShape` gives them, and between them each region's non-empty paragraphs. */
function expectedShapes(
  plan: Plan,
  first: number,
  last: number,
  anchorShape: (id: number) => string,
): string[] {
  const expected: string[] = [];
  for (let k = first; k <= last; k++) {
    if (k > first) {
      for (const item of plan.regions[k]) {
        const units = toUnits(item.runs);
        if (units.length > 0) expected.push(`paragraph:${JSON.stringify(units.map(unitKey))}`);
      }
    }
    if (k >= 0 && k < plan.anchors.length) expected.push(anchorShape(plan.anchors[k]));
  }
  return expected;
}

function same(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/**
 * The anchor windows around the changed regions, merged where they overlap: region k lies between
 * anchors k - 1 and k. Anchor k - 1 is the region's context; the window starts before it over
 * hidden anchors, as `contextBounds` does for blocks. It ends after anchor k over hidden anchors at
 * the next shown one, because a change before a comment can change how the block after the comment
 * reads: a paragraph before `// note` and `= Title` turns the header into text.
 */
function windows(blocks: readonly Block[], plan: Plan, changed: number[]): [number, number][] {
  const out: [number, number][] = [];
  const n = plan.anchors.length;
  const hidden = (k: number) => blocks[plan.anchors[k]].kind === "hidden";
  for (const k of changed) {
    let first = k - 1;
    while (first >= 0 && hidden(first)) first--;
    // A change before hidden blocks can change how the next shown block reads (the header).
    let last = k;
    while (last < n && hidden(last)) last++;
    const prev = out[out.length - 1];
    if (prev !== undefined && first <= prev[1]) prev[1] = Math.max(prev[1], last);
    else out.push([first, last]);
  }
  return out;
}

/** What the writer sees of a block: an editable paragraph's units, else kind and source bytes. */
export function blockShape(b: Block, source: string): string {
  return b.kind === "paragraph" && b.content !== null
    ? `paragraph:${JSON.stringify(b.content.units.map((u) => unitKey(u.runs)))}`
    : shape(b, source);
}

/** A block that is not editable text: its kind and its source bytes. */
function shape(b: Block, source: string): string {
  const kind = b.kind === "paragraph" ? "readonly-paragraph" : b.kind;
  return `${kind}:${source.slice(b.range.start, b.range.end)}`;
}
