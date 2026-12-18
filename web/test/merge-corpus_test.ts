// SUC-08, BR-26, QS (merge): random pairs of edits far apart in every corpus document. Each side
// changes, deletes or inserts a paragraph; the merge must give the base with both edits applied, the
// same with the sides swapped, or fail. It must never lose, duplicate or reorder a block.
import { assert, assertEquals } from "@std/assert";
import { classifier, classify } from "../src/model/classifier.ts";
import type { Block } from "../src/model/document.ts";
import { mergeSources, resolveConflicts } from "../src/model/merge.ts";
import { corpusFiles, corpusRoots } from "./corpus.ts";

const { roots } = await corpusRoots();

/** Deterministic pseudo-random numbers (mulberry32), so a failure can be reproduced. */
function random(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let r = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** An edit as lines: base lines `start` to `end` replaced by `lines`. */
interface Edit {
  start: number;
  end: number;
  lines: string[];
}

const KINDS = ["change", "delete", "insert"] as const;

/** One edit of a paragraph, made in the source as a writer's save would make it. */
function edit(
  kind: typeof KINDS[number],
  b: Block,
  lines: readonly string[],
  n: number,
): Edit | null {
  const { startLine, endLine } = b.range;
  const blankAfter = endLine + 1 < lines.length && lines[endLine + 1].trim() === "";
  switch (kind) {
    case "change":
      return { start: startLine, end: endLine + 1, lines: [`Changed paragraph ${n}.`] };
    case "delete":
      return blankAfter ? { start: startLine, end: endLine + 2, lines: [] } : null;
    case "insert":
      return blankAfter
        ? { start: endLine + 2, end: endLine + 2, lines: [`Inserted paragraph ${n}.`, ""] }
        : null;
  }
}

function applied(lines: readonly string[], edits: Edit[]): string {
  const out: string[] = [];
  let at = 0;
  for (const e of [...edits].sort((a, b) => a.start - b.start)) {
    out.push(...lines.slice(at, e.start), ...e.lines);
    at = e.end;
  }
  return [...out, ...lines.slice(at)].join("\n");
}

Deno.test("auto-merge.feature: Merge invariant on the corpus", async () => {
  const next = random(18);
  let pairs = 0, merged = 0;
  const failures: string[] = [];
  for await (const { name, source } of corpusFiles(roots)) {
    const blocks = classify(source);
    const paragraphs = blocks.flatMap((b, i) => b.kind === "paragraph" ? [i] : []);
    if (paragraphs.length < 2) continue;
    const lines = source.split("\n");
    for (let round = 0; round < 4; round++) {
      const i = paragraphs[Math.floor(next() * paragraphs.length)];
      const far = paragraphs.filter((j) => j - i >= 3);
      if (far.length === 0) continue;
      const j = far[Math.floor(next() * far.length)];
      const mine = edit(KINDS[Math.floor(next() * 3)], blocks[i], lines, i);
      const theirs = edit(KINDS[Math.floor(next() * 3)], blocks[j], lines, j);
      if (mine === null || theirs === null) continue;
      pairs++;
      const ours = applied(lines, [mine]), latest = applied(lines, [theirs]);
      const outcome = mergeSources(source, ours, latest, classifier);
      const swapped = mergeSources(source, latest, ours, classifier);
      assertEquals(swapped.ok, outcome.ok, `${name}: blocks ${i} and ${j}, swapped`);
      if (!outcome.ok) {
        failures.push(`${name}: blocks ${i} and ${j}: ${outcome.reason}`);
        continue;
      }
      merged++;
      const expected = applied(lines, [mine, theirs]);
      assertEquals(outcome.merged, expected, `${name}: blocks ${i} and ${j}`);
      assert(swapped.ok && swapped.merged === expected, `${name}: blocks ${i} and ${j}, swapped`);
    }
  }
  console.log(`merge on the corpus: ${merged} of ${pairs} pairs merged`);
  for (const f of failures.slice(0, 20)) console.log("  not merged: " + f);
  assert(pairs >= 100, `only ${pairs} pairs`);
  assert(merged >= pairs * 0.95, `${failures.length} of ${pairs} pairs not merged`);
});

Deno.test("SUC-08, BR-41: conflict invariant on the corpus", async () => {
  // Both sides change the same paragraph, and the writer also changes one far away: either
  // choice gives the base with the chosen paragraph and the writer's far change, unless the
  // conflict covers it, or fails.
  const next = random(78);
  let pairs = 0, resolved = 0;
  for await (const { name, source } of corpusFiles(roots)) {
    const blocks = classify(source);
    const paragraphs = blocks.flatMap((b, i) => b.kind === "paragraph" ? [i] : []);
    if (paragraphs.length < 2) continue;
    const lines = source.split("\n");
    for (let round = 0; round < 2; round++) {
      const i = paragraphs[Math.floor(next() * paragraphs.length)];
      const far = paragraphs.filter((j) => j - i >= 3);
      if (far.length === 0) continue;
      const j = far[Math.floor(next() * far.length)];
      const { startLine, endLine } = blocks[i].range;
      const at = (text: string): Edit => ({ start: startLine, end: endLine + 1, lines: [text] });
      const away = edit("change", blocks[j], lines, j)!;
      const ours = applied(lines, [at("Mine."), away]), theirs = applied(lines, [at("Theirs.")]);
      const outcome = mergeSources(source, ours, theirs, classifier);
      if (outcome.ok || outcome.reason !== "conflicts") continue;
      pairs++;
      for (const choice of ["ours", "theirs"] as const) {
        const result = resolveConflicts(
          { base: source, ours, theirs },
          outcome.conflicts,
          outcome.conflicts.map(() => choice),
          classifier,
        );
        if (!result.ok) continue;
        resolved++;
        const chosen = at(choice === "ours" ? "Mine." : "Theirs.");
        // A conflict covers a whole box: theirs then replaces the far change too.
        const lost = choice === "theirs" &&
          outcome.conflicts.some((c) => c.start <= away.start && away.end <= c.end);
        const edits = lost ? [chosen] : [chosen, away];
        assertEquals(result.merged, applied(lines, edits), `${name}: blocks ${i}, ${j}`);
      }
    }
  }
  console.log(`conflicts on the corpus: ${resolved} of ${pairs * 2} choices resolved`);
  assert(pairs >= 50, `only ${pairs} pairs`);
  assert(resolved >= pairs * 2 * 0.95, `${pairs * 2 - resolved} of ${pairs * 2} choices failed`);
});
