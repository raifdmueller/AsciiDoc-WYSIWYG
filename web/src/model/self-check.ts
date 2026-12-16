/**
 * Self-check (SUC-07, BR-19, REQ-075): the written source must read back exactly as the editor
 * shows the document: the same blocks in the same order, the same text and marks in every editable
 * paragraph, and every other block byte for byte. Emptied paragraphs are gone (BR-09, BR-18).
 */
import type { Block, Reader } from "./document.ts";
import { type Run, toUnits, unitKey } from "./inline.ts";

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
  const actual = reread.map((b) =>
    b.kind === "paragraph" && b.content !== null
      ? `paragraph:${JSON.stringify(b.content.units.map((u) => unitKey(u.runs)))}`
      : shape(b, written)
  );
  const same = actual.length === expected.length && actual.every((a, i) => a === expected[i]);
  return same ? reread : null;
}

/** A block that is not editable text: its kind and its source bytes. */
function shape(b: Block, source: string): string {
  const kind = b.kind === "paragraph" ? "readonly-paragraph" : b.kind;
  return `${kind}:${source.slice(b.range.start, b.range.end)}`;
}
