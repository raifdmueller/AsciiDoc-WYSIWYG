// SUC-08, BR-26, REQ-086: the merge of the writer's version with the latest version, block by block.
import { assertEquals } from "@std/assert";
import { classifier } from "../src/model/classifier.ts";
import {
  diffLines,
  merge,
  MERGE_MAX_BYTES,
  mergeSources,
  sha256Revision,
} from "../src/model/merge.ts";

const ok = (merged: string) => ({ ok: true, merged });
const BASE = "Alpha.\n\nBeta.\n\nGamma.\n";

/** Merges without the revision check, as the Session does after checking it. */
const merged = (base: string, ours: string, theirs: string) => {
  const outcome = mergeSources(base, ours, theirs, classifier);
  return outcome.ok ? ok(outcome.merged) : outcome;
};

Deno.test("auto-merge.feature: Changes in different blocks are merged and shown before saving (model)", () => {
  assertEquals(
    merged(BASE, "Alpha changed.\n\nBeta.\n\nGamma.\n", "Alpha.\n\nBeta.\n\nGamma changed.\n"),
    ok("Alpha changed.\n\nBeta.\n\nGamma changed.\n"),
  );
});

Deno.test("auto-merge.feature: Changes to the same block are a conflict (model)", () => {
  assertEquals(
    merged(BASE, "Alpha.\n\nBeta from writer.\n\nGamma.\n", "Alpha.\n\nBeta from dev.\n\nGamma.\n"),
    { ok: false, reason: "overlap" },
  );
});

Deno.test("auto-merge.feature: Identical changes are taken once (model)", () => {
  assertEquals(
    merged(BASE, "Alpha.\n\nBeta!\n\nGamma.\n", "Alpha.\n\nBeta!\n\nGamma.\n"),
    ok("Alpha.\n\nBeta!\n\nGamma.\n"),
  );
});

Deno.test("auto-merge.feature: An insertion next to a changed block is a conflict (model)", () => {
  assertEquals(
    merged(BASE, "Alpha.\n\nBeta.\n\nNew.\n\nGamma.\n", "Alpha.\n\nBeta from dev.\n\nGamma.\n"),
    { ok: false, reason: "overlap" },
  );
});

Deno.test("auto-merge.feature: Deleting a block next to a changed block is a conflict (model)", () => {
  assertEquals(
    merged(BASE, "Alpha.\n\nGamma.\n", "Alpha.\n\nBeta.\n\nGamma from dev.\n"),
    { ok: false, reason: "overlap" },
  );
});

Deno.test("auto-merge.feature: Deleting a block away from the other change is merged (model)", () => {
  const base = BASE + "\nDelta.\n";
  assertEquals(
    merged(base, "Beta.\n\nGamma.\n\nDelta.\n", "Alpha.\n\nBeta.\n\nGamma.\n\nDelta from dev.\n"),
    ok("Beta.\n\nGamma.\n\nDelta from dev.\n"),
  );
});

Deno.test("auto-merge.feature: Identical paragraphs are merged into the right place", () => {
  assertEquals(
    merged("Same.\n\nSame.\n\nEnd.", "First.\n\nSame.\n\nEnd.", "Same.\n\nSecond.\n\nEnd."),
    ok("First.\n\nSecond.\n\nEnd."),
  );
});

Deno.test("auto-merge.feature: A merge that would lose or duplicate a block fails", () => {
  // Deleting B and appending X are far enough apart to merge; the result keeps every other block.
  assertEquals(merged("A.\n\nB.\n\nC.", "A.\n\nC.", "A.\n\nB.\n\nC.\n\nX."), ok("A.\n\nC.\n\nX."));
  // Each side joins B with a neighbour; together all three would read as one paragraph: refused.
  assertEquals(
    merged("A.\n\nB.\n\nC.\n", "A.\nB.\n\nC.\n", "A.\n\nB.\nC.\n"),
    { ok: false, reason: "shape" },
  );
  // Both sides insert at the same place: the order would be a guess.
  assertEquals(
    merged("A.\n\nB.\n", "A.\n\nX.\n\nB.\n", "A.\n\nY.\n\nB.\n"),
    { ok: false, reason: "overlap" },
  );
});

Deno.test("BR-26: read-only and hidden blocks are merged like other blocks", () => {
  const base = "A.\n\nB.\n\n----\ncode\n----\n";
  assertEquals(
    merged(base, "A.\n\nB.\n\n----\ncode\n----\n", "A.\n\nB.\n\n----\ncode changed\n----\n"),
    ok("A.\n\nB.\n\n----\ncode changed\n----\n"),
  );
  assertEquals(
    merged("A.\n\n// c\n\nB.\n", "A.\n\n// c\n\nB.\n", "A.\n\nB.\n"),
    ok("A.\n\nB.\n"),
  );
});

Deno.test("SUC-08: ties in blank-line runs always place the change late", () => {
  assertEquals(diffLines(["a", "", "", "b"], ["a", "", "", "", "b"]), [
    { start: 3, end: 3, lines: [""] },
  ]);
  assertEquals(diffLines(["x", "x"], ["x"]), [{ start: 1, end: 2, lines: [] }]);
  assertEquals(diffLines(["a", "b"], ["a", "b"]), []);
  assertEquals(diffLines([], ["a"]), [{ start: 0, end: 0, lines: ["a"] }]);
});

Deno.test("SUC-08: more than 1,000 differing lines on one side fail the merge", () => {
  const base = Array.from({ length: 1200 }, (_, i) => `Line ${i}.`).join("\n\n");
  const ours = base.replace(
    /Line (\d+)\./g,
    (_, n) => Number(n) < 1001 ? `Changed ${n}.` : `Line ${n}.`,
  );
  assertEquals(mergeSources(base, ours, base, classifier), { ok: false, reason: "too-different" });
  const fewer = base.replace("Line 0.", "Changed 0.");
  assertEquals(mergeSources(base, fewer, base, classifier).ok, true);
});

Deno.test("auto-merge.feature: A latest version whose revision does not match is not merged", async () => {
  const theirs = "Alpha.\n\nBeta.\n\nGamma changed.\n";
  const revision = await sha256Revision(theirs);
  const ours = "Alpha changed.\n\nBeta.\n\nGamma.\n";
  assertEquals(
    await merge({ base: BASE, ours, theirs, revision }, classifier),
    { ok: true, merged: "Alpha changed.\n\nBeta.\n\nGamma changed.\n" },
  );
  assertEquals(
    await merge({ base: BASE, ours, theirs, revision: "sha256:" + "0".repeat(64) }, classifier),
    { ok: false, reason: "revision" },
  );
  // The revision is the SHA-256 of the UTF-8 bytes, in the backend's form.
  assertEquals(
    await sha256Revision(""),
    "sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  );
});

Deno.test("auto-merge.feature: Large documents are not merged (model, REQ-086)", async () => {
  const big = "x".repeat(MERGE_MAX_BYTES - 1) + "\u00e9"; // one byte over in UTF-8
  const revision = await sha256Revision(BASE);
  for (
    const input of [{ base: big, ours: BASE, theirs: BASE }, {
      base: BASE,
      ours: big,
      theirs: BASE,
    }]
  ) {
    assertEquals(await merge({ ...input, revision }, classifier), {
      ok: false,
      reason: "too-large",
    });
  }
  const bigTheirs = await sha256Revision(big);
  assertEquals(
    await merge({ base: BASE, ours: BASE, theirs: big, revision: bigTheirs }, classifier),
    { ok: false, reason: "too-large" },
  );
});
