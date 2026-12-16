// SUC-07 self-check, REQ-075, REQ-082: while editing, the editor reads back only the changed region
// with its neighbours; before a save it reads back the whole document.
import { assert, assertEquals } from "@std/assert";
import { classifier } from "../src/model/classifier.ts";
import type { Block, ReadContext, Reader } from "../src/model/document.ts";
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
