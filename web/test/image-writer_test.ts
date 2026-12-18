// UC-09, BR-39, REQ-104, REQ-107: the writer of block images; a kept image keeps its bytes, a
// changed description or title rewrites only its value or its line. Every write reads back as the
// editor shows it (SUC-07) and Asciidoctor agrees with the reader (ADR-002).
import { assert, assertEquals } from "@std/assert";
import { classifier } from "../src/model/classifier.ts";
import type { SequenceItem } from "../src/model/document.ts";
import { changedRegions, readsBackAround, readsBackWhole } from "../src/model/self-check.ts";
import { SourceWriter } from "../src/model/serializer.ts";
import type { Run } from "../src/model/inline.ts";
import { disagreements } from "./oracle.ts";
import { textRuns } from "./runs.ts";

type Image = Extract<SequenceItem, { image: number | null }>;

function base(source: string): SequenceItem[] {
  return new SourceWriter(source, classifier.read(source)).sequenceFor(new Map());
}

/** The written source, checked to read back as shown and to agree with Asciidoctor; null if refused. */
function write(source: string, sequence: SequenceItem[]): string | null {
  const blocks = classifier.read(source);
  const writer = new SourceWriter(source, blocks);
  const plan = writer.plan(sequence);
  const written = plan && writer.writePlan(plan);
  if (plan === null || written === null) return null;
  assert(readsBackWhole(classifier, source, blocks, writer, plan), written);
  const basePlan = writer.plan(base(source))!;
  assert(
    readsBackAround(classifier, source, blocks, writer, plan, changedRegions(basePlan, plan)),
    written,
  );
  assertEquals(disagreements(written), [], written);
  return written;
}

/** The base sequence with image `n` (counted among image items) changed by `change`. */
function withImage(source: string, n: number, change: Partial<Image>): SequenceItem[] {
  const s = base(source);
  const at = s.flatMap((it, i) => "image" in it ? [i] : [])[n];
  s[at] = { ...(s[at] as Image), ...change };
  return s;
}

const DOC = "= Guide\n:imagesdir: images\n\nIntro.\n\n.Our logo\nimage::logo.png[Logo,200]\n\n" +
  "Text with image:logo.png[small logo] inside.\n";

Deno.test("C-13: the base shows a block image with its target, description and title", () => {
  const image = base(DOC).find((it) => "image" in it);
  assertEquals(image, { image: 2, target: "logo.png", description: "Logo", title: "Our logo" });
  assertEquals(write(DOC, base(DOC)), DOC);
});

Deno.test("add-image.feature: Changing the description keeps the other attributes", () => {
  assertEquals(
    write(DOC, withImage(DOC, 0, { description: "Company logo, blue" })),
    DOC.replace("image::logo.png[Logo,200]", 'image::logo.png["Company logo, blue",200]'),
  );
});

Deno.test("add-image.feature: Changing the title rewrites only the title line", () => {
  assertEquals(
    write(DOC, withImage(DOC, 0, { title: "The logo" })),
    DOC.replace(".Our logo", ".The logo"),
  );
});

Deno.test("BR-39: a new title goes directly above the macro, below ID and role lines", () => {
  const source = "Intro.\n\n[[logo]]\n[.big]\nimage::logo.png[Logo]\n";
  assertEquals(
    write(source, withImage(source, 0, { title: "The logo" })),
    "Intro.\n\n[[logo]]\n[.big]\n.The logo\nimage::logo.png[Logo]\n",
  );
});

Deno.test("BR-39: an emptied title removes its line; an empty description keeps the others", () => {
  assertEquals(
    write(DOC, withImage(DOC, 0, { title: null })),
    DOC.replace(".Our logo\n", ""),
  );
  assertEquals(
    write(DOC, withImage(DOC, 0, { description: "" })),
    DOC.replace("[Logo,200]", "[,200]"),
  );
});

Deno.test("BR-39: a kept image keeps its bytes and line ends", () => {
  const source = "Intro.\r\n\r\n.T\r\nimage::a.png[ x , 200 ]  \r\n\r\nEnd.\r\n";
  assertEquals(write(source, base(source)), source);
  assertEquals(
    write(source, withImage(source, 0, { description: "y" })),
    "Intro.\r\n\r\n.T\r\nimage::a.png[ y , 200 ]  \r\n\r\nEnd.\r\n",
  );
  assertEquals(
    write(source, withImage(source, 0, { title: "New" })),
    "Intro.\r\n\r\n.New\r\nimage::a.png[ x , 200 ]  \r\n\r\nEnd.\r\n",
  );
});

Deno.test("REQ-107: a block image is deleted as a whole", () => {
  const s = base(DOC).filter((it) => !("image" in it));
  assertEquals(
    write(DOC, s),
    "= Guide\n:imagesdir: images\n\nIntro.\n\nText with image:logo.png[small logo] inside.\n",
  );
});

Deno.test("BR-39: a new block image is image::path[description] with a blank line around it", () => {
  const s = base(DOC);
  const at = s.findIndex((it) => "paragraph" in it);
  s.splice(at + 1, 0, { image: null, target: "new.png", description: "A, B", title: null });
  assertEquals(
    write(DOC, s),
    DOC.replace("Intro.\n\n", 'Intro.\n\nimage::new.png["A, B"]\n\n'),
  );
});

Deno.test("M-33: a description or title that cannot be written is refused", () => {
  for (
    const change of [
      { description: "{x}" },
      { description: "a\nb" },
      { title: "*bold*" },
      { title: ".dot" },
      { title: " lead" },
      { title: "a\nb" },
      { title: "{x}" },
      { target: "other.png" },
    ]
  ) {
    assertEquals(write(DOC, withImage(DOC, 0, change)), null, JSON.stringify(change));
  }
});

Deno.test("SUC-07: the self-check sees a changed description and title", () => {
  const blocks = classifier.read(DOC);
  const writer = new SourceWriter(DOC, blocks);
  const basePlan = writer.plan(base(DOC))!;
  const plan = writer.plan(withImage(DOC, 0, { description: "x" }))!;
  assertEquals(changedRegions(basePlan, plan).length > 0, true);
  const titled = writer.plan(withImage(DOC, 0, { title: "x" }))!;
  assertEquals(changedRegions(basePlan, titled).length > 0, true);
});

Deno.test("VR-11: a typed line that reads as a block image stays a paragraph", () => {
  const s = base(DOC);
  const at = s.findIndex((it) => "paragraph" in it);
  s[at] = {
    paragraph: (s[at] as { paragraph: number }).paragraph,
    runs: textRuns("image::a b.png[x]"),
  };
  const written = write(DOC, s)!;
  assertEquals(classifier.read(written).filter((b) => b.kind === "image").length, 1);
});

Deno.test("BR-39: an inline image with a new description rewrites only its atom", () => {
  const s = base(DOC);
  const at = s.findLastIndex((it) => "paragraph" in it);
  const p = s[at] as { paragraph: number; runs: readonly Run[] };
  s[at] = {
    paragraph: p.paragraph,
    runs: p.runs.map((r) =>
      "atom" in r ? { atom: "image:logo.png[tiny logo]", marks: r.marks } : r
    ),
  };
  assertEquals(
    write(DOC, s),
    DOC.replace("image:logo.png[small logo]", "image:logo.png[tiny logo]"),
  );
});
