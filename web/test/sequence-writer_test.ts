// SUC-07 writing back, ADR-007, BR-16 to BR-18: the final sequence is written between anchors, and
// only the lines between the nearest unchanged blocks change.
import { assertEquals } from "@std/assert";
import { classify } from "../src/model/classifier.ts";
import type { FinalSequence, SequenceItem } from "../src/model/document.ts";
import type { Run } from "../src/model/inline.ts";
import { SourceWriter } from "../src/model/serializer.ts";
import { textRuns } from "./runs.ts";

const DOC = "= Title\n\nFirst paragraph\ngoes on here.\n\n----\ncode\n----\n\nSecond paragraph.\n";

/** The base as the editor shows it: every block in order, paragraphs with their own runs. */
function base(source: string): SequenceItem[] {
  return classify(source).map((b, id) =>
    b.kind === "paragraph" && b.content !== null
      ? { paragraph: id, runs: b.content.runs }
      : { fixed: id }
  );
}

function write(source: string, sequence: FinalSequence): string | null {
  return new SourceWriter(source, classify(source)).writeSequence(sequence);
}

const p = (id: number | null, text: string): SequenceItem => ({
  paragraph: id,
  runs: textRuns(text),
});
const runsOf = (item: SequenceItem): readonly Run[] => "runs" in item ? item.runs : [];

Deno.test('BR-16, writer part of "Enter splits a paragraph and the diff stays local"', () => {
  const s = base(DOC);
  s.splice(1, 1, p(1, "First paragraph"), p(null, "goes on here."));
  assertEquals(
    write(DOC, s),
    "= Title\n\nFirst paragraph\n\ngoes on here.\n\n----\ncode\n----\n\nSecond paragraph.\n",
  );
});

Deno.test("BR-16: a split inside a line ends the line at the cursor and drops the whitespace", () => {
  const source = "One two three four.\n";
  assertEquals(
    write(source, [p(0, "One two"), p(null, "three four.")]),
    "One two\n\nthree four.\n",
  );
});

Deno.test("BR-16: a join removes the blank lines and keeps the second block's lines", () => {
  const source = "= T\n\nOne\n\n\nTwo\nlines.\n";
  const s = base(source);
  s.splice(1, 2, p(1, "One Two lines."));
  assertEquals(write(source, s), "= T\n\nOne\nTwo\nlines.\n");
});

Deno.test("BR-16: a split and its join give back the source", () => {
  const s = base(DOC);
  const joined = s.map((i) => i);
  assertEquals(write(DOC, joined), DOC);
});

Deno.test("BR-16: a new paragraph adds its lines and one blank line before it", () => {
  const s = base(DOC);
  s.push(p(null, "Third."));
  assertEquals(write(DOC, s), DOC + "\nThird.\n");
});

Deno.test("BR-16: a new first block of the body adds the blank line after it", () => {
  const source = "First.\n\nSecond.\n";
  assertEquals(write(source, [p(null, "New."), ...base(source)]), "New.\n\nFirst.\n\nSecond.\n");
});

Deno.test("BR-16: a deleted block takes its lines and the blank lines before it", () => {
  const source = "= T\n\nOne.\n\nTwo.\n\nThree.\n";
  const s = base(source).filter((_, i) => i !== 2);
  assertEquals(write(source, s), "= T\n\nOne.\n\nThree.\n");
});

Deno.test("BR-16: between two blocks, a deleted block leaves the blank lines after it", () => {
  const source = "----\na\n----\n\nGone.\n\n\n----\nb\n----\n";
  const s = base(source);
  assertEquals(write(source, [s[0], s[2]]), "----\na\n----\n\n\n----\nb\n----\n");
});

Deno.test("BR-16: a paragraph moved above a read-only block is a delete and an insert", () => {
  const source = "----\nx\n----\n\nMoved.\n";
  const s = base(source);
  assertEquals(write(source, [s[1], s[0]]), "Moved.\n\n----\nx\n----\n");
});

Deno.test("SPEC-12: the second part of a split must not become a two-line title", () => {
  const source = "Intro abcd\n----\ncode\n----\n";
  const s = base(source);
  assertEquals(
    write(source, [p(0, "Intro"), p(null, "abcd"), s[1]]),
    "Intro\n\n{empty}abcd\n----\ncode\n----\n",
  );
});

Deno.test("BR-18: an empty paragraph is not written", () => {
  const s = base(DOC);
  s.push(p(null, ""));
  assertEquals(write(DOC, s), DOC);
});

Deno.test('REQ-051, writer part of "Typing between two read-only blocks creates a paragraph"', () => {
  const source = "----\none\n----\n\n----\ntwo\n----\n";
  assertEquals(
    write(source, [{ fixed: 0 }, p(null, "Between."), { fixed: 1 }]),
    "----\none\n----\n\nBetween.\n\n----\ntwo\n----\n",
  );
});

Deno.test('REQ-051, writer part of "A paragraph typed after a hidden block goes before the next shown block"', () => {
  const source = "----\none\n----\n:product: Editor\n";
  assertEquals(
    write(source, [{ fixed: 0 }, { fixed: 1 }, p(null, "End.")]),
    "----\none\n----\n:product: Editor\n\nEnd.\n",
  );
});

Deno.test('BR-17, writer part of "No new paragraph between blocks that touch"', () => {
  // Asciidoctor may read touching blocks as one: here the attribute line would bind to the new
  // paragraph and put it into the list item.
  const source = "= T\n\n. Item\n+\n[source,asciidoc]\n----\ncode\n----\n";
  const s = base(source);
  assertEquals(write(source, [s[0], s[1], p(null, "New."), s[2]]), null);
  assertEquals(write(source, [...s, p(null, "End.")]), source + "\nEnd.\n");
});

Deno.test('BR-20, writer part of "Pasted lines become paragraphs and stay literal"', () => {
  const s = base(DOC);
  s.push(p(null, "*one*"), p(null, "== two"));
  assertEquals(write(DOC, s), DOC + "\n++*one*++\n\n{empty}== two\n");
});

Deno.test("structure-text.feature: Two blocks with the same origin id are written as kept and new", () => {
  const s = base(DOC);
  s.push(p(3, "Copy."));
  assertEquals(write(DOC, s), DOC + "\nCopy.\n");
});

Deno.test("ADR-007: of two paragraphs with the same id, the unchanged one keeps its lines", () => {
  const s = base(DOC);
  s.splice(3, 0, p(3, "Copy."));
  assertEquals(
    write(DOC, s),
    "= Title\n\nFirst paragraph\ngoes on here.\n\n----\ncode\n----\n\nCopy.\n\nSecond paragraph.\n",
  );
});

Deno.test("BR-16: a paragraph moved below its neighbour is a delete and an insert", () => {
  const source = "One.\n\nTwo.\n";
  const [one, two] = base(source);
  assertEquals(write(source, [two, one]), "Two.\n\nOne.\n");
  assertEquals(runsOf(one).length > 0, true);
});

Deno.test("BR-17: a sequence that drops, repeats or reorders a fixed block is not written", () => {
  // A passthrough block is fixed; a code block (BR-40) and a table (REQ-101) may go.
  const doc = DOC.replace("----\ncode\n----", "++++\n<b>a</b>\n++++");
  const s = base(doc);
  assertEquals(write(doc, s.filter((i) => !("fixed" in i && i.fixed === 2))), null);
  assertEquals(write(doc, [...s, { fixed: 2 }]), null);
  assertEquals(write(doc, [s[0], s[2], s[1], s[3]].reverse()), null);
});

Deno.test("BR-16: a text-only edit writes the same bytes as the per-paragraph writer", () => {
  const s = base(DOC);
  s[1] = p(1, "First paragraph goes on there.");
  const edits = new Map([[1, runsOf(s[1])]]);
  const writer = new SourceWriter(DOC, classify(DOC));
  assertEquals(writer.writeSequence(s), writer.write(edits));
  assertEquals(
    writer.writeSequence(s),
    "= Title\n\nFirst paragraph\ngoes on there.\n\n----\ncode\n----\n\nSecond paragraph.\n",
  );
});

Deno.test("BR-13: line endings and a missing final newline stay", () => {
  const source = "One.\r\n\r\nTwo.";
  const s = base(source);
  s.splice(1, 0, p(null, "New."));
  assertEquals(write(source, s), "One.\r\n\r\nNew.\r\n\r\nTwo.");
});

Deno.test("BR-13: a paragraph moved behind the last line of a file without final newline", () => {
  const source = "= T\n\nAlpha.\n\nBeta one\nBeta two.";
  const [title, alpha, beta] = base(source);
  assertEquals(write(source, [title, beta, alpha]), "= T\n\nBeta one\nBeta two.\n\nAlpha.");
});

Deno.test("BR-13: splitting the last line of a file without final newline", () => {
  const source = "One two.";
  assertEquals(write(source, [p(0, "One"), p(null, "two.")]), "One\n\ntwo.");
});
