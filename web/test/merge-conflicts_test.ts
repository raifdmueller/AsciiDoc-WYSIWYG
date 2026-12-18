// SUC-08 in R2, BR-41, REQ-117 to REQ-119: the merge reports its conflicts and applies a choice per
// conflict.
import { assert, assertEquals } from "@std/assert";
import { classifier } from "../src/model/classifier.ts";
import {
  type Choice,
  type Conflict,
  MAX_CONFLICTS,
  mergeSources,
  resolveConflicts,
} from "../src/model/merge.ts";

const BASE = "Alpha.\n\nBeta.\n\nGamma.\n";
const OURS = "Alpha mine.\n\nBeta mine.\n\nGamma.\n";
const THEIRS = "Alpha dev.\n\nBeta.\n\nGamma dev.\n";

function conflictsOf(base: string, ours: string, theirs: string): Conflict[] {
  const outcome = mergeSources(base, ours, theirs, classifier);
  assert(!outcome.ok && outcome.reason === "conflicts", JSON.stringify(outcome));
  return outcome.conflicts;
}

const resolved = (base: string, ours: string, theirs: string, choices: Choice[]) =>
  resolveConflicts(
    { base, ours, theirs },
    conflictsOf(base, ours, theirs),
    choices,
    classifier,
  );

Deno.test("REQ-117, BR-41: a conflict holds both versions of the block both sides changed", () => {
  assertEquals(conflictsOf(BASE, OURS, THEIRS), [
    {
      start: 0,
      end: 1,
      ours: { from: 0, lines: ["Alpha mine."] },
      theirs: { from: 0, lines: ["Alpha dev."] },
    },
  ]);
});

Deno.test("REQ-118, BR-41: taking theirs merges their block with the other changes of both sides", () => {
  assertEquals(resolved(BASE, OURS, THEIRS, ["theirs"]), {
    ok: true,
    merged: "Alpha dev.\n\nBeta mine.\n\nGamma dev.\n",
  });
});

Deno.test("REQ-117: keeping mine merges my block with the other changes of both sides", () => {
  assertEquals(resolved(BASE, OURS, THEIRS, ["ours"]), {
    ok: true,
    merged: "Alpha mine.\n\nBeta mine.\n\nGamma dev.\n",
  });
});

Deno.test("SUC-08: each conflict has the lines of both sides and where they start there", () => {
  const base = "Intro.\n\nAlpha.\n\nBeta.\n\nGamma.\n";
  const ours = "Intro.\n\nNew.\n\nAlpha mine.\n\nBeta.\n\nGamma mine.\n";
  const theirs = "Intro dev.\n\nAlpha dev.\n\nBeta.\n\nGamma dev.\nmore\n";
  assertEquals(conflictsOf(base, ours, theirs), [
    {
      // The diff places the change as late as possible: after the blank line, up to the next one.
      start: 2,
      end: 4,
      ours: { from: 2, lines: ["New.", "", "Alpha mine.", ""] },
      theirs: { from: 2, lines: ["Alpha dev.", ""] },
    },
    {
      start: 6,
      end: 7,
      ours: { from: 8, lines: ["Gamma mine."] },
      theirs: { from: 6, lines: ["Gamma dev.", "more"] },
    },
  ]);
  const ok = resolveConflicts(
    { base, ours, theirs },
    conflictsOf(base, ours, theirs),
    ["ours", "theirs"],
    classifier,
  );
  assertEquals(ok, {
    ok: true,
    merged: "Intro dev.\n\nNew.\n\nAlpha mine.\n\nBeta.\n\nGamma dev.\nmore\n",
  });
});

Deno.test("SUC-08: neighbouring blocks that both sides changed are separate conflicts", () => {
  const conflicts = conflictsOf(
    BASE,
    "Alpha 1.\n\nBeta 1.\n\nGamma.\n",
    "Alpha 2.\n\nBeta 2.\n\nGamma.\n",
  );
  assertEquals(conflicts.map((c) => [c.start, c.end]), [[0, 1], [2, 3]]);
  const out = resolveConflicts(
    {
      base: BASE,
      ours: "Alpha 1.\n\nBeta 1.\n\nGamma.\n",
      theirs: "Alpha 2.\n\nBeta 2.\n\nGamma.\n",
    },
    conflicts,
    ["theirs", "ours"],
    classifier,
  );
  assertEquals(out, { ok: true, merged: "Alpha 2.\n\nBeta 1.\n\nGamma.\n" });
});

Deno.test("SUC-08, BR-41: a conflict inside a box covers the whole box", () => {
  const base = "Intro.\n\n****\nOne.\n\nTwo.\n****\n\nOutro.\n";
  const conflicts = conflictsOf(
    base,
    base.replace("Two.", "Two mine."),
    base.replace("Two.", "Two dev."),
  );
  assertEquals(conflicts.map((c) => [c.start, c.end]), [[2, 7]]);
  assertEquals(conflicts[0].ours.lines, ["****", "One.", "", "Two mine.", "****"]);
});

Deno.test("SUC-08: a conflict in a nested box covers the outer box", () => {
  const base = "====\nOuter.\n\n****\nIn.\n****\n====\n\nAfter.\n";
  const conflicts = conflictsOf(base, base.replace("In.", "In 1."), base.replace("In.", "In 2."));
  assertEquals(conflicts.map((c) => [c.start, c.end]), [[0, 7]]);
});

Deno.test("SUC-08, D-R2-13: changes of different rows of one table are one conflict", () => {
  const base = "|===\n|a |b\n\n|c |d\n|===\n\nAfter.\n";
  const conflicts = conflictsOf(base, base.replace("|a", "|a1"), base.replace("|d", "|d2"));
  assertEquals(conflicts.map((c) => [c.start, c.end]), [[0, 5]]);
  assertEquals(conflicts[0].theirs.lines, ["|===", "|a |b", "", "|c |d2", "|==="]);
});

Deno.test("REQ-119: more than 50 conflicts fail the merge", () => {
  const paragraphs = (n: number, change: (i: number) => string) =>
    Array.from({ length: n }, (_, i) => i % 2 === 0 ? change(i + 1) : `P${i + 1}.`).join("\n\n") +
    "\n";
  const base = paragraphs(101, (i) => `P${i}.`);
  const many = (side: string, limit: number) =>
    paragraphs(101, (i) => i <= limit ? `P${i} ${side}.` : `P${i}.`);
  // 51 odd paragraphs up to P101, 50 up to P99.
  assertEquals(mergeSources(base, many("mine", 101), many("dev", 101), classifier), {
    ok: false,
    reason: "overlap",
  });
  assertEquals(conflictsOf(base, many("mine", 99), many("dev", 99)).length, MAX_CONFLICTS);
});

Deno.test("SUC-08: a resolution that reads differently from both sides' blocks fails", () => {
  // The writer's unclosed delimiter turns everything after it into one block that neither side has.
  const ours = "Alpha.\n----\n\nBeta.\n\nGamma.\n";
  const theirs = "Alpha dev.\n\nBeta.\n\nGamma dev.\n";
  assertEquals(resolved(BASE, ours, theirs, ["ours"]), { ok: false, reason: "shape" });
  assertEquals(resolved(BASE, ours, theirs, ["theirs"]), {
    ok: true,
    merged: "Alpha dev.\n\nBeta.\n\nGamma dev.\n",
  });
});

Deno.test("BR-41: a choice is needed for every conflict", () => {
  assertEquals(
    resolveConflicts(
      { base: BASE, ours: OURS, theirs: THEIRS },
      conflictsOf(BASE, OURS, THEIRS),
      [],
      classifier,
    ),
    { ok: false, reason: "shape" },
  );
});

Deno.test("SUC-08: a change outside the conflicts covers the blocks it reaches", () => {
  // The writer joins Beta and Gamma by deleting the blank line between them.
  assertEquals(
    resolved(BASE, "Alpha mine.\n\nBeta.\nGamma.\n", "Alpha dev.\n\nBeta.\n\nGamma.\n", ["theirs"]),
    {
      ok: true,
      merged: "Alpha dev.\n\nBeta.\nGamma.\n",
    },
  );
});

Deno.test("SUC-08: a change of the closing fence covers the whole box", () => {
  const base = "Intro.\n\n****\nOne.\n****\nAfter.\n\nEnd.\n";
  const conflicts = conflictsOf(
    base,
    base.replace("After.", "After mine."),
    "Intro.\n\n****\nOne.\n*****\nAfter.\n\nEnd.\n",
  );
  assertEquals(conflicts.map((c) => [c.start, c.end]), [[2, 6]]);
});

Deno.test("SUC-08: two insertions at one place inside a block cover the block", () => {
  const base = "L1\nL2\n\nNext.\n";
  const conflicts = conflictsOf(base, "L1\nX\nL2\n\nNext.\n", "L1\nY\nL2\n\nNext.\n");
  assertEquals(conflicts.map((c) => [c.start, c.end]), [[0, 2]]);
  assertEquals(conflicts[0].ours.lines, ["L1", "X", "L2"]);
});

Deno.test("SUC-08: a change that meets a conflict at its edge goes into it", () => {
  const base = "A1\nA2\n\nB.\n\nC.\n";
  const ours = "A1 mine\nA2\nB mine.\n\nC.\n";
  const theirs = "A1 dev\nA2\n\nB.\n\nC.\n";
  // The deleted blank line reaches the blank line after "B." too.
  assertEquals(conflictsOf(base, ours, theirs).map((c) => [c.start, c.end]), [[0, 5]]);
  assertEquals(resolved(base, ours, theirs, ["theirs"]), { ok: true, merged: theirs });
});

Deno.test("SUC-08: a change both sides made alike is no conflict and is taken once", () => {
  const ours = "Alpha mine.\n\nBeta.\n\nGamma!\n";
  const theirs = "Alpha dev.\n\nBeta.\n\nGamma!\n";
  assertEquals(conflictsOf(BASE, ours, theirs).map((c) => [c.start, c.end]), [[0, 1]]);
  assertEquals(resolved(BASE, ours, theirs, ["theirs"]), { ok: true, merged: theirs });
});

Deno.test("SUC-08: conflicts that do not fit the versions fail the resolution", () => {
  const sources = { base: BASE, ours: OURS, theirs: THEIRS };
  const [conflict] = conflictsOf(BASE, OURS, THEIRS);
  // Lines that neither version has in that place: the result reads differently.
  const forged = { ...conflict, ours: { from: 0, lines: ["Alpha mine.", "Beta mine."] } };
  assertEquals(resolveConflicts(sources, [forged], ["ours"], classifier), {
    ok: false,
    reason: "shape",
  });
  // Two conflicts over the same lines.
  assertEquals(resolveConflicts(sources, [conflict, conflict], ["ours", "ours"], classifier), {
    ok: false,
    reason: "shape",
  });
});

// Review F-01: the post-check took every R2 block kind for read-only, so keeping mine failed.
const R2_CONFLICTS: [string, string, string, string][] = [
  [
    "a picture",
    "image::a.png[Alt]\n\nP.\n",
    "image::a.png[Mine]\n\nP.\n",
    "image::a.png[Dev]\n\nP.\n",
  ],
  [
    "a table",
    "|===\n|a |b\n|===\n\nP.\n",
    "|===\n|a |b mine\n|===\n\nP.\n",
    "|===\n|a |b dev\n|===\n\nP.\n",
  ],
  ["code", "----\nx\n----\n\nP.\n", "----\nmine\n----\n\nP.\n", "----\ndev\n----\n\nP.\n"],
  [
    "a box",
    "[NOTE]\n====\nIn.\n====\n",
    "[TIP]\n====\nIn.\n====\n",
    "[WARNING]\n====\nIn.\n====\n",
  ],
  ["an admonition paragraph", "NOTE: In.\n", "TIP: In.\n", "WARNING: In.\n"],
];
for (const [what, base, ours, theirs] of R2_CONFLICTS) {
  Deno.test(`REQ-117, BR-41: keeping mine works for ${what}`, () => {
    assertEquals(resolved(base, ours, theirs, ["ours"]), { ok: true, merged: ours });
    assertEquals(resolved(base, ours, theirs, ["theirs"]), { ok: true, merged: theirs });
  });
}

Deno.test("REQ-072, BR-26: my changed code, table and picture merge with their paragraph", () => {
  const base = "----\nx\n----\n\n|===\n|a\n|===\n\nimage::a.png[Alt]\n\nP.\n";
  const ours = "----\nmine\n----\n\n|===\n|a mine\n|===\n\nimage::a.png[Mine]\n\nP.\n";
  const theirs = base.replace("P.", "P dev.");
  assertEquals(mergeSources(base, ours, theirs, classifier), {
    ok: true,
    merged: ours.replace("P.", "P dev."),
  });
});
