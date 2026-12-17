// round-trip-r2.feature (BR-33, C-11): splits, joins, insertions at both fences, deletions and
// emptying inside every editable corpus box. Every write reads back as the editor shows it, changes
// no line outside its box, and Asciidoctor finds the boxes and blocks the reader finds.
import { assert, assertEquals } from "@std/assert";
import { classifier } from "../src/model/classifier.ts";
import type { Block, SequenceItem } from "../src/model/document.ts";
import { type Run, toUnits } from "../src/model/inline.ts";
import { changedRegions, readsBackAround, readsBackWhole } from "../src/model/self-check.ts";
import { SourceWriter } from "../src/model/serializer.ts";
import { corpusFiles, corpusRoots } from "./corpus.ts";
import { disagreements } from "./oracle.ts";

const { roots } = await corpusRoots();

type Kind = "split" | "join" | "first" | "last" | "delete" | "empty";
const KINDS: Kind[] = ["split", "join", "first", "last", "delete", "empty"];

type Para = Extract<SequenceItem, { paragraph: number | null }>;
const isPara = (i: SequenceItem | undefined): i is Para => i !== undefined && "paragraph" in i;

function display(units: Run[][]): Run[] {
  return units.flatMap((u, i) => i === 0 ? u : [{ text: " ", marks: {} }, ...u]);
}

const isFence = (blocks: Block[], item: SequenceItem, side: "open" | "close") => {
  if (!("fixed" in item)) return false;
  const b = blocks[item.fixed];
  return b.kind === "fence" && b.side === side;
};

/** The boxes of a sequence: indices of their fences, innermost boxes included. */
function boxesOf(blocks: Block[], s: SequenceItem[]): [number, number][] {
  const open: number[] = [];
  const found: [number, number][] = [];
  s.forEach((item, i) => {
    if (isFence(blocks, item, "open")) open.push(i);
    if (isFence(blocks, item, "close")) found.push([open.pop()!, i]);
  });
  return found;
}

/** One edit of `kind` inside the box from `open` to `close`; null if the box has no place for it. */
function edit(
  base: SequenceItem[],
  open: number,
  close: number,
  kind: Kind,
): SequenceItem[] | null {
  const s = [...base];
  const inside: number[] = [];
  for (let i = open + 1; i < close; i++) if (isPara(s[i])) inside.push(i);
  const words: Run[] = [{ text: "Inserted words.", marks: {} }];
  switch (kind) {
    case "split": {
      const i = inside.find((i) => toUnits((s[i] as Para).runs).length > 1);
      if (i === undefined) return null;
      const units = toUnits((s[i] as Para).runs);
      const at = Math.ceil(units.length / 2);
      s.splice(i, 1, { paragraph: (s[i] as Para).paragraph, runs: display(units.slice(0, at)) }, {
        paragraph: null,
        runs: display(units.slice(at)),
      });
      return s;
    }
    case "join": {
      const i = inside.find((i) => isPara(s[i + 1]) && i + 1 < close);
      if (i === undefined) return null;
      const runs = display([...toUnits((s[i] as Para).runs), ...toUnits((s[i + 1] as Para).runs)]);
      s.splice(i, 2, { paragraph: (s[i] as Para).paragraph, runs });
      return s;
    }
    case "first":
      s.splice(open + 1, 0, { paragraph: null, runs: words });
      return s;
    case "last":
      s.splice(close, 0, { paragraph: null, runs: words });
      return s;
    case "delete":
      if (inside.length === 0) return null;
      s.splice(inside[inside.length - 1], 1);
      return s;
    case "empty":
      for (let i = open + 1; i < close; i++) {
        const it = s[i];
        if ("runs" in it) s[i] = { ...it, runs: [] } as SequenceItem;
        else if (!isFence(blocks(s), it, "open") && !isFence(blocks(s), it, "close")) return null;
      }
      return s;
  }
}

// The blocks of the document being edited, for `edit`'s check of what lies inside a box.
let current: Block[] = [];
const blocks = (_s: SequenceItem[]) => current;

/** Whether `after` keeps the base lines before line `from` and after line `to` unchanged. */
function keepsOutside(before: string[], after: string[], from: number, to: number): boolean {
  const tail = before.length - 1 - to;
  if (after.length < Math.max(0, from) + Math.max(0, tail)) return false;
  for (let i = 0; i < from; i++) if (before[i] !== after[i]) return false;
  for (let i = 1; i <= tail; i++) {
    if (before[before.length - i] !== after[after.length - i]) return false;
  }
  return true;
}

Deno.test("round-trip-r2.feature: Random edits inside boxes stay local and correct", async () => {
  const failures: string[] = [];
  const counts: Record<string, number> = { boxes: 0, written: 0, refused: 0, oracle: 0 };
  for await (const { name, source } of corpusFiles(roots)) {
    const read = classifier.read(source);
    if (!read.some((b) => b.kind === "fence") || disagreements(source).length > 0) continue;
    current = read;
    const writer = new SourceWriter(source, read);
    const base = writer.sequenceFor(new Map());
    const basePlan = writer.plan(base)!;
    const lines = source.split("\n");
    for (const [open, close] of boxesOf(read, base)) {
      counts.boxes++;
      const openBlock = read[(base[open] as { fixed: number }).fixed];
      const closeBlock = read[(base[close] as { fixed: number }).fixed];
      KINDS.forEach((kind, k) => {
        const sequence = edit(base, open, close, kind);
        if (sequence === null) return;
        const where = `${name}:${openBlock.range.startLine + 1} ${kind}`;
        const plan = writer.plan(sequence);
        const written = plan && writer.writePlan(plan);
        if (plan === null || written === null) {
          failures.push(`${where}: not written`);
          return;
        }
        // REQ-075, REQ-082: refused, never saved; the check while typing agrees with the whole one.
        const whole = readsBackWhole(classifier, source, read, writer, plan);
        const around = readsBackAround(
          classifier,
          source,
          read,
          writer,
          plan,
          changedRegions(basePlan, plan),
        );
        if (around !== whole) failures.push(`${where}: region check says ${around}`);
        if (!whole) {
          counts.refused++;
          return;
        }
        counts.written++;
        // BR-33: no line outside the box changes; an emptied box takes one blank line along.
        const from = openBlock.range.startLine - 1;
        const to = closeBlock.range.endLine + 1;
        if (!keepsOutside(lines, written.split("\n"), from, to)) {
          failures.push(`${where}: a line outside lines ${from + 1}-${to + 1} changed`);
        }
        if (k === (counts.boxes + counts.written) % KINDS.length) {
          counts.oracle++;
          for (const d of disagreements(written)) {
            failures.push(`${where}: Asciidoctor disagrees at ${d.line}: ${d.why}`);
          }
        }
      });
    }
  }
  assertEquals(failures.slice(0, 10), []);
  // Most corpus boxes stand in conditionals (arc42 help) and stay read-only (S-8).
  assert(counts.boxes >= 45, JSON.stringify(counts));
  assert(counts.refused <= counts.written / 50, JSON.stringify(counts));
});
