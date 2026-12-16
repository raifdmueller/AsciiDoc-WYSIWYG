/**
 * Self-check (SUC-07, BR-19, REQ-075): the written source must read back exactly as the editor
 * shows the document: the same blocks in the same order, the same text and marks in every editable
 * paragraph, and every other block byte for byte. Emptied paragraphs are gone (BR-09, BR-18).
 */
import type { Block, Reader } from "./document.ts";
import { type Run, toUnits, unitKey } from "./inline.ts";
import type { SourceWriter } from "./serializer.ts";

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
 * document: one more block on each side, and before that over hidden blocks, because a paragraph
 * after an empty description list term stays read-only across comments (C-08).
 */
export function contextBounds(
  blocks: readonly Block[],
  from: number,
  to: number,
): [number, number] {
  let first = Math.max(0, from - 1);
  while (first > 0 && blocks[first].kind === "hidden") first--;
  return [first, Math.min(blocks.length - 1, to + 1)];
}

/**
 * SUC-07 while editing (REQ-075, REQ-082): reads back each changed block with one neighbour on
 * each side, plus the context blocks of `contextBounds`. The base region and the written region are
 * read alike, so only differences the edit causes count. If the base region does not read as the
 * same blocks, the region cannot be trusted and the whole document is read back. An emptied
 * paragraph stays in the region; the block that becomes the neighbour is its context block.
 */
export function readsBackAround(
  reader: Reader,
  base: string,
  blocks: readonly Block[],
  writer: SourceWriter,
  edits: ReadonlyMap<number, readonly Run[]>,
  changed: Iterable<number>,
): boolean {
  for (const [first, last] of regions(blocks, [...changed].sort((a, b) => a - b))) {
    const from = first === 0 ? 0 : blocks[first].range.startLine;
    const to = last === blocks.length - 1 ? writer.lineCount - 1 : blocks[last].range.endLine;
    const before = writer.region(from, to, new Map());
    const after = writer.region(from, to, edits);
    if (before === null || after === null) return false;
    const context = reader.contextAt(base, blocks, first);
    const baseRead = reader.read(before, context);
    if (baseRead.length !== last - first + 1) {
      const written = writer.write(edits);
      return written !== null && readBack(reader, base, blocks, edits, written) !== null;
    }
    const expected: string[] = [];
    baseRead.forEach((b, k) => {
      const runs = edits.get(first + k);
      if (runs === undefined || !isEditable(blocks[first + k])) {
        expected.push(blockShape(b, before));
        return;
      }
      const units = toUnits(runs);
      if (units.length > 0) expected.push(`paragraph:${JSON.stringify(units.map(unitKey))}`);
    });
    const actual = reader.read(after, context).map((b) => blockShape(b, after));
    if (actual.length !== expected.length || actual.some((a, i) => a !== expected[i])) return false;
  }
  return true;
}

/** The regions around the changed blocks, merged where they overlap. */
function regions(blocks: readonly Block[], changed: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const id of changed) {
    const [first, last] = contextBounds(
      blocks,
      Math.max(0, id - 1),
      Math.min(id + 1, blocks.length - 1),
    );
    const prev = out[out.length - 1];
    if (prev !== undefined && first <= prev[1]) prev[1] = Math.max(prev[1], last);
    else out.push([first, last]);
  }
  return out;
}

function isEditable(b: Block | undefined): boolean {
  return b?.kind === "paragraph" && b.content !== null;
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
