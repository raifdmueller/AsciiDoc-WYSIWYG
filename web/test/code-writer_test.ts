// UC-10, BR-40, REQ-114 to REQ-116: the writer of code blocks; every write reads back as shown
// (SUC-07) and Asciidoctor agrees with the reader (ADR-002).
import { assert, assertEquals } from "@std/assert";
import { classifier } from "../src/model/classifier.ts";
import type { SequenceItem } from "../src/model/document.ts";
import { changedRegions, readsBackWhole } from "../src/model/self-check.ts";
import { SourceWriter } from "../src/model/serializer.ts";
import { textRuns } from "./runs.ts";
import { disagreements } from "./oracle.ts";

type Code = Extract<SequenceItem, { code: number | null }>;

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
  assertEquals(disagreements(written), [], written);
  return written;
}

/** The base sequence with code block `n` (counted among code items) changed by `change`. */
function withCode(source: string, n: number, change: Partial<Code>): SequenceItem[] {
  const s = base(source);
  const at = s.flatMap((it, i) => "code" in it ? [i] : [])[n];
  s[at] = { ...(s[at] as Code), ...change };
  return s;
}

const DOC = 'Intro.\n\n[source,bash]\n----\n./gradlew build\necho  "two  spaces"\n----\n';

Deno.test("edit-code.feature: Code is written exactly as typed", () => {
  const text = './gradlew build --info *.adoc\necho  "two  spaces"';
  assertEquals(
    write(DOC, withCode(DOC, 0, { text })),
    DOC.replace("./gradlew build", "./gradlew build --info *.adoc"),
  );
});

Deno.test("edit-code.feature: Enter and Tab insert a line and spaces", () => {
  const text = './gradlew build\n    --offline\necho  "two  spaces"';
  assertEquals(
    write(DOC, withCode(DOC, 0, { text })),
    DOC.replace("build\n", "build\n    --offline\n"),
  );
});

Deno.test("BR-40: unchanged code lines keep their bytes, line ends and trailing spaces", () => {
  const source = "Intro.\r\n\r\n----\r\na  \r\n\tb\r\n----\r\n";
  assertEquals(
    write(source, withCode(source, 0, { text: "a  \n\tb\nc" })),
    "Intro.\r\n\r\n----\r\na  \r\n\tb\r\nc\r\n----\r\n",
  );
  // A line keeps its own line end where the document mixes them.
  const mixed = "A.\n\n----\r\nx\r\ny\n----\n";
  assertEquals(
    write(mixed, withCode(mixed, 0, { text: "x\ny\nz" })),
    "A.\n\n----\r\nx\r\ny\nz\n----\n",
  );
});

Deno.test("edit-code.feature: Changing the language rewrites only the style line", () => {
  assertEquals(
    write(DOC, withCode(DOC, 0, { language: "powershell" })),
    DOC.replace("[source,bash]", "[source,powershell]"),
  );
});

Deno.test("BR-40: a language is added above the delimiter, or removed alone", () => {
  const plain = ".Build\n[[b]]\n----\nmake\n----\n";
  assertEquals(
    write(plain, withCode(plain, 0, { language: "bash" })),
    ".Build\n[[b]]\n[source,bash]\n----\nmake\n----\n",
  );
  assertEquals(write(DOC, withCode(DOC, 0, { language: null })), DOC.replace(",bash", ""));
  const shorthand = "[,ruby]\n----\nx\n----\n";
  assertEquals(write(shorthand, withCode(shorthand, 0, { language: null })), "----\nx\n----\n");
  const options = "[source%linenums,java,indent=0]\n----\nx\n----\n";
  assertEquals(
    write(options, withCode(options, 0, { language: "kotlin" })),
    "[source%linenums,kotlin,indent=0]\n----\nx\n----\n",
  );
  assertEquals(
    write(options, withCode(options, 0, { language: null })),
    "[source%linenums,indent=0]\n----\nx\n----\n",
  );
  const listing = "[listing]\n----\nx\n----\n";
  assertEquals(
    write(listing, withCode(listing, 0, { language: "sql" })),
    "[source,sql]\n----\nx\n----\n",
  );
});

Deno.test("edit-code.feature: A literal block offers no language", () => {
  const literal = "....\nplain text\n....\n";
  assertEquals(write(literal, withCode(literal, 0, { language: "bash" })), null);
  assertEquals(
    write(literal, withCode(literal, 0, { text: "plain  text" })),
    "....\nplain  text\n....\n",
  );
});

Deno.test("edit-code.feature: Insert a code block", () => {
  const source = "Intro.\n\nMore.\n";
  const s = base(source);
  s.splice(1, 0, { code: null, language: null, literal: false, text: "make" });
  assertEquals(write(source, s), "Intro.\n\n----\nmake\n----\n\nMore.\n");
  s[1] = { code: null, language: "bash", literal: false, text: "" };
  assertEquals(write(source, s), "Intro.\n\n[source,bash]\n----\n----\n\nMore.\n");
});

Deno.test("BR-40: an emptied code block keeps its delimiters", () => {
  assertEquals(
    write(DOC, withCode(DOC, 0, { text: "" })),
    "Intro.\n\n[source,bash]\n----\n----\n",
  );
});

Deno.test("REQ-115: Delete code block removes it with its metadata", () => {
  const source = "Intro.\n\n.Build\n[source,bash]\n----\nmake\n----\n\nEnd.\n";
  const s = base(source).filter((it) => !("code" in it));
  assertEquals(write(source, s), "Intro.\n\nEnd.\n");
});

Deno.test("REQ-116: a line that would end the block is not written", () => {
  for (const line of ["----", "-----", "---- "]) {
    assertEquals(write(DOC, withCode(DOC, 0, { text: `a\n${line}` })), null, line);
  }
  assertEquals(write(DOC, withCode(DOC, 0, { text: "a\n---\n- ---" })) !== null, true);
  const added = base(DOC);
  added.push({ code: null, language: null, literal: false, text: "----" });
  assertEquals(write(DOC, added), null);
  const literal = "......\nx\n......\n";
  assertEquals(write(literal, withCode(literal, 0, { text: "......." })), null);
  assertEquals(write(literal, withCode(literal, 0, { text: "....." })) !== null, true);
});

Deno.test("BR-17: a code block of the base stays at its place", () => {
  const source = "A.\n\n----\nx\n----\n\nB.\n";
  const s = base(source);
  assertEquals(write(source, [s[2], s[1], s[0]]), null);
});

Deno.test("BR-33, BR-40: a new code block inside a box touches the fences", () => {
  const source = "====\nRun:\n====\n";
  const s = base(source);
  s.splice(2, 0, { code: null, language: null, literal: false, text: "make" });
  assertEquals(write(source, s), "====\nRun:\n\n----\nmake\n----\n====\n");
  const t = base(source);
  t.splice(1, 1, { code: null, language: null, literal: false, text: "make" });
  assertEquals(write(source, t), "====\n----\nmake\n----\n====\n");
  // BR-33, BR-40: an empty code block is content; the box stays.
  t[1] = { code: null, language: null, literal: false, text: "" };
  assertEquals(write(source, t), "====\n----\n----\n====\n");
});

Deno.test("REQ-114: code text next to edited paragraphs", () => {
  const s = withCode(DOC, 0, { text: "make" });
  s[0] = { paragraph: 0, runs: textRuns("Intro, edited.") };
  assertEquals(write(DOC, s), "Intro, edited.\n\n[source,bash]\n----\nmake\n----\n");
});

Deno.test("REQ-082, REQ-075: the check while typing reads a changed code block back", () => {
  const writer = new SourceWriter(DOC, classifier.read(DOC));
  const plan = (s: SequenceItem[]) => writer.plan(s)!;
  const before = plan(base(DOC));
  assertEquals(changedRegions(before, plan(withCode(DOC, 0, { text: "make" }))), [1]);
  assertEquals(changedRegions(before, plan(withCode(DOC, 0, { language: "sh" }))), [1]);
  const added = base(DOC);
  added.push({ code: null, language: null, literal: false, text: "a" });
  const typed = [...added];
  typed[2] = { code: null, language: null, literal: false, text: "ab" };
  assertEquals(changedRegions(plan(added), plan(typed)), [2]);
  const named = [...added];
  named[2] = { code: null, language: "sh", literal: false, text: "a" };
  assertEquals(changedRegions(plan(added), plan(named)), [2]);
});

Deno.test("BR-40: a code block the editor shows read-only stays as it is", () => {
  const s = base(DOC).map((it) => "code" in it ? { fixed: it.code! } : it);
  assertEquals(write(DOC, s), DOC);
  s[0] = { paragraph: 0, runs: textRuns("Intro, edited.") };
  assertEquals(write(DOC, s), DOC.replace("Intro.", "Intro, edited."));
});
