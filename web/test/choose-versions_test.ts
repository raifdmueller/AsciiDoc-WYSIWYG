// UC-11, SM-03 Choosing, REQ-117 to REQ-119, BR-41: the Session lets the writer choose per conflict
// (fake store, real classifier and merge).
import { assert, assertEquals } from "@std/assert";
import { type Outcome, Session } from "../src/session.ts";
import { sha256Revision } from "../src/model/merge.ts";
import { FakeStore } from "./fake-store.ts";
import { MemoryUnsavedChanges } from "./memory-unsaved-changes.ts";
import { para, textEdits } from "./runs.ts";

const SOURCE = "Alpha.\n\nBeta.\n\nGamma.\n";
const LATEST = "Alpha dev.\n\nBeta.\n\nGamma dev.\n";
const M07: Outcome = {
  ok: false,
  notice: { message: "M-07", actions: ["keep-copy", "load-latest", "hand-over"] },
};

/** The writer changed Alpha and Beta; a developer changed Alpha and Gamma (choose-version.feature). */
async function choosing(source = SOURCE, latest = LATEST, edits: [number, string][] = [
  [0, "Alpha mine."],
  [1, "Beta mine."],
]) {
  const store = new FakeStore();
  store.files.set("index.adoc", source);
  const drafts = new MemoryUnsavedChanges();
  const session = new Session(store, undefined, drafts, () => {});
  await session.start("tok", "index.adoc");
  const revision = await sha256Revision(latest);
  store.saveOutcome = { ok: false, reason: "conflict", latest: { content: latest, revision } };
  session.edit(textEdits(edits));
  const outcome = await session.save();
  return { store, session, drafts, outcome, revision };
}

Deno.test("REQ-117: a conflict shows both versions of the block and keeps the text read-only", async () => {
  const { session, outcome } = await choosing();
  assertEquals(outcome, {
    ok: false,
    notice: { message: "M-24", actions: ["keep-copy", "hand-over"] },
    conflicts: [{ ours: [para(0, "Alpha mine.")], theirs: [para(0, "Alpha dev.")] }],
  });
  assert(session.isReadOnly);
  assert(!session.canOpen);
  assertEquals(await session.save(), null);
  // BR-41: until the writer confirms, a copy holds the writer's own text.
  assertEquals(session.copy()!.content, "Alpha mine.\n\nBeta mine.\n\nGamma.\n");
});

Deno.test("REQ-118: the chosen versions are merged, unsaved on the latest version", async () => {
  const { store, session, drafts, revision } = await choosing();
  const merged = "Alpha dev.\n\nBeta mine.\n\nGamma dev.\n";
  assertEquals(await session.chooseVersions(["theirs"]), {
    ok: true,
    blocks: [para(0, "Alpha dev."), para(1, "Beta mine."), para(2, "Gamma dev.")],
    notice: { message: "M-14", actions: [] },
  });
  assert(session.isDirty);
  assert(!session.isReadOnly);
  assert(session.canOpen);
  const doc = session.openDocument!;
  assertEquals([doc.source, doc.written, doc.revision], [LATEST, merged, revision]);
  assertEquals(drafts.load("docs", "index.adoc"), {
    baseRevision: revision,
    content: merged,
    baseText: LATEST,
  });
  // The choice is made once.
  assertEquals(await session.chooseVersions(["ours"]), null);
  store.saveOutcome = { ok: true, revision: "sha256:" + "2".repeat(64) };
  assert((await session.save())!.ok);
  assertEquals(store.saves.at(-1), { path: "index.adoc", baseRevision: revision, content: merged });
});

Deno.test("REQ-117: keeping mine merges the writer's block with the other changes", async () => {
  const { session } = await choosing();
  const outcome = await session.chooseVersions(["ours"]);
  assert(outcome !== null && outcome.ok);
  assertEquals(session.openDocument!.written, "Alpha mine.\n\nBeta mine.\n\nGamma dev.\n");
});

Deno.test("REQ-119: cancelling the choice returns to M-07", async () => {
  const { session } = await choosing();
  assertEquals(session.cancelChoice(), M07);
  assert(session.isReadOnly);
  assert(!session.canOpen);
  assertEquals(await session.chooseVersions(["ours"]), null);
  assertEquals(session.cancelChoice(), null);
  assertEquals(session.copy()!.content, "Alpha mine.\n\nBeta mine.\n\nGamma.\n");
});

Deno.test("REQ-119: a choice that does not resolve the merge ends in M-07", async () => {
  const { session } = await choosing();
  assertEquals(await session.chooseVersions([]), M07);
  assert(session.isReadOnly);
  assertEquals(session.openDocument!.written, "Alpha mine.\n\nBeta mine.\n\nGamma.\n");
});

Deno.test("REQ-119: more than 50 conflicts end in M-07 at once", async () => {
  const paragraphs = (n: number, text: (i: number) => string) =>
    Array.from({ length: n }, (_, i) => text(i + 1)).join("\n\n") + "\n";
  const source = paragraphs(101, (i) => `P${i}.`);
  const latest = paragraphs(101, (i) => i % 2 === 1 ? `P${i} dev.` : `P${i}.`);
  const edits = Array.from(
    { length: 51 },
    (_, k): [number, string] => [2 * k, `P${2 * k + 1} mine.`],
  );
  const { session, outcome } = await choosing(source, latest, edits);
  assertEquals(outcome, M07);
  assertEquals(await session.chooseVersions([]), null);
});

Deno.test("REQ-117, SUC-08: a conflict in a box shows the whole box on both sides", async () => {
  const source = "Intro.\n\n****\nOne.\n\nTwo.\n****\n";
  const latest = "Intro.\n\n****\nOne.\n\nTwo dev.\n****\n";
  const { outcome } = await choosing(source, latest, [[3, "Two mine."]]);
  assert(outcome !== null && !outcome.ok && outcome.conflicts !== undefined);
  const [conflict] = outcome.conflicts;
  assertEquals(conflict.ours.map((b) => b.type), ["fence", "paragraph", "paragraph", "fence"]);
  assertEquals(conflict.theirs[2], para(3, "Two dev."));
});
