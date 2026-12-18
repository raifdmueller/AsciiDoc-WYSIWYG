// SUC-08, BR-26, REQ-086: the merge of the writer's version with the latest version, block by block.
import { assertEquals } from "@std/assert";
import { classifier } from "../src/model/classifier.ts";
import type { Block, Reader } from "../src/model/document.ts";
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
  // SUC-08 in R2: the conflicts themselves are checked in merge-conflicts_test.ts.
  return outcome.ok ? ok(outcome.merged) : { ok: false, reason: outcome.reason };
};

Deno.test("auto-merge.feature: Changes in different blocks are merged and shown before saving (model)", () => {
  assertEquals(
    merged(BASE, "Alpha changed.\n\nBeta.\n\nGamma.\n", "Alpha.\n\nBeta.\n\nGamma changed.\n"),
    ok("Alpha changed.\n\nBeta.\n\nGamma changed.\n"),
  );
});

Deno.test("SUC-08, BR-26: changes to the same block are a conflict", () => {
  assertEquals(
    merged(BASE, "Alpha.\n\nBeta from writer.\n\nGamma.\n", "Alpha.\n\nBeta from dev.\n\nGamma.\n"),
    { ok: false, reason: "conflicts" },
  );
});

Deno.test("auto-merge.feature: Identical changes are taken once (model)", () => {
  assertEquals(
    merged(BASE, "Alpha.\n\nBeta!\n\nGamma.\n", "Alpha.\n\nBeta!\n\nGamma.\n"),
    ok("Alpha.\n\nBeta!\n\nGamma.\n"),
  );
});

Deno.test("SUC-08, BR-26: an insertion next to a changed block is a conflict", () => {
  assertEquals(
    merged(BASE, "Alpha.\n\nBeta.\n\nNew.\n\nGamma.\n", "Alpha.\n\nBeta from dev.\n\nGamma.\n"),
    { ok: false, reason: "conflicts" },
  );
});

Deno.test("SUC-08, BR-26: deleting a block next to a changed block is a conflict", () => {
  assertEquals(
    merged(BASE, "Alpha.\n\nGamma.\n", "Alpha.\n\nBeta.\n\nGamma from dev.\n"),
    { ok: false, reason: "conflicts" },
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
    { ok: false, reason: "conflicts" },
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

/** A Reader that reads like the classifier, except where `rule` turns a block read-only. */
function readerWith(
  rule: (text: string, source: string) => "unsupported" | "read-only" | "item" | null,
): Reader {
  return {
    read: (source) =>
      classifier.read(source).map((b): Block => {
        const verdict = rule(source.slice(b.range.start, b.range.end), source);
        if (verdict === "unsupported") return { kind: "unsupported", range: b.range };
        if (verdict === "read-only" && b.kind === "paragraph") return { ...b, content: null };
        if (verdict === "item" && b.kind === "paragraph" && b.content !== null) {
          return { ...b, kind: "item", list: "bulleted", level: 1, marker: "", content: b.content };
        }
        return b;
      }),
    contextAt: classifier.contextAt,
  };
}

const FIVE = "Context.\n\nP1.\n\nP2.\n\nP3.\n\nP4.\n";
const lines = (source: string) => source.split("\n");

Deno.test("BR-26: the merged text must read block by block as the base with both sides' changes", () => {
  // Each side alone reads as expected; together the two lines change how "Context." reads, as an
  // attribute and a conditional can in AsciiDoc.
  const reader = readerWith((text, source) =>
    text === "Context." && lines(source).includes("Open.") && lines(source).includes("Close.")
      ? "item"
      : null
  );
  const ours = FIVE.replace("P1.", "Open."), theirs = FIVE.replace("P4.", "Close.");
  assertEquals(mergeSources(FIVE, ours, theirs, reader), { ok: false, reason: "shape" });
});

Deno.test("BR-26: a side whose change makes an untouched block read differently is not merged", () => {
  const reader = readerWith((text, source) =>
    text === "Context." && lines(source).includes("Open.") && !lines(source).includes("Close.")
      ? "unsupported"
      : null
  );
  const ours = FIVE.replace("P1.", "Open."), theirs = FIVE.replace("P4.", "Close.");
  assertEquals(mergeSources(FIVE, ours, theirs, reader), { ok: false, reason: "shape" });
});

Deno.test("BR-26: read-only blocks of the result come from the base or the latest version", () => {
  // The editor never writes a new read-only block; one in the writer's version fails the merge.
  assertEquals(
    merged(FIVE, FIVE.replace("P1.", "++++\nraw\n++++"), FIVE.replace("P4.", "P4 changed.")),
    { ok: false, reason: "shape" },
  );
  // Since R2 the editor writes code blocks (C-14): a new one merges (review F-01).
  assertEquals(
    merged(FIVE, FIVE.replace("P1.", "----\ncode\n----"), FIVE.replace("P4.", "P4 changed.")),
    ok(FIVE.replace("P1.", "----\ncode\n----").replace("P4.", "P4 changed.")),
  );
  const reader = readerWith((text) => text.startsWith("RO") ? "read-only" : null);
  assertEquals(
    mergeSources(FIVE, FIVE.replace("P1.", "RO text."), FIVE.replace("P4.", "P4 changed."), reader),
    { ok: false, reason: "shape" },
  );
  // New list items are editable, and so is the list separator the editor adds (BR-25).
  assertEquals(
    merged(FIVE, FIVE.replace("P1.", "* New item"), FIVE.replace("P4.", "P4 changed.")),
    ok("Context.\n\n* New item\n\nP2.\n\nP3.\n\nP4 changed.\n"),
  );
  const lists = "* a\n\nMiddle.\n\n. b\n\nFar.\n\nEnd.\n";
  assertEquals(
    merged(lists, lists.replace("Middle.", "//-"), lists.replace("End.", "End changed.")),
    ok("* a\n\n//-\n\n. b\n\nFar.\n\nEnd changed.\n"),
  );
});

Deno.test("BR-26: changes to different lines of one block are a conflict", () => {
  const base = "L1\nL2\nL3\n\nNext.\n";
  assertEquals(merged(base, "L1 changed\nL2\nL3\n\nNext.\n", "L1\nL2\nL3 changed\n\nNext.\n"), {
    ok: false,
    reason: "conflicts",
  });
  assertEquals(merged(base, "L1\nNew\nL2\nL3\n\nNext.\n", "L1\nL2\nL3 changed\n\nNext.\n"), {
    ok: false,
    reason: "conflicts",
  });
});

Deno.test("BR-26: changing a block's lines next to a change of the neighbour is a conflict", async (t) => {
  const base = "A1\nA2\n\nB.\n\nC.\n";
  const theirs = "A1\nA2\n\nB changed.\n\nC.\n";
  await t.step("a deleted last line", () => {
    assertEquals(merged(base, "A1\n\nB.\n\nC.\n", theirs), { ok: false, reason: "conflicts" });
  });
  await t.step("an added last line", () => {
    assertEquals(merged(base, "A1\nA2\nA3\n\nB.\n\nC.\n", theirs), {
      ok: false,
      reason: "conflicts",
    });
  });
  await t.step("a split", () => {
    assertEquals(merged(base, "A1\n\nA2\n\nB.\n\nC.\n", theirs), {
      ok: false,
      reason: "conflicts",
    });
  });
  await t.step("a split by replacing a line", () => {
    // Nothing follows the last line, so the difference is one replacement with a blank line in it.
    assertEquals(merged("B.\n\nA1\nA2", "B.\n\nA1\nA2b\n\nX.", "B changed.\n\nA1\nA2"), {
      ok: false,
      reason: "conflicts",
    });
  });
  await t.step("a blank line replaced by text", () => {
    const wide = "A1\nA2\n\n\nB.\n\nC.\n";
    assertEquals(merged(wide, "A1\nA2\nX.\n\nB.\n\nC.\n", "A1\nA2\n\n\nB changed.\n\nC.\n"), {
      ok: false,
      reason: "conflicts",
    });
  });
});

Deno.test("BR-26: a change next to one that both sides made alike is a conflict", () => {
  // The identical change counts once, but the latest version also inserts right after it.
  assertEquals(
    merged(BASE, "Alpha.\n\nBeta!\n\nGamma.\n", "Alpha.\n\nBeta!\n\nNew.\n\nGamma.\n"),
    { ok: false, reason: "conflicts" },
  );
  // Alike means the same lines replaced by the same lines.
  assertEquals(
    merged(BASE, "Alpha.\n\nBeta!\n\nGamma.\n", "Alpha.\n\nBeta!\nGamma.\n"),
    { ok: false, reason: "conflicts" },
  );
});

Deno.test("SUC-08: 1,000 differing lines are merged, 1,001 are not", () => {
  const base = Array.from({ length: 1200 }, (_, i) => `Line ${i}.`);
  const changed = base.map((l, i) => i < 1000 ? `Changed ${i}.` : l);
  assertEquals(diffLines(base, changed)?.length, 1);
  assertEquals(diffLines(base, base.slice(1001)), null);
  assertEquals(
    diffLines(base, [...base, ...Array.from({ length: 1001 }, (_, i) => `New ${i}.`)]),
    null,
  );
  assertEquals(diffLines(base, base.slice(1000))?.length, 1);
});

Deno.test("SUC-08: a deletion among equal lines goes as late as possible", () => {
  assertEquals(diffLines(["a", "b", "a", "a"], ["a", "a", "b", "a"]), [
    { start: 1, end: 1, lines: ["a"] },
    { start: 3, end: 4, lines: [] },
  ]);
});

Deno.test("SUC-08, OWASP S-02: a merge of a document with many lines does not overflow the stack", () => {
  const base = Array.from({ length: 70_000 }, (_, i) => `P${i}.`).join("\n\n") + "\n";
  const ours = base.replace("P0.", "P0 changed.");
  const theirs = base.replace("P69999.", "P69999 changed.");
  const outcome = mergeSources(base, ours, theirs, classifier);
  assertEquals(outcome.ok && outcome.merged === ours.replace("P69999.", "P69999 changed."), true);
});
