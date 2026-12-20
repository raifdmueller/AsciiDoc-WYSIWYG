// UC-01-R3 1b, BR-53, BR-79, BR-127: unsaved changes of another revision are merged on restore
// (Session, in-memory fakes). The browser part is e2e/draft-merge_test.ts.
import { assert, assertEquals } from "@std/assert";
import type { UnsavedChanges } from "../src/unsaved-changes-port.ts";
import { sha256Revision } from "../src/model/merge.ts";
import { Session } from "../src/session.ts";
import { FakeStore } from "./fake-store.ts";
import { MemoryUnsavedChanges } from "./memory-unsaved-changes.ts";
import { PNG } from "./png.ts";
import { para } from "./runs.ts";

const BASE = "Alpha.\n\nBeta.\n\nGamma.\n";
const LOADED = "Alpha dev.\n\nBeta.\n\nGamma.\n";
const OLDER = await sha256Revision(BASE);
const LOADED_REVISION = await sha256Revision(LOADED);

async function offered(draft: UnsavedChanges, files = [] as { path: string; bytes: Uint8Array }[]) {
  const store = new FakeStore();
  store.files.set("index.adoc", LOADED);
  store.revisions.set("index.adoc", LOADED_REVISION);
  const drafts = new MemoryUnsavedChanges();
  drafts.seed("docs", "index.adoc", draft, files);
  const session = new Session(store, undefined, drafts, () => {});
  const view = await session.start("tok", "index.adoc");
  assertEquals(view.kind === "document" && view.notice?.message, "M-13");
  return { store, drafts, session };
}

const mine = (content: string): UnsavedChanges => ({
  baseRevision: OLDER,
  content,
  baseText: BASE,
});

Deno.test("fixes-r3.feature: Unsaved changes of an older version are merged (Session)", async () => {
  const { drafts, session } = await offered(mine("Alpha.\n\nBeta mine.\n\nGamma.\n"));
  const merged = "Alpha dev.\n\nBeta mine.\n\nGamma.\n";
  assertEquals(await session.restoreDraft(), {
    ok: true,
    blocks: [para(0, "Alpha dev."), para(1, "Beta mine."), para(2, "Gamma.")],
    notice: { message: "M-14", actions: [] },
  });
  // BR-53: unsaved on the loaded version, which is the new base of the draft.
  const doc = session.openDocument!;
  assertEquals([doc.revision, doc.source, doc.written], [LOADED_REVISION, LOADED, merged]);
  assert(session.isDirty && !session.isReadOnly);
  assertEquals(drafts.load("docs", "index.adoc"), {
    baseRevision: LOADED_REVISION,
    content: merged,
    baseText: LOADED,
  });
});

Deno.test("BR-53, UC-11: unsaved changes that touch a block changed meanwhile let the writer choose", async () => {
  const { session } = await offered(mine("Alpha mine.\n\nBeta.\n\nGamma.\n"));
  const outcome = await session.restoreDraft();
  assert(outcome !== null && !outcome.ok);
  assertEquals(outcome.notice.message, "M-24");
  assertEquals(outcome.conflicts?.length, 1);
  // The writer sees their own text while choosing, read-only.
  assertEquals(outcome.blocks?.[0], para(0, "Alpha mine."));
  assert(session.isReadOnly);
  assertEquals(session.copy()!.content, "Alpha mine.\n\nBeta.\n\nGamma.\n");
  assertEquals(await session.chooseVersions(["ours"]), {
    ok: true,
    blocks: [para(0, "Alpha mine."), para(1, "Beta."), para(2, "Gamma.")],
    notice: { message: "M-14", actions: [] },
  });
  assertEquals(session.openDocument!.revision, LOADED_REVISION);
  assertEquals(session.openDocument!.source, LOADED);
});

Deno.test("BR-53, UC-15: the writer hands over unsaved changes on the revision they started from", async () => {
  const { store, session } = await offered(mine("Alpha mine.\n\nBeta.\n\nGamma.\n"));
  await session.restoreDraft();
  assert((await session.handOver()).ok);
  assertEquals(store.handovers.map((h) => [h.baseRevision, h.content]), [
    [OLDER, "Alpha mine.\n\nBeta.\n\nGamma.\n"],
  ]);
});

Deno.test("BR-79: merged unsaved changes keep their new pictures", async () => {
  const picture = { path: "images/new.png", bytes: PNG };
  const draft = mine("Alpha.\n\nBeta mine.\n\nGamma.\n\nimage::images/new.png[]\n");
  draft.files = [{ path: picture.path, size: PNG.length }];
  const { drafts, session } = await offered(draft, [picture]);
  assert((await session.restoreDraft())?.ok);
  assertEquals(session.files, [picture]);
  assertEquals(drafts.load("docs", "index.adoc")?.files, [{
    path: picture.path,
    size: PNG.length,
  }]);
});

Deno.test("fixes-r3.feature: Unsaved changes kept before R3 are refused as before (Session)", async () => {
  const draft = { baseRevision: OLDER, content: "Alpha.\n\nBeta mine.\n\nGamma.\n" };
  const { drafts, session } = await offered(draft);
  assertEquals(await session.restoreDraft(), {
    ok: false,
    notice: { message: "M-07", actions: ["keep-copy", "discard"] },
  });
  assertEquals(session.openDocument!.written, LOADED);
  assertEquals(drafts.load("docs", "index.adoc"), draft);
});

Deno.test("BR-53: unsaved changes of the loaded revision are applied, not merged", async () => {
  const draft = { baseRevision: LOADED_REVISION, content: "Alpha dev.\n\nBeta mine.\n\nGamma.\n" };
  const { session } = await offered({ ...draft, baseText: LOADED });
  assertEquals(await session.restoreDraft(), {
    ok: true,
    blocks: [para(0, "Alpha dev."), para(1, "Beta mine."), para(2, "Gamma.")],
  });
});

Deno.test("BR-53, REQ-073: unsaved changes that cannot be merged are offered as outdated (M-07)", async () => {
  const picture = { path: "images/new.png", bytes: PNG };
  const draft = mine("Alpha.\n\nBeta mine.\n\nGamma.\n");
  draft.files = [{ path: picture.path, size: PNG.length }];
  const store = new FakeStore();
  // A loaded version whose revision is not its text's fails the merge, as at a save (SUC-08).
  store.files.set("index.adoc", LOADED);
  const drafts = new MemoryUnsavedChanges();
  drafts.seed("docs", "index.adoc", draft, [picture]);
  const session = new Session(store, undefined, drafts, () => {});
  await session.start("tok", "index.adoc");
  assertEquals(await session.restoreDraft(), {
    ok: false,
    notice: { message: "M-07", actions: ["keep-copy", "discard"] },
  });
  assertEquals(session.openDocument!.written, LOADED);
  assertEquals(session.copy()!.content, draft.content);
  assertEquals(session.files, []);
  assert(session.isReadOnly);
});

Deno.test("BR-53, REQ-074: while unsaved changes are merged, the document stays and nothing is typed", async () => {
  const { store, session } = await offered(mine("Alpha.\n\nBeta mine.\n\nGamma.\n"));
  store.files.set("other.adoc", "Other.\n");
  const restoring = session.restoreDraft();
  assert(session.isReadOnly);
  assertEquals(await session.switchTo("other.adoc"), { kind: "stayed" });
  // A second decision meanwhile changes nothing.
  session.discardDraft();
  assertEquals(await session.restoreDraft(), null);
  assert((await restoring)?.ok);
  assertEquals(session.openDocument!.written, "Alpha dev.\n\nBeta mine.\n\nGamma.\n");
  assertEquals(store.loads, ["index.adoc"]);
});
