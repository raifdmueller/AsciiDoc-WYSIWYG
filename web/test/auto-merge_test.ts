// SUC-08, SM-02 Merging, REQ-072 to REQ-074, REQ-078, REQ-086: the Session merges on a conflict
// that carries the latest version (fake store, real classifier and merge).
import { assert, assertEquals } from "@std/assert";
import { Session } from "../src/session.ts";
import { sha256Revision } from "../src/model/merge.ts";
import { classifier } from "../src/model/classifier.ts";
import { FakeStore } from "./fake-store.ts";
import { MemoryUnsavedChanges } from "./memory-unsaved-changes.ts";
import { para, textEdits } from "./runs.ts";

const SOURCE = "Alpha.\n\nBeta.\n\nGamma.\n";
const LOADED = "sha256:" + "0".repeat(64);

async function opened(latest: string | null, revision?: string) {
  const store = new FakeStore();
  store.files.set("index.adoc", SOURCE);
  const drafts = new MemoryUnsavedChanges();
  const session = new Session(store, undefined, drafts, () => {});
  await session.start("tok", "index.adoc");
  store.saveOutcome = latest === null ? { ok: false, reason: "conflict" } : {
    ok: false,
    reason: "conflict",
    latest: { content: latest, revision: revision ?? await sha256Revision(latest) },
  };
  return { store, session, drafts };
}

Deno.test("auto-merge.feature: Changes in different blocks are merged and shown before saving", async () => {
  const latest = "Alpha.\n\nBeta.\n\nGamma changed.\n";
  const { store, session, drafts } = await opened(latest);
  session.edit(textEdits([[0, "Alpha changed."]]));
  const merged = "Alpha changed.\n\nBeta.\n\nGamma changed.\n";
  assertEquals(await session.save(), {
    ok: true,
    blocks: [para(0, "Alpha changed."), para(1, "Beta."), para(2, "Gamma changed.")],
    notice: { message: "M-14", actions: [] },
  });
  // REQ-072: unsaved, editable, with the latest version as the new base.
  assert(session.isDirty);
  assert(!session.isReadOnly);
  const doc = session.openDocument!;
  assertEquals([doc.source, doc.written, doc.revision], [
    latest,
    merged,
    await sha256Revision(latest),
  ]);
  // BR-53: the draft keeps the latest version as its base text.
  assertEquals(drafts.load("docs", "index.adoc"), {
    baseRevision: doc.revision,
    content: merged,
    baseText: latest,
  });
  // The writer saves the merged text as any other change.
  store.saveOutcome = { ok: true, revision: "sha256:" + "2".repeat(64) };
  assert((await session.save())!.ok);
  assertEquals(store.saves.at(-1), {
    path: "index.adoc",
    baseRevision: await sha256Revision(latest),
    content: merged,
  });
  assert(!session.isDirty);
});

Deno.test("auto-merge.feature: Identical changes are taken once", async () => {
  const latest = "Alpha.\n\nBeta!\n\nGamma.\n";
  const { session, drafts } = await opened(latest);
  session.edit(textEdits([[1, "Beta!"]]));
  const outcome = await session.save();
  assertEquals(outcome!.ok && outcome!.notice, { message: "M-14", actions: [] });
  assert(!session.isDirty);
  assertEquals(drafts.load("docs", "index.adoc"), null);
});

Deno.test("auto-merge.feature: A merge starts an empty undo history (BR-28)", async () => {
  const { session } = await opened("Alpha.\n\nBeta.\n\nGamma changed.\n");
  session.edit(textEdits([[0, "Alpha changed."]]));
  const outcome = await session.save();
  // Without `kept`, the editor builds a new editor state, which has no undo history.
  assert(outcome!.ok && outcome!.kept === undefined);
});

Deno.test("auto-merge.feature: The text is read-only while the editor merges (REQ-074)", async () => {
  const { store, session } = await opened("Alpha.\n\nBeta.\n\nGamma changed.\n");
  let release!: () => void;
  store.saveGate = new Promise((r) => (release = r));
  session.edit(textEdits([[0, "Alpha changed."]]));
  const saving = session.save();
  release();
  for (let i = 0; i < 5; i++) await Promise.resolve();
  assert(session.isReadOnly);
  session.edit(textEdits([[0, "Typed while merging."]]));
  await saving;
  assertEquals(session.openDocument!.written, "Alpha changed.\n\nBeta.\n\nGamma changed.\n");
});

Deno.test("REQ-117, SM-03: changes to the same block lead to a choice, read-only until made", async () => {
  const { session } = await opened("Alpha.\n\nBeta from dev.\n\nGamma.\n");
  session.edit(textEdits([[1, "Beta from writer."]]));
  assertEquals(await session.save(), {
    ok: false,
    notice: { message: "M-24", actions: ["keep-copy", "hand-over"] },
    conflicts: [{ ours: [para(1, "Beta from writer.")], theirs: [para(1, "Beta from dev.")] }],
  });
  assert(session.isReadOnly);
  assert(!session.canOpen);
  assertEquals(session.openDocument!.revision, LOADED);
  assertEquals(session.copy()!.content, "Alpha.\n\nBeta from writer.\n\nGamma.\n");
});

Deno.test("REQ-078, SUC-08: no latest version or a wrong revision is a conflict", async (t) => {
  for (
    const [name, latest, revision] of [
      ["without latest", null, undefined],
      ["wrong revision", "Alpha.\n\nBeta.\n\nGamma changed.\n", "sha256:" + "f".repeat(64)],
    ] as const
  ) {
    await t.step(name, async () => {
      const { session } = await opened(latest, revision);
      session.edit(textEdits([[0, "Alpha changed."]]));
      const outcome = await session.save();
      assertEquals(outcome, {
        ok: false,
        notice: { message: "M-07", actions: ["keep-copy", "load-latest", "hand-over"] },
      });
      assert(session.isReadOnly);
    });
  }
});

Deno.test("auto-merge.feature: Large documents are not merged (REQ-086)", async () => {
  const latest = SOURCE + "\n" + "x".repeat(2 * 1024 * 1024) + "\n";
  const { session } = await opened(latest);
  session.edit(textEdits([[0, "Alpha changed."]]));
  const outcome = await session.save();
  assertEquals(outcome, {
    ok: false,
    notice: { message: "M-07", actions: ["keep-copy", "load-latest", "hand-over"] },
  });
});

Deno.test("SUC-08: the merge takes the loaded version as base, not a restored draft", async () => {
  const store = new FakeStore();
  store.files.set("index.adoc", SOURCE);
  const drafts = new MemoryUnsavedChanges();
  drafts.seed("docs", "index.adoc", {
    baseRevision: LOADED,
    content: "Alpha from draft.\n\nBeta.\n\nGamma.\n",
  });
  const session = new Session(store, undefined, drafts, () => {});
  await session.start("tok", "index.adoc");
  assert((await session.restoreDraft())!.ok);
  const latest = "Alpha.\n\nBeta.\n\nGamma changed.\n";
  store.saveOutcome = {
    ok: false,
    reason: "conflict",
    latest: { content: latest, revision: await sha256Revision(latest) },
  };
  const outcome = await session.save();
  assert(outcome!.ok);
  assertEquals(session.openDocument!.written, "Alpha from draft.\n\nBeta.\n\nGamma changed.\n");
});

Deno.test("SUC-08, Fagan C-10: a merge that throws ends as a conflict, never stuck in Saving", async () => {
  const store = new FakeStore();
  store.files.set("index.adoc", SOURCE);
  const reader = {
    read: (source: string) => {
      if (source.includes("Boom")) throw new RangeError("reader failed");
      return classifier.read(source);
    },
    contextAt: classifier.contextAt,
  };
  const session = new Session(store, reader, new MemoryUnsavedChanges(), () => {});
  await session.start("tok", "index.adoc");
  const latest = "Alpha.\n\nBeta.\n\nBoom.\n";
  store.saveOutcome = {
    ok: false,
    reason: "conflict",
    latest: { content: latest, revision: await sha256Revision(latest) },
  };
  session.edit(textEdits([[0, "Alpha changed."]]));
  assertEquals(await session.save(), {
    ok: false,
    notice: { message: "M-07", actions: ["keep-copy", "load-latest", "hand-over"] },
  });
  assertEquals(session.copy()!.content, "Alpha changed.\n\nBeta.\n\nGamma.\n");
});

Deno.test("REQ-123, BR-30: a merged text that cannot be stored as a draft is reported (M-20)", async () => {
  const { session, drafts } = await opened("Alpha.\n\nBeta.\n\nGamma changed.\n");
  drafts.refusing = true;
  session.edit(textEdits([[0, "Alpha changed."]]));
  const outcome = await session.save();
  // The merged text lives only in the editor: M-20 instead of M-14.
  assert(outcome!.ok);
  assertEquals(outcome!.notice, { message: "M-20", actions: ["keep-copy"] });
  assert(session.isDirty);
});
