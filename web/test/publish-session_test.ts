// UC-14: the Session publishes the chosen drafts (SUC-16), locks Save and Discard meanwhile while the
// text stays editable (BR-75, BR-118), and reloads the open document afterwards (BR-117).
import { assert, assertEquals } from "@std/assert";
import type { ListedDraft } from "../src/document-store.ts";
import { Session } from "../src/session.ts";
import { FakeStore } from "./fake-store.ts";
import { textEdits } from "./runs.ts";

const DRAFTED = "= Guide\n\nFirst paragraph. More.\n";
const PUBLISHED = "= Guide\n\nFirst paragraph. More, as published.\n";
const REV = "sha256:" + "a".repeat(64);
const GIT = {
  ok: true,
  projectName: "docs",
  mode: "git",
  git: { branch: "main", upstream: "origin/main", publish: "possible", workingCopy: "ready" },
} as const;

function entry(path: string, more: Partial<ListedDraft> = {}): ListedDraft {
  return {
    kind: "document",
    path,
    state: "saved",
    revision: REV,
    branch: "main",
    pictures: [],
    unused: false,
    ...more,
  };
}

const GUIDE = entry("guide.adoc");
const INTRO = entry("intro.adoc");

async function opened(mode: "git" | "wiki" = "git") {
  const store = new FakeStore();
  if (mode === "git") store.connection = GIT;
  store.files.set("guide.adoc", DRAFTED);
  store.files.set("intro.adoc", "= Intro\n\nHello.\n");
  store.draftMarks.set("guide.adoc", "saved");
  store.draftMarks.set("intro.adoc", "saved");
  store.draftList = [GUIDE, INTRO];
  const session = new Session(store, undefined, undefined, () => {});
  await session.start("tok", "guide.adoc");
  return { store, session };
}

/** Holds the next publish open until `release` is called. */
function hold(store: FakeStore) {
  let release = () => {};
  const held = new Promise<void>((resolve) => release = resolve);
  store.beforePublish = () => held;
  return () => release();
}

Deno.test("UC-14 3-6, BR-117: the chosen drafts are sent with the message; the document reloads", async () => {
  const { store, session } = await opened();
  assert(session.isSavedDraft);
  store.beforePublish = () => {
    store.files.set("guide.adoc", PUBLISHED);
    return Promise.resolve();
  };
  const view = await session.publish([GUIDE], "Explain the setup");
  assertEquals(store.publishes, [{ paths: ["guide.adoc"], message: "Explain the setup" }]);
  assertEquals(view.notice.message, "M-40");
  assertEquals(view.reloaded?.kind, "document");
  // The reloaded document is no longer a draft (BR-58) and shows the published text.
  assertEquals(session.isSavedDraft, false);
  assertEquals(session.openDocument?.source, PUBLISHED);
});

Deno.test("BR-75, BR-118: while a publish runs, Save and Discard wait and the text stays editable", async () => {
  const { store, session } = await opened();
  const release = hold(store);
  const pending = session.publish([GUIDE, INTRO], "Update 2 documents");
  assert(session.isPublishing);
  assertEquals(session.isReadOnly, false);
  const typed = session.edit(textEdits([[1, "First paragraph. More. Typed."]]));
  assertEquals(typed.accepted, true);
  assert(session.isDirty);
  assertEquals(session.canSave, false);
  assertEquals(await session.save(), null);
  assertEquals((await session.discardEntry(INTRO)).kind, "failed");
  assertEquals(store.discards, []);
  // A second publish does not start while one runs.
  assertEquals((await session.publish([INTRO], "again")).notice.message, "M-09");
  assertEquals(store.publishes.length, 1);
  const loads = store.loads.length;
  release();
  const view = await pending;
  // No load is even asked for while the text has unsaved changes.
  assertEquals(store.loads.length, loads);
  assertEquals(session.isPublishing, false);
  assertEquals(session.canSave, true);
  // BR-117: unsaved changes made during the publish are kept, not replaced by a reload.
  assertEquals(view.reloaded, undefined);
  assert(session.isDirty);
});

Deno.test("UC-14 3a: a draft of the open document that changed outside is reloaded with M-37", async () => {
  const { store, session } = await opened();
  store.publishResults.push({ kind: "draft-changed", paths: ["guide.adoc"] });
  store.draftMarks.set("guide.adoc", "changed-outside");
  const view = await session.publish([GUIDE], "Update guide.adoc");
  assertEquals(view.notice.message, "M-37");
  assertEquals(view.reloaded?.kind === "document" && view.reloaded.notice?.message, "M-37");
  assert(session.canSave);
});

Deno.test("UC-14 3c: a failed publish reloads nothing and keeps the draft", async () => {
  const { store, session } = await opened();
  for (const kind of ["unreachable", "busy", "not-ready"] as const) {
    store.publishResults.push({ kind });
    const view = await session.publish([GUIDE], "Update guide.adoc");
    assertEquals(view.reloaded, undefined, kind);
    assert(session.isSavedDraft, kind);
  }
});

Deno.test("BR-92: Wiki mode publishes nothing", async () => {
  const { store, session } = await opened("wiki");
  assertEquals((await session.publish([GUIDE], "x")).notice.message, "M-09");
  assertEquals(store.publishes, []);
});

Deno.test("UC-14: a publish without a chosen draft sends nothing", async () => {
  const { store, session } = await opened();
  assertEquals((await session.publish([], "x")).notice.message, "M-09");
  assertEquals(store.publishes, []);
});

Deno.test("UC-14 3a: a draft of another document that changed outside leaves the open one", async () => {
  const { store, session } = await opened();
  store.publishResults.push({ kind: "draft-changed", paths: ["intro.adoc"] });
  const loads = store.loads.length;
  const view = await session.publish([GUIDE, INTRO], "Update 2 documents");
  assertEquals(view.notice.message, "M-37");
  assertEquals(view.reloaded, undefined);
  assertEquals(store.loads.length, loads);
});
