// SUC-07 self-check, REQ-075, REQ-082: while editing, the editor reads back only the changed region
// with its neighbours; before a save it reads back the whole document.
import { assert, assertEquals } from "@std/assert";
import { classifier } from "../src/model/classifier.ts";
import type { Block, FenceItem, ReadContext, Reader } from "../src/model/document.ts";
import { type Run, toUnits } from "../src/model/inline.ts";
import { changedRegions, readsBackWhole } from "../src/model/self-check.ts";
import { hasUnits } from "../src/model/serializer.ts";
import { Session } from "../src/session.ts";
import type { ViewBlock } from "../src/view-model.ts";
import { FakeStore } from "./fake-store.ts";
import { textRuns } from "./runs.ts";

/** The classifier, recording the length of every source it reads. */
class RecordingReader implements Reader {
  reads: { length: number; region: boolean }[] = [];
  read(source: string, context?: ReadContext): Block[] {
    this.reads.push({ length: source.length, region: context !== undefined });
    return classifier.read(source, context);
  }
  contextAt(source: string, blocks: readonly Block[], index: number): ReadContext {
    return classifier.contextAt(source, blocks, index);
  }
}

const PARAGRAPHS = Array.from({ length: 40 }, (_, i) => `Paragraph number ${i} here.`);
const DOC = "= Title\n\n" + PARAGRAPHS.join("\n\n") + "\n";

async function opened(reader: Reader, source = DOC) {
  const store = new FakeStore();
  store.files.set("index.adoc", source);
  const session = new Session(store, reader);
  const state = await session.start("tok", "index.adoc");
  assert(state.kind === "document");
  const paragraphs = state.blocks.filter((b) => b.type === "paragraph") as Extract<
    ViewBlock,
    { type: "paragraph" }
  >[];
  return { store, session, paragraphs };
}

Deno.test("REQ-082: a keystroke reads back only the changed region, not the document", async () => {
  const reader = new RecordingReader();
  const { session, paragraphs } = await opened(reader);
  reader.reads = [];
  const p = paragraphs[20];
  const result = session.edit(new Map([[p.id, textRuns("Paragraph number 20 there.")]]));
  assertEquals(result.accepted, true);
  assert(reader.reads.length > 0);
  assert(reader.reads.every((r) => r.region && r.length < 200), JSON.stringify(reader.reads));
  assertEquals(session.openDocument!.written, DOC.replace("20 here.", "20 there."));
});

Deno.test("SUC-07: if the region does not read as in the document, the whole document is checked", async () => {
  // A reader that misreads regions: the self-check cannot trust it and reads the whole document.
  class RegionBlind extends RecordingReader {
    override read(source: string, context?: ReadContext): Block[] {
      const blocks = super.read(source, context);
      return context === undefined ? blocks : blocks.slice(1);
    }
  }
  const reader = new RegionBlind();
  const { session, paragraphs } = await opened(reader);
  reader.reads = [];
  const result = session.edit(new Map([[paragraphs[5].id, textRuns("Changed text.")]]));
  assertEquals(result.accepted, true);
  assert(reader.reads.some((r) => !r.region), JSON.stringify(reader.reads));
});

Deno.test("SUC-07: before a save the whole document is read back; a failure sends nothing", async () => {
  // A reader that reads every editable paragraph of the whole document as read-only.
  class SaveBlind extends RecordingReader {
    override read(source: string, context?: ReadContext): Block[] {
      const blocks = super.read(source, context);
      if (context !== undefined || !source.includes("Changed")) return blocks;
      return blocks.map((b) => b.kind === "paragraph" ? { ...b, content: null } : b);
    }
  }
  const { store, session, paragraphs } = await opened(new SaveBlind());
  assertEquals(
    session.edit(new Map([[paragraphs[3].id, textRuns("Changed text.")]])).accepted,
    true,
  );
  const outcome = await session.save();
  assertEquals(outcome, { ok: false, notice: { message: "M-22", actions: ["keep-copy"] } });
  assertEquals(store.saves, []);
  assertEquals(session.isDirty, true);
});

Deno.test("SUC-07: a save reads back the whole document once", async () => {
  const reader = new RecordingReader();
  const { store, session, paragraphs } = await opened(reader);
  session.edit(new Map([[paragraphs[3].id, textRuns("Changed text.")]]));
  reader.reads = [];
  assertEquals((await session.save())?.ok, true);
  assertEquals(store.saves.length, 1);
  assert(reader.reads.some((r) => !r.region && r.length === store.saves[0].content.length));
});

Deno.test("REQ-082: a paragraph edited twice is written with its latest text", async () => {
  const { session, paragraphs } = await opened(classifier);
  const p = paragraphs[7];
  assertEquals(session.edit(new Map([[p.id, textRuns("First change.")]])).accepted, true);
  assertEquals(session.edit(new Map([[p.id, textRuns("Second change.")]])).accepted, true);
  const written = session.openDocument!.written;
  assert(written.includes("Second change.") && !written.includes("First change."));
});

Deno.test("SUC-07: a paragraph typed after an empty term and two comments is checked with the term", async () => {
  // C-08: the new paragraph would describe the term. Only a region read that starts at the term,
  // across both comments, sees that; the region check must refuse as the whole check does.
  const source = "= T\n\nTerm::\n\n// one\n\n// two\n\nRead-only text.\n\nLast.\n";
  const { session } = await opened(classifier, source);
  const doc = session.openDocument!;
  const at = doc.blocks.findIndex((b) => source.slice(b.range.start).startsWith("Read-only"));
  const sequence = [...doc.sequence];
  sequence.splice(at, 0, { paragraph: null, runs: textRuns("New.") });
  assertEquals(
    readsBackWhole(classifier, source, doc.blocks, doc.writer, doc.writer.plan(sequence)!),
    false,
  );
  assertEquals(session.edit(sequence).accepted, false);
});

Deno.test("BR-18: an empty paragraph passes the self-check and is not written", async () => {
  const { session } = await opened(classifier);
  const sequence = [...session.openDocument!.sequence];
  sequence.splice(3, 0, { paragraph: null, runs: [] });
  assertEquals(session.edit(sequence).accepted, true);
  assertEquals(session.openDocument!.written, DOC);
});

Deno.test("REQ-082: a region that gains a paragraph counts as changed", () => {
  const a = { paragraph: 1, runs: textRuns("A.") };
  const b = { paragraph: null, runs: textRuns("B.") };
  const previous = {
    anchors: [0, 2],
    regions: [[], [a], []],
    headings: new Map(),
    items: new Map(),
    admonitions: new Map(),
    fences: new Map(),
    codes: new Map(),
    images: new Map(),
    tables: new Map(),
    delimiters: new Map(),
    dropped: new Set<FenceItem>(),
    markers: new Map(),
    keep: new Set<number>(),
  };
  assertEquals(
    changedRegions(previous, {
      anchors: [0, 2],
      regions: [[], [a, b], []],
      headings: new Map(),
      items: new Map(),
      admonitions: new Map(),
      fences: new Map(),
      codes: new Map(),
      images: new Map(),
      tables: new Map(),
      delimiters: new Map(),
      dropped: new Set<FenceItem>(),
      markers: new Map(),
      keep: new Set<number>(),
    }),
    [1],
  );
  assertEquals(
    changedRegions(previous, {
      anchors: [0, 2],
      regions: [[], [b, a], []],
      headings: new Map(),
      items: new Map(),
      admonitions: new Map(),
      fences: new Map(),
      codes: new Map(),
      images: new Map(),
      tables: new Map(),
      delimiters: new Map(),
      dropped: new Set<FenceItem>(),
      markers: new Map(),
      keep: new Set<number>(),
    }),
    [1],
  );
  assertEquals(changedRegions(previous, previous), []);
});

Deno.test("REQ-082: overlapping windows are read once", async () => {
  const reader = new RecordingReader();
  const { session, paragraphs } = await opened(reader);
  reader.reads = [];
  session.edit(
    new Map([
      [paragraphs[10].id, textRuns("Changed ten.")],
      [paragraphs[12].id, textRuns("Changed twelve.")],
    ]),
  );
  // One window: its base text and its written text.
  assertEquals(reader.reads.length, 2, JSON.stringify(reader.reads));
});

Deno.test("SUC-07: a paragraph before a comment and the header is checked with the header", async () => {
  // The paragraph would turn the header into text. Only a region read that reaches over the comment
  // to the header sees that; the region check must refuse as the whole check does.
  const source = "// tag::title[]\n= Title\n\nText.\n";
  const { session } = await opened(classifier, source);
  const doc = session.openDocument!;
  const sequence = [{ paragraph: null, runs: textRuns("New.") }, ...doc.sequence];
  const plan = doc.writer.plan(sequence)!;
  assertEquals(readsBackWhole(classifier, source, doc.blocks, doc.writer, plan), false);
  assertEquals(session.edit(sequence).accepted, false);
});

Deno.test("REQ-082: regions are matched by both of their anchors", () => {
  const a = { paragraph: 1, runs: textRuns("A.") };
  const b = { paragraph: 3, runs: textRuns("B.") };
  const previous = {
    anchors: [0, 2, 4],
    regions: [[], [a], [b], []],
    headings: new Map(),
    items: new Map(),
    admonitions: new Map(),
    fences: new Map(),
    codes: new Map(),
    images: new Map(),
    tables: new Map(),
    delimiters: new Map(),
    dropped: new Set<FenceItem>(),
    markers: new Map(),
    keep: new Set<number>(),
  };
  // Anchor 2 is gone: the region between 0 and 4 is new; the ones before 0 and after 4 are not.
  const next = {
    anchors: [0, 4],
    regions: [[], [a, b], []],
    headings: new Map(),
    items: new Map(),
    admonitions: new Map(),
    fences: new Map(),
    codes: new Map(),
    images: new Map(),
    tables: new Map(),
    delimiters: new Map(),
    dropped: new Set<FenceItem>(),
    markers: new Map(),
    keep: new Set<number>(),
  };
  assertEquals(changedRegions(previous, next), [1]);
  // A new anchor 3 splits the region between 2 and 4: the region from 2 to 3 is new as well.
  const split = {
    anchors: [0, 2, 3, 4],
    regions: [[], [a], [], [], []],
    headings: new Map(),
    items: new Map(),
    admonitions: new Map(),
    fences: new Map(),
    codes: new Map(),
    images: new Map(),
    tables: new Map(),
    delimiters: new Map(),
    dropped: new Set<FenceItem>(),
    markers: new Map(),
    keep: new Set<number>(),
  };
  assertEquals(changedRegions(previous, split), [2, 3]);
});

Deno.test("hasUnits agrees with toUnits", () => {
  for (const runs of [[], textRuns(" \t "), textRuns(" a "), [{ atom: "x", marks: {} }]]) {
    assertEquals(hasUnits(runs as Run[]), toUnits(runs as Run[]).length > 0);
  }
});

Deno.test("REQ-082: a heading anchor that gains an anchor line counts as changed", () => {
  const h = { heading: 2, level: 1, runs: textRuns("Output") };
  const plan = (keep: number[]) => ({
    anchors: [0, 2],
    regions: [[], [], []],
    headings: new Map([[2, h]]),
    items: new Map(),
    admonitions: new Map(),
    fences: new Map(),
    codes: new Map(),
    images: new Map(),
    tables: new Map(),
    delimiters: new Map(),
    dropped: new Set<FenceItem>(),
    markers: new Map(),
    keep: new Set(keep),
  });
  assertEquals(changedRegions(plan([]), plan([2])), [1]);
  assertEquals(changedRegions(plan([2]), plan([2])), []);
});

Deno.test("REQ-132: a paragraph that would split a read-only list fails the whole-document check", async () => {
  const { classify } = await import("../src/model/classifier.ts");
  const { SourceWriter } = await import("../src/model/serializer.ts");
  const check = (source: string, at: number) => {
    const blocks = classify(source);
    const writer = new SourceWriter(source, blocks);
    const sequence = writer.sequenceFor(new Map());
    sequence.splice(at, 0, { paragraph: null, runs: textRuns("New.") });
    const plan = writer.plan(sequence);
    assert(plan !== null);
    return readsBackWhole(classifier, source, blocks, writer, plan);
  };
  // Between an item's attached block and the next item: Asciidoctor would start a new list.
  assert(!check(". Step one\n+\n--\ninside\n--\n\n. Step two\n", 2));
  // Also where the next item stays read-only, so that no block changes its kind.
  assert(!check(". Step one\n+\n--\ninside\n--\n\n. Step two\n+\n--\nmore\n--\n", 2));
  // After the list, before other text, and after a //- separator: the lists stay as they were.
  assert(check(". Step one\n+\n--\ninside\n--\n\n. Step two\n\n----\ncode\n----\n", 3));
  assert(check("* [x] one\n\n//-\n\n* [x] two\n", 2));
  // An editable item before the read-only one, and a comment that touches the block before it.
  assert(!check(". Step one\n\n. Step two\n+\n--\nmore\n--\n", 1));
  assert(!check(". Step one\n+\n--\ninside\n--\n// note\n\n. Step two\n+\n--\nmore\n--\n", 2));
  // A comment after a blank line ends the list, as a //- separator does.
  assert(check(". Step one\n+\n--\ninside\n--\n\n// note\n\n. Step two\n+\n--\nmore\n--\n", 2));
});
