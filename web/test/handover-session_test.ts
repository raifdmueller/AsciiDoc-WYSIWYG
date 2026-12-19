// UC-15, BR-76 to BR-78, BR-91, BR-125, BR-126: the Session hands a version over to a developer
// (fake store, real classifier and merge).
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { Session } from "../src/session.ts";
import { sha256Revision } from "../src/model/merge.ts";
import { M46 } from "../src/developer-note.ts";
import { FakeStore } from "./fake-store.ts";
import { MemoryDrafts } from "./memory-drafts.ts";
import { MemoryDraftFiles } from "./memory-draft-files.ts";
import type { SequenceItem } from "../src/model/document.ts";
import { textEdits } from "./runs.ts";

const SOURCE = "Alpha.\n";
const LATEST = "Alpha dev.\n";
const MINE = "Alpha mine.\n";
const GIT = (publish: "possible" | "no-branch" | "no-upstream") => ({
  ok: true,
  projectName: "docs",
  mode: "git",
  git: { branch: "main", upstream: "origin/main", publish, workingCopy: "ready" },
} as const);

/** The writer changed Alpha; a developer changed it too: the save ends in M-24 (hand-over.feature). */
async function conflicted(connection?: ReturnType<typeof GIT>) {
  const store = new FakeStore();
  if (connection !== undefined) store.connection = connection;
  store.files.set("index.adoc", SOURCE);
  const drafts = new MemoryDrafts();
  const session = new Session(store, undefined, drafts, () => {});
  await session.start("tok", "index.adoc");
  const base = session.openDocument!.revision;
  const revision = await sha256Revision(LATEST);
  store.saveOutcome = { ok: false, reason: "conflict", latest: { content: LATEST, revision } };
  session.edit(textEdits([[0, "Alpha mine."]]));
  const outcome = await session.save();
  return { store, session, drafts, outcome, base };
}

Deno.test("BR-76: M-24 and M-07 offer the hand-over in Wiki mode", async () => {
  const { session, outcome } = await conflicted();
  assertEquals(outcome?.ok === false && outcome.notice, {
    message: "M-24",
    actions: ["keep-copy", "hand-over"],
  });
  assertEquals(session.cancelChoice()?.notice, {
    message: "M-07",
    actions: ["keep-copy", "load-latest", "hand-over"],
  });
});

Deno.test("BR-76: without a branch or an upstream M-24 and M-07 offer no hand-over", async () => {
  for (const publish of ["no-branch", "no-upstream"] as const) {
    const { session, outcome } = await conflicted(GIT(publish));
    assertEquals(outcome?.ok === false && outcome.notice.actions, ["keep-copy"], publish);
    const cancelled = session.cancelChoice();
    assertEquals(
      cancelled?.ok === false && cancelled.notice.actions,
      ["keep-copy", "load-latest"],
      publish,
    );
    assertEquals((await session.handOver()).ok, false);
  }
});

Deno.test("UC-15, BR-51, BR-77: from M-24 the writer's text goes over on the revision it started from", async () => {
  const { store, session, base } = await conflicted();
  const view = await session.handOver();
  assert(view.ok);
  assertEquals(store.handovers, [{
    path: "index.adoc",
    baseRevision: base,
    content: MINE,
    files: [],
  }]);
  // BR-44: Wiki mode names no branch outside the note.
  assertEquals(view.notice, { message: "M-45", actions: [] });
  assertEquals(
    view.note,
    "Hello, I could not decide between my version and a newer one of index.adoc.\n" +
      "My version is on branch asciidoc-editor/handover/2026-12-19-index of git.example/team/docs.git, commit abcdef1.\n" +
      "Please merge this branch or tell me which version to keep.\n",
  );
  // Nothing is typed until the note closes and the latest version shows.
  assert(session.isReadOnly);
  assert(!session.canOpen);
});

Deno.test("BR-78, BR-125: closing the note loads the latest version without unsaved changes", async () => {
  const { store, session, drafts } = await conflicted();
  assert((await session.handOver()).ok);
  store.files.set("index.adoc", LATEST);
  const latest = await session.afterHandOver();
  assert(latest?.ok);
  assertEquals(session.openDocument!.written, LATEST);
  assert(!session.isDirty);
  assert(!session.isReadOnly);
  assertEquals(drafts.load("docs", "index.adoc"), null);
});

Deno.test("UC-15: from M-07 the writer's text goes over", async () => {
  const { store, session } = await conflicted();
  session.cancelChoice();
  assert((await session.handOver()).ok);
  assertEquals(store.handovers.map((h) => h.content), [MINE]);
});

Deno.test("UC-15 2b: the note says M-46 when the starting version was not found", async () => {
  const { store, session } = await conflicted();
  store.handoverResults = [{
    kind: "handed-over",
    branch: "asciidoc-editor/handover/2026-12-19-index",
    commit: "0123456789",
    parentFound: false,
    remote: "a local folder",
  }];
  const view = await session.handOver();
  assert(view.ok);
  assertStringIncludes(view.note, M46);
});

Deno.test("BR-91, BR-126: a failed hand-over keeps the text and shows M-08 or M-09 with a copy", async () => {
  for (const [kind, message] of [["unreachable", "M-08"], ["failed", "M-09"]] as const) {
    const { store, session } = await conflicted();
    store.handoverResults = [{ kind }];
    const view = await session.handOver();
    assertEquals(view, {
      ok: false,
      notice: { message, actions: ["keep-copy", "load-latest", "hand-over"] },
    });
    // The choice ended as Cancel ends it; the writer's text stays for a copy.
    assertEquals(session.copy()!.content, MINE);
    assertEquals(await session.chooseVersions(["ours"]), null);
    assert(!session.canOpen);
  }
});

Deno.test("UC-15: in Git mode M-45 names the branch", async () => {
  const { session } = await conflicted(GIT("possible"));
  const view = await session.handOver();
  assert(view.ok);
  assertEquals(view.notice, {
    message: "M-45-git",
    actions: [],
    values: { branch: "asciidoc-editor/handover/2026-12-19-index" },
  });
});

Deno.test("UC-15: the text is read-only while the hand-over runs", async () => {
  const { store, session } = await conflicted();
  session.cancelChoice();
  let release = () => {};
  store.beforeHandover = () => new Promise((resolve) => release = resolve);
  const running = session.handOver();
  assert(session.isReadOnly);
  assertEquals((await session.handOver()).ok, false, "one hand-over at a time");
  release();
  assert((await running).ok);
});

Deno.test("BR-126: a hand-over asked for while another runs keeps the copy and the choices", async () => {
  const { store, session } = await conflicted();
  session.cancelChoice();
  let release = () => {};
  store.beforeHandover = () => new Promise((resolve) => release = resolve);
  const running = session.handOver();
  assertEquals(await session.handOver(), {
    ok: false,
    notice: { message: "M-09", actions: ["keep-copy", "load-latest", "hand-over"] },
  });
  release();
  assert((await running).ok);
});

Deno.test("UC-15, SUC-11: new pictures no save stored go with the hand-over", async () => {
  const store = new FakeStore();
  store.files.set("index.adoc", SOURCE);
  const session = new Session(
    store,
    undefined,
    new MemoryDrafts(),
    () => {},
    new MemoryDraftFiles(),
  );
  await session.start("tok", "index.adoc");
  const upload = await session.upload({ name: "new.png", bytes: PNG }, new Set());
  assert(upload.ok);
  const doc = session.openDocument!;
  const image: SequenceItem = { image: 900, target: upload.target, description: null, title: null };
  assert(session.edit([...doc.shown, image]).accepted);
  store.saveOutcome = {
    ok: false,
    reason: "conflict",
    latest: { content: LATEST, revision: await sha256Revision(LATEST) },
  };
  await session.save();
  assert((await session.handOver()).ok);
  assertEquals(store.handovers[0].files, [{ path: upload.path, bytes: PNG }]);
  assertStringIncludes(store.handovers[0].content, `image::${upload.target}[]`);
  // BR-125: the branch holds the picture now; the next document starts without it.
  assert((await session.afterHandOver())?.ok);
  assertEquals(session.files, []);
});

Deno.test("BR-126: when the latest version cannot load after the note, the new pictures stay for the copy", async () => {
  const store = new FakeStore();
  store.files.set("index.adoc", SOURCE);
  const session = new Session(
    store,
    undefined,
    new MemoryDrafts(),
    () => {},
    new MemoryDraftFiles(),
  );
  await session.start("tok", "index.adoc");
  const upload = await session.upload({ name: "new.png", bytes: PNG }, new Set());
  assert(upload.ok);
  const doc = session.openDocument!;
  const image: SequenceItem = { image: 900, target: upload.target, description: null, title: null };
  assert(session.edit([...doc.shown, image]).accepted);
  store.saveOutcome = {
    ok: false,
    reason: "conflict",
    latest: { content: LATEST, revision: await sha256Revision(LATEST) },
  };
  await session.save();
  assert((await session.handOver()).ok);
  store.failures.set("index.adoc", "unreachable");
  const latest = await session.afterHandOver();
  assertEquals(latest?.ok, false);
  assertEquals(session.files.map((f) => f.path), [upload.path]);
});

/** A 10 by 10 PNG header, enough for the upload checks. */
const PNG = new Uint8Array([
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a,
  0,
  0,
  0,
  13,
  ...[..."IHDR"].map((c) => c.charCodeAt(0)),
  0,
  0,
  0,
  10,
  0,
  0,
  0,
  10,
  8,
  6,
  0,
  0,
  0,
]);

Deno.test("BR-78: after a hand-over from M-07 at a publish the text stays read-only until the note closes", async () => {
  const store = new FakeStore();
  store.connection = GIT("possible");
  store.files.set("index.adoc", MINE);
  store.draftMarks.set("index.adoc", "saved");
  const session = new Session(store, undefined, new MemoryDrafts(), () => {});
  await session.start("tok", "index.adoc");
  // SUC-16 step 5: the latest version is too large to merge; the draft stays editable with M-07.
  const merged = await session.mergeForPublish({
    path: "index.adoc",
    base: { content: SOURCE, revision: await sha256Revision(SOURCE) },
  });
  assertEquals(merged.ok === false && merged.notice, {
    message: "M-07",
    actions: ["keep-copy", "hand-over"],
  });
  assert(!session.isReadOnly);
  assert((await session.handOver()).ok);
  assertEquals(store.handovers.map((h) => h.content), [MINE]);
  assert(session.isReadOnly);
  assert(!session.canOpen);
});
