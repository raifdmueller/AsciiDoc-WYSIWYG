// SUC-05 "writing back": BR-01 to BR-05, BR-09, BR-13, VR-11 (round-trip.feature).
import { assertEquals } from "@std/assert";
import { classify } from "../src/model/classifier.ts";
import { writeBack } from "../src/model/serializer.ts";
import { textEdits } from "./runs.ts";

/** Writes back `source` after replacing the text of the paragraph that currently reads `from`. */
function edit(source: string, ...changes: [from: string, to: string][]): string {
  const blocks = classify(source);
  const edits: [number, string][] = [];
  for (const [from, to] of changes) {
    const id = blocks.findIndex((b) => b.kind === "paragraph" && b.text === from);
    if (id < 0) throw new Error(`no paragraph "${from}"`);
    edits.push([id, to]);
  }
  const written = writeBack(source, blocks, textEdits(edits));
  if (written === null) throw new Error("the writer refused the edit");
  return written;
}

const GUIDE =
  "= Guide\n:toc:\n\nFirst paragraph.\n\n[NOTE]\nKeep this note.\n\nSecond paragraph.\n";

Deno.test("BR-01: writing back without edits returns the source unchanged", () => {
  assertEquals(writeBack(GUIDE, classify(GUIDE), new Map()), GUIDE);
});

Deno.test("round-trip.feature: Editing one paragraph changes only its lines", () => {
  const result = edit(GUIDE, ["Second paragraph.", "Second paragraph, revised."]);
  const before = GUIDE.split("\n");
  const after = result.split("\n");
  assertEquals(after.length, before.length);
  assertEquals(after.flatMap((l, i) => l === before[i] ? [] : [i + 1]), [9]);
  assertEquals(after[8], "Second paragraph, revised.");
});

const THREE = "Intro.\n\nThe first sentence.\nThe second sentence.\nThe third sentence.\n";

Deno.test("round-trip.feature: Line breaks within an edited paragraph stay stable", async (t) => {
  const old = "The first sentence. The second sentence. The third sentence.";
  const cases: [string, string, string][] = [
    [
      "replaces second with next",
      "The first sentence. The next sentence. The third sentence.",
      "The first sentence.\nThe next sentence.\nThe third sentence.",
    ],
    [
      "inserts More. after the first sentence",
      "The first sentence. More. The second sentence. The third sentence.",
      "The first sentence. More.\nThe second sentence.\nThe third sentence.",
    ],
    [
      "deletes the second sentence",
      "The first sentence. The third sentence.",
      "The first sentence.\nThe third sentence.",
    ],
  ];
  for (const [name, text, lines] of cases) {
    await t.step(name, () => assertEquals(edit(THREE, [old, text]), `Intro.\n\n${lines}\n`));
  }
});

Deno.test("BR-05: whitespace between words is not content", () => {
  assertEquals(
    edit(THREE, [
      "The first sentence. The second sentence. The third sentence.",
      "  The first   sentence. The second sentence.\tThe third sentence. ",
    ]),
    THREE,
  );
});

Deno.test("round-trip.feature: Escapes are readable and touch only words with markup characters", async (t) => {
  const cases: [string, string][] = [
    ["Use *stars* here.", "Use ++*stars*++ here."],
    ["1+1 is two.", "1{plus}1 is two."],
    ["C++ rocks.", "C{plus}{plus} rocks."],
    ["* Not a list", "++*++ Not a list"],
    ["== Not a heading", "{empty}== Not a heading"],
  ];
  for (const [typed, written] of cases) {
    await t.step(typed, () => {
      assertEquals(edit("Plain text.\n", ["Plain text.", typed]), `${written}\n`);
    });
  }
});

Deno.test("round-trip.feature: Every written line is protected, not only the first (SPEC-12)", () => {
  const source = "Alpha beta.\nGamma delta.\n";
  assertEquals(
    edit(source, ["Alpha beta. Gamma delta.", "Alpha beta. - delta."]),
    "Alpha beta.\n{empty}- delta.\n",
  );
  assertEquals(
    edit(source, ["Alpha beta. Gamma delta.", "Alpha beta. NOTE: delta."]),
    "Alpha beta.\n{empty}NOTE: delta.\n",
  );
  assertEquals(
    edit(source, ["Alpha beta. Gamma delta.", "Alpha beta. ----"]),
    "Alpha beta.\n{empty}----\n",
  );
});

Deno.test("SPEC-12: a first line that would become a two-line title with the next line is guarded", () => {
  const source = "Intro.\n\nab\n----\ncode\n----\n";
  assertEquals(edit(source, ["ab", "abcd"]), "Intro.\n\n{empty}abcd\n----\ncode\n----\n");
  const twoLines = "Intro.\n\nabcd\nxy\n----\ncode\n----\n";
  assertEquals(edit(twoLines, ["abcd xy", "abcd"]), "Intro.\n\n{empty}abcd\n----\ncode\n----\n");
});

Deno.test("SPEC-03: a guard moves with the line start, never into the middle of a line", () => {
  const source = "{empty}== Title-like\nsecond line\n";
  assertEquals(
    edit(source, ["== Title-like second line", "Now == Title-like second line"]),
    "Now == Title-like\nsecond line\n",
  );
});

Deno.test("round-trip.feature: Repeated words leave the most lines unchanged", () => {
  const result = edit(THREE, [
    "The first sentence. The second sentence. The third sentence.",
    "The first sentence. The third sentence.",
  ]);
  assertEquals(result, "Intro.\n\nThe first sentence.\nThe third sentence.\n");
});

Deno.test("round-trip.feature: An emptied last paragraph takes the blank line before it", () => {
  assertEquals(edit("First.\r\n\r\nLast.\r\n", ["Last.", ""]), "First.\r\n");
});

Deno.test("round-trip.feature: An emptied paragraph is removed", () => {
  assertEquals(edit("First.\n\nSecond.\n\nThird.\n", ["Second.", ""]), "First.\n\nThird.\n");
});

Deno.test("SPEC-11: BR-09 removes the blank line after, or before the last block, or none", async (t) => {
  const cases: [string, string, string][] = [
    ["last block: the blank line before goes", "First.\n\nGone away.\n", "First.\n"],
    ["no final newline stays so", "First.\n\nGone away.", "First."],
    ["only block", "Gone away.\n", ""],
    [
      "two blank lines after: one stays",
      "First.\n\nGone away.\n\n\nThird.\n",
      "First.\n\n\nThird.\n",
    ],
    ["trailing blank line at the end", "First.\n\nGone away.\n\n", "First.\n\n"],
    [
      "no blank line after, not last: no blank line goes",
      "Firs\n\nGone away.\n----\ncode\n----\n",
      "Firs\n\n----\ncode\n----\n",
    ],
    [
      "between two delimited blocks",
      "----\ncode\n----\nGone away.\n----\nmore\n----\n",
      "----\ncode\n----\n----\nmore\n----\n",
    ],
  ];
  for (const [name, source, expected] of cases) {
    await t.step(name, () => assertEquals(edit(source, ["Gone away.", ""]), expected));
  }
});

Deno.test("SPEC-11: two emptied neighbours leave no stray blank line", () => {
  assertEquals(edit("A.\n\nB.\n\nC.", ["B.", ""], ["C.", ""]), "A.");
});

Deno.test("round-trip.feature: File conventions are kept", async (t) => {
  const cases: [string, string, string][] = [
    [
      "CRLF line endings",
      "= T\r\n\r\nOld text.\r\nSecond.\r\n",
      "= T\r\n\r\nNew text.\r\nSecond.\r\n",
    ],
    ["LF line endings", "= T\n\nOld text.\nSecond.\n", "= T\n\nNew text.\nSecond.\n"],
    ["a UTF-8 byte order mark", "\ufeffOld text.\nSecond.\n", "\ufeffNew text.\nSecond.\n"],
    ["no final newline", "= T\n\nOld text.\nSecond.", "= T\n\nNew text.\nSecond."],
  ];
  for (const [name, source, expected] of cases) {
    await t.step(name, () => {
      assertEquals(edit(source, ["Old text. Second.", "New text. Second."]), expected);
    });
  }
});

Deno.test("BR-13: a removed last line keeps the absence of a final newline", () => {
  assertEquals(edit("A.\n\nOne\ntwo", ["One two", "One"]), "A.\n\nOne");
});

Deno.test("BR-05: unchanged lines keep trailing whitespace and their own line ending", () => {
  const source = "One two  \r\nthree four\nfive\n";
  assertEquals(
    edit(source, ["One two three four five", "One two three 4 five"]),
    "One two  \r\nthree 4\nfive\n",
  );
});

Deno.test("round-trip.feature: Unsupported constructs survive edits elsewhere", () => {
  const source = [
    "Edit me.",
    "",
    "ifdef::x[]",
    "Conditional.",
    "endif::[]",
    "",
    "include::other.adoc[]",
    "",
    "|===",
    "|a |b",
    "|===",
    "",
    "* item",
    "",
    "Keep me.",
    "",
  ].join("\n");
  const result = edit(source, ["Edit me.", "Edited."]);
  assertEquals(result, source.replace("Edit me.", "Edited."));
});

Deno.test("REQ-133, VR-11: a typed '> ' at a line start gets the line guard, never a quote", () => {
  assertEquals(edit("Plain text.\n", ["Plain text.", "> not a quote"]), "++>++ not a quote\n");
  const source = "Alpha beta.\nGamma delta.\n";
  assertEquals(
    edit(source, ["Alpha beta. Gamma delta.", "Alpha beta. > delta."]),
    "Alpha beta.\n++>++ delta.\n",
  );
});

Deno.test("BR-19: a moved paragraph with a hard line break is written with its break", async () => {
  const { classifier } = await import("../src/model/classifier.ts");
  const { SourceWriter } = await import("../src/model/serializer.ts");
  const { readsBackWhole } = await import("../src/model/self-check.ts");
  const source = "Intro.\n\nOne. +\nTwo.\n\nThree.\n";
  const blocks = classifier.read(source);
  const writer = new SourceWriter(source, blocks);
  const base = writer.sequenceFor(new Map());
  // The paragraph with the break and the one after it change places.
  const plan = writer.plan([base[0], base[2], base[1]])!;
  assertEquals(writer.writePlan(plan), "Intro.\n\nThree.\n\nOne. +\nTwo.\n");
  assertEquals(readsBackWhole(classifier, source, blocks, writer, plan), true);
  // Between two kept paragraphs the region has old lines to align with; the break cannot take
  // them, so the region is written paragraph by paragraph.
  const inner = "Intro.\n\nOne. +\nTwo.\n\nThree.\n\nEnd.\n";
  const innerBlocks = classifier.read(inner);
  const innerWriter = new SourceWriter(inner, innerBlocks);
  const s = innerWriter.sequenceFor(new Map());
  const innerPlan = innerWriter.plan([s[0], s[2], s[1], s[3]])!;
  assertEquals(innerWriter.writePlan(innerPlan), "Intro.\n\nThree.\n\nOne. +\nTwo.\n\nEnd.\n");
  assertEquals(readsBackWhole(classifier, inner, innerBlocks, innerWriter, innerPlan), true);
});
