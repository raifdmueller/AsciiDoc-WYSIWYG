// UC-07, C-11, BR-31, BR-33, ADR-010: the final sequence inside boxes. Fences at their place are anchors; a
// region inside a box treats its fences as the document's start and end. Every result passes the
// self-check of SUC-07.
import { assertEquals } from "@std/assert";
import { classifier, classify } from "../src/model/classifier.ts";
import type { FinalSequence, SequenceItem } from "../src/model/document.ts";
import { changedRegions, readsBackAround, readsBackWhole } from "../src/model/self-check.ts";
import { SourceWriter } from "../src/model/serializer.ts";
import { textRuns } from "./runs.ts";

const DOC = "Intro.\n\n[WARNING]\n.Careful\n====\nBack up first.\n\n* one\n* two\n====\n\nEnd.\n";

function base(source: string): SequenceItem[] {
  return new SourceWriter(source, classify(source)).sequenceFor(new Map());
}

function write(source: string, sequence: FinalSequence): string | null {
  const blocks = classify(source);
  const writer = new SourceWriter(source, blocks);
  const plan = writer.plan(sequence);
  if (plan === null) return null;
  const written = writer.writePlan(plan);
  if (written === null) return null;
  return readsBackWhole(classifier, source, blocks, writer, plan) ? written : null;
}

const para = (id: number | null, text: string): SequenceItem => ({
  paragraph: id,
  runs: textRuns(text),
});

/** The index in the base sequence of the block that reads `text`. */
function at(sequence: SequenceItem[], text: string): number {
  return sequence.findIndex((it) =>
    "runs" in it && it.runs.map((r) => "text" in r ? r.text : "").join("") === text
  );
}

Deno.test("BR-33: a text edit in a box changes only its line", () => {
  const s = base(DOC);
  s[at(s, "Back up first.")] = para(2, "Back up first today.");
  assertEquals(write(DOC, s), DOC.replace("Back up first.", "Back up first today."));
});

Deno.test("BR-33: a new last block in a box touches the closing fence", () => {
  const source = "Intro.\n\n****\nSide note.\n****\n";
  const s = base(source);
  s.splice(at(s, "Side note.") + 1, 0, para(null, "More."));
  assertEquals(write(source, s), "Intro.\n\n****\nSide note.\n\nMore.\n****\n");
});

Deno.test("BR-33: a new first block in a box touches the opening fence", () => {
  const source = "****\nSide note.\n****\n";
  const s = base(source);
  s.splice(1, 0, para(null, "First."));
  assertEquals(write(source, s), "****\nFirst.\n\nSide note.\n****\n");
});

Deno.test("BR-33: a list in a box grows as outside", () => {
  const s = base(DOC);
  s.splice(at(s, "two") + 1, 0, {
    item: null,
    list: "bulleted",
    level: 1,
    runs: textRuns("three"),
  });
  assertEquals(write(DOC, s), DOC.replace("* two\n", "* two\n* three\n"));
});

Deno.test("BR-33: a block after a box stands apart by one blank line", () => {
  const source = "****\nSide note.\n****\n";
  const s = base(source);
  s.push(para(null, "After the box."));
  assertEquals(write(source, s), "****\nSide note.\n****\n\nAfter the box.\n");
});

Deno.test("BR-33: the last block in a box removed leaves no blank line at the fence", () => {
  const source = "****\nOne.\n\nTwo.\n****\n";
  const s = base(source);
  s[at(s, "Two.")] = para(2, "");
  assertEquals(write(source, s), "****\nOne.\n****\n");
});

Deno.test("BR-31, REQ-135: a sequence that keeps only one fence of a box is refused", () => {
  const s = base(DOC);
  assertEquals(write(DOC, s.filter((it) => !("fence" in it && it.fence === 1))), null);
});

Deno.test("BR-19, REQ-063: a paragraph with hard line breaks becomes a list item with its lines", () => {
  const source = "Intro.\n\n====\nYou like it? +\nWhat about it?\n====\n";
  const s = base(source);
  const i = 2;
  const p = s[i] as { paragraph: number; runs: readonly never[] };
  s[i] = { item: p.paragraph, list: "bulleted", level: 1, runs: p.runs };
  assertEquals(write(source, s), "Intro.\n\n====\n* You like it? +\nWhat about it?\n====\n");
});

/** The base sequence with the text of every block between `from` and `to` (base indices) removed. */
function emptied(source: string, from: string, to = from): SequenceItem[] {
  const s = base(source);
  const end = at(s, to);
  for (let i = at(s, from); i <= end; i++) {
    const it = s[i];
    if ("runs" in it) s[i] = { ...it, runs: [] } as SequenceItem;
  }
  return s;
}

Deno.test("BR-33, BR-18: an emptied box is not written, fences included", () => {
  const source = "Intro.\n\n****\nSide note.\n****\n\nEnd.\n";
  assertEquals(write(source, emptied(source, "Side note.")), "Intro.\n\nEnd.\n");
});

Deno.test("BR-33: an emptied box at the end of the document leaves no blank line", () => {
  const source = "Intro.\n\n[NOTE]\n====\nOne.\n\n* two\n====\n";
  assertEquals(write(source, emptied(source, "One.", "two")), "Intro.\n");
});

Deno.test("BR-33: an emptied box with a title keeps title and fences", () => {
  assertEquals(
    write(DOC, emptied(DOC, "Back up first.", "two")),
    "Intro.\n\n[WARNING]\n.Careful\n====\n====\n\nEnd.\n",
  );
});

Deno.test("BR-33: an emptied box with an ID keeps its fences", () => {
  const source = "Intro.\n\n[[side]]\n****\nSide note.\n****\n";
  assertEquals(write(source, emptied(source, "Side note.")), "Intro.\n\n[[side]]\n****\n****\n");
});

Deno.test("BR-33: an emptied inner box goes; the outer box keeps its other blocks", () => {
  const source = "====\nA.\n\n****\nB.\n****\n====\n";
  assertEquals(write(source, emptied(source, "B.")), "====\nA.\n====\n");
  const first = "====\n****\nB.\n****\n\nA.\n====\n";
  assertEquals(write(first, emptied(first, "B.")), "====\nA.\n====\n");
});

Deno.test("BR-33: an emptied box with an emptied box inside goes as a whole", () => {
  const source = "Intro.\n\n====\nA.\n\n****\nB.\n****\n====\n\nEnd.\n";
  assertEquals(write(source, emptied(source, "A.", "B.")), "Intro.\n\nEnd.\n");
});

Deno.test("BR-33: a box that was empty in the base stays", () => {
  const source = "Intro.\n\n****\n****\n";
  const s = base(source);
  s[at(s, "Intro.")] = para(0, "Intro today.");
  assertEquals(write(source, s), "Intro today.\n\n****\n****\n");
});

Deno.test("BR-33, REQ-082: the check while typing reads an emptied box back as gone", () => {
  const source = "Intro.\n\n====\nA.\n\n****\nB.\n****\n====\n\nEnd.\n";
  const blocks = classify(source);
  const writer = new SourceWriter(source, blocks);
  const before = writer.plan(base(source))!;
  const after = writer.plan(emptied(source, "A.", "B."))!;
  const changed = changedRegions(before, after);
  assertEquals(readsBackAround(classifier, source, blocks, writer, after, changed), true);
});
