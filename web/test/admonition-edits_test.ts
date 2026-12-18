// UC-07, C-15, BR-31, BR-34, REQ-090, REQ-095: admonition paragraphs in the final sequence. The
// label is a managed piece: text edits keep it, a kind change rewrites only the label, and a
// paragraph gains or loses it with its text bytes kept. The self-check reads every result back.
import { assertEquals } from "@std/assert";
import { classifier, classify } from "../src/model/classifier.ts";
import type { Block, FinalSequence, SequenceItem } from "../src/model/document.ts";
import { blockShape, readsBackWhole } from "../src/model/self-check.ts";
import { SourceWriter } from "../src/model/serializer.ts";
import { textRuns } from "./runs.ts";

const DOC = "Intro\nsecond line.\n\nTIP:\tShort *note*.\n\nEnd.\n";

/** The base as the editor shows it. */
function base(source: string): SequenceItem[] {
  return new SourceWriter(source, classify(source)).sequenceFor(new Map());
}

/** The written source, after the self-check of SUC-07 accepted it; null if either refused. */
function write(source: string, sequence: FinalSequence): string | null {
  const blocks = classify(source);
  const writer = new SourceWriter(source, blocks);
  const plan = writer.plan(sequence);
  if (plan === null) return null;
  const written = writer.writePlan(plan);
  if (written === null) return null;
  return readsBackWhole(classifier, source, blocks, writer, plan) ? written : null;
}

const note = (id: number | null, label: string, text: string): SequenceItem =>
  ({ admonition: id, label, runs: textRuns(text) }) as SequenceItem;

Deno.test("C-15: the base shows an admonition paragraph with its label and text", () => {
  const { runs, ...rest } = base(DOC)[1] as { runs: unknown };
  assertEquals(rest, { admonition: 1, label: "TIP" });
  const block = classify(DOC)[1] as Extract<Block, { kind: "admonition" }>;
  assertEquals(runs, block.content.runs);
});

Deno.test("edit-box.feature: An admonition paragraph shows as a box and its text is editable", () => {
  const sequence = base(DOC);
  sequence[1] = note(1, "TIP", "Short note here.");
  assertEquals(write(DOC, sequence), "Intro\nsecond line.\n\nTIP:\tShort note here.\n\nEnd.\n");
});

Deno.test("edit-box.feature: An admonition paragraph changes its label", () => {
  const sequence = base(DOC);
  const item = sequence[1] as { runs: unknown };
  sequence[1] = { admonition: 1, label: "IMPORTANT", runs: item.runs } as SequenceItem;
  // BR-34: only the label changes; the whitespace after the colon and the text keep their bytes.
  assertEquals(write(DOC, sequence), "Intro\nsecond line.\n\nIMPORTANT:\tShort *note*.\n\nEnd.\n");
});

Deno.test("edit-box.feature: A paragraph becomes a note and back", () => {
  const sequence = base(DOC);
  const intro = sequence[0] as { runs: unknown };
  sequence[0] = { admonition: 0, label: "NOTE", runs: intro.runs } as SequenceItem;
  const noted = write(DOC, sequence);
  assertEquals(noted, "NOTE: Intro\nsecond line.\n\nTIP:\tShort *note*.\n\nEnd.\n");
  const back = base(noted!);
  const runs = (back[0] as { runs: unknown }).runs;
  back[0] = { paragraph: 0, runs } as SequenceItem;
  assertEquals(write(noted!, back), DOC);
});

Deno.test("BR-34: an admonition paragraph without its label keeps its text bytes", () => {
  const sequence = base(DOC);
  const tip = sequence[1] as { runs: unknown };
  sequence[1] = { paragraph: 1, runs: tip.runs } as SequenceItem;
  assertEquals(write(DOC, sequence), "Intro\nsecond line.\n\nShort *note*.\n\nEnd.\n");
});

Deno.test("UC-07: a new admonition paragraph is written with its label", () => {
  const sequence = base(DOC);
  sequence.splice(2, 0, note(null, "WARNING", "Back up first."));
  assertEquals(
    write(DOC, sequence),
    "Intro\nsecond line.\n\nTIP:\tShort *note*.\n\nWARNING: Back up first.\n\nEnd.\n",
  );
});

Deno.test("BR-18: an emptied admonition paragraph is removed with its label", () => {
  const sequence = base(DOC);
  sequence[1] = note(1, "TIP", "");
  assertEquals(write(DOC, sequence), "Intro\nsecond line.\n\nEnd.\n");
});

Deno.test("BR-17: an admonition paragraph is no fixed block", () => {
  const sequence = base(DOC);
  sequence[1] = { fixed: 1 };
  assertEquals(write(DOC, sequence), null);
});

Deno.test("SUC-07: the self-check sees the label", () => {
  const shape = (source: string) => blockShape(classify(source)[0], source);
  assertEquals(shape("NOTE: Same text.") === shape("TIP: Same text."), false);
  assertEquals(shape("NOTE: Same text.") === shape("NOTE:\tSame text."), true);
  assertEquals(shape("NOTE: Same text.") === shape("Same text."), false);
});
