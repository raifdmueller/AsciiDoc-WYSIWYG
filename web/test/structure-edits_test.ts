// ADR-007, BR-16 to BR-18, QS-17: the S-6 corpus simulation as a permanent test. Random splits,
// joins, insertions, deletions and moves on every corpus document, hidden blocks included.
import { assert, assertEquals } from "@std/assert";
import { classifier } from "../src/model/classifier.ts";
import type { Block, SequenceItem } from "../src/model/document.ts";
import { type Run, toUnits } from "../src/model/inline.ts";
import { changedRegions, readsBackAround, readsBackWhole } from "../src/model/self-check.ts";
import { type Plan, SourceWriter } from "../src/model/serializer.ts";
import { keyOf } from "../src/model/sequence-kinds.ts";
import { corpusFiles, corpusRoots } from "./corpus.ts";
import { disagreements } from "./oracle.ts";

const { roots } = await corpusRoots();

type Kind = "split" | "join" | "insert" | "delete" | "empty-gap" | "move";
const KINDS: Kind[] = ["split", "join", "insert", "delete", "empty-gap", "move"];
/**
 * round-trip-r1.feature: Changed lines stay within the budget. An insertion between two blocks
 * without a blank line between them needs a blank line on both sides, so 3 lines.
 */
const BUDGET: Record<Kind, number> = {
  split: 3,
  join: 2,
  insert: 3,
  delete: 9,
  "empty-gap": Infinity,
  move: Infinity,
};
/** Typed text that looks like markup or block syntax stays text (BR-20, S-6). */
const TYPED = [
  "Plain words.",
  "*one*",
  "== two",
  "----",
  "[source]",
  "a +",
  ":attr: v",
  "NOTE: hi",
];

function random(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
}

/** A seed per corpus file: a new file changes only its own edits, never those of the others. */
function seedFor(name: string, base: number): number {
  let h = base;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 2147483648;
  return h;
}

/** The editor's runs for these units: units separated by one space. */
function display(units: Run[][]): Run[] {
  return units.flatMap((u, i) => i === 0 ? u : [{ text: " ", marks: {} }, ...u]);
}

type Para = Extract<SequenceItem, { paragraph: number | null }>;
const isPara = (i: SequenceItem | undefined): i is Para => i !== undefined && "paragraph" in i;

const blockOf = (i: SequenceItem | undefined): number | null => i === undefined ? null : keyOf(i);

/** One random edit of `kind` on the base sequence; null if the document has no place for it. */
function edit(
  base: SequenceItem[],
  blocks: Block[],
  kind: Kind,
  next: () => number,
): SequenceItem[] | null {
  const paras = base.flatMap((item, i) => isPara(item) ? [i] : []);
  if (paras.length === 0) return null;
  const s = [...base];
  const pick = (list: number[]) => list[Math.floor(next() * list.length)];
  switch (kind) {
    case "split": {
      const i = pick(paras.filter((i) => toUnits((s[i] as Para).runs).length > 1));
      if (i === undefined) return null;
      const units = toUnits((s[i] as Para).runs);
      const at = 1 + Math.floor(next() * (units.length - 1));
      s.splice(i, 1, { paragraph: (s[i] as Para).paragraph, runs: display(units.slice(0, at)) }, {
        paragraph: null,
        runs: display(units.slice(at)),
      });
      return s;
    }
    case "join": {
      const i = pick(paras.filter((i) => isPara(s[i + 1])));
      if (i === undefined) return null;
      const runs = display([...toUnits((s[i] as Para).runs), ...toUnits((s[i + 1] as Para).runs)]);
      s.splice(i, 2, { paragraph: (s[i] as Para).paragraph, runs });
      return s;
    }
    case "insert": {
      const at = Math.floor(next() * (s.length + 1));
      const text = TYPED[Math.floor(next() * TYPED.length)];
      // REQ-051: the editor offers no place between two blocks that touch.
      const [a, b] = [blockOf(s[at - 1]), blockOf(s[at])];
      if (a !== null && b !== null && blocks[a].range.endLine + 1 === blocks[b].range.startLine) {
        return null;
      }
      s.splice(at, 0, { paragraph: null, runs: [{ text, marks: {} }] });
      return s;
    }
    case "delete":
      s.splice(pick(paras), 1);
      return s;
    case "empty-gap": {
      const i = pick(paras);
      let from = i;
      while (isPara(s[from - 1])) from--;
      let to = i;
      while (isPara(s[to + 1])) to++;
      s.splice(from, to - from + 1);
      return s;
    }
    case "move": {
      const i = pick(paras.filter((i) => isPara(s[i + 1])));
      if (i === undefined) return null;
      s.splice(i, 2, s[i + 1], s[i]);
      return s;
    }
  }
}

/** Lines that differ, as one hunk: the larger of the removed and the added line counts. */
function changedLines(
  before: string[],
  after: string[],
): { changed: number; from: number; to: number } {
  let p = 0;
  while (p < before.length && p < after.length && before[p] === after[p]) p++;
  let q = 0;
  while (
    q < before.length - p && q < after.length - p &&
    before[before.length - 1 - q] === after[after.length - 1 - q]
  ) q++;
  return {
    changed: Math.max(before.length - p - q, after.length - p - q),
    from: p,
    to: before.length - q - 1,
  };
}

/**
 * The same hunk with the common suffix taken first. When the lines around a hunk repeat (two boxes
 * that start alike), the hunk may sit anywhere between this alignment and that of `changedLines`.
 */
function changedLinesFromEnd(before: string[], after: string[]): { from: number; to: number } {
  let q = 0;
  while (
    q < before.length && q < after.length &&
    before[before.length - 1 - q] === after[after.length - 1 - q]
  ) q++;
  let p = 0;
  while (p < before.length - q && p < after.length - q && before[p] === after[p]) p++;
  return { from: p, to: before.length - q - 1 };
}

/** Base lines of the regions of `plan` that hold paragraphs or lost blocks. */
function regionLines(blocks: Block[], plan: Plan, lines: number): [number, number] {
  let from = lines;
  let to = -1;
  plan.regions.forEach((items, k) => {
    const before = k === 0 ? -1 : plan.anchors[k - 1];
    const after = k === plan.anchors.length ? blocks.length : plan.anchors[k];
    if (items.length === 0 && after - before === 1) return;
    from = Math.min(from, before === -1 ? 0 : blocks[before].range.endLine + 1);
    to = Math.max(to, after === blocks.length ? lines - 1 : blocks[after].range.startLine - 1);
  });
  // BR-33: a box the edit emptied goes with its fences and one blank line next to it.
  for (const id of droppedIds(plan)) {
    from = Math.min(from, Math.max(0, blocks[id].range.startLine - 1));
    to = Math.max(to, Math.min(lines - 1, blocks[id].range.endLine + 1));
  }
  return [from, to];
}

/** BR-33: the base fences of the boxes the edit emptied. */
const droppedIds = (plan: Plan) =>
  [...plan.fences].filter(([, fence]) => plan.dropped.has(fence)).map(([id]) => id);

/** BR-33: the lines that boxes emptied by the edit take along: their fences and a blank line. */
function droppedLines(blocks: Block[], plan: Plan): number {
  let count = 0;
  for (const id of droppedIds(plan)) {
    const { startLine, endLine } = blocks[id].range;
    count += endLine - startLine + 1 +
      (blocks[id].kind === "fence" && blocks[id].side === "open" ? 1 : 0);
  }
  return count;
}

Deno.test("round-trip-r1.feature: Random structural edits stay local and correct", async (t) => {
  const failures: string[] = [];
  const overBudget: string[] = [];
  const counts: Record<string, number> = { written: 0, refused: 0, oracle: 0 };
  const worst: Record<string, number> = {};
  for await (const { name, source } of corpusFiles(roots)) {
    const blocks = classifier.read(source);
    if (disagreements(source).length > 0) continue;
    const writer = new SourceWriter(source, blocks);
    const base = writer.sequenceFor(new Map());
    const basePlan = writer.plan(base)!;
    const lines = source.split("\n");
    const next = random(seedFor(name, 2916));
    KINDS.forEach((kind, k) => {
      const sequence = edit(base, blocks, kind, next);
      if (sequence === null) return;
      const plan = writer.plan(sequence);
      const written = plan && writer.writePlan(plan);
      if (plan === null || written === null) {
        failures.push(`${name} ${kind}: not written`);
        return;
      }
      // REQ-075: an edit that does not read back is refused, never saved. REQ-082: the check of the
      // changed regions while typing gives the same verdict as the whole check.
      const whole = readsBackWhole(classifier, source, blocks, writer, plan);
      const changed = changedRegions(basePlan, plan);
      if (readsBackAround(classifier, source, blocks, writer, plan, changed) !== whole) {
        failures.push(`${name} ${kind}: region check says ${!whole}`);
      }
      if (!whole) {
        counts.refused++;
        return;
      }
      counts.written++;
      const diff = changedLines(lines, written.split("\n"));
      const [from, to] = regionLines(blocks, plan, lines.length);
      const outside = (h: { from: number; to: number }) => h.from < from || h.to > to;
      if (
        diff.changed > 0 && outside(diff) &&
        outside(changedLinesFromEnd(lines, written.split("\n")))
      ) {
        failures.push(
          `${name} ${kind}: lines ${diff.from + 1}-${diff.to + 1} outside ${from + 1}-${to + 1}`,
        );
      }
      worst[kind] = Math.max(worst[kind] ?? 0, diff.changed);
      if (diff.changed > BUDGET[kind] + droppedLines(blocks, plan)) {
        overBudget.push(`${name} ${kind}: ${diff.changed} lines changed`);
      }
      // Asciidoctor reads every editable paragraph as the classifier does (one kind per file).
      if (k === counts.written % KINDS.length) {
        counts.oracle++;
        for (const d of disagreements(written)) {
          failures.push(`${name} ${kind}: Asciidoctor disagrees at ${d.line}: ${d.why}`);
        }
      }
    });
  }
  await t.step(`written ${JSON.stringify(counts)}, worst ${JSON.stringify(worst)}`, () => {});
  await t.step("round-trip-r1.feature: Changed lines stay within the budget", () => {
    assertEquals(overBudget.slice(0, 10), []);
  });
  assertEquals(failures.slice(0, 10), []);
  assert(counts.written > 1000, JSON.stringify(counts));
  assert(counts.refused < counts.written / 50, JSON.stringify(counts));
});
