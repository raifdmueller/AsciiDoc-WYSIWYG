// UC-06, SUC-06, SM-02, REQ-068 to REQ-071, BR-30: the document list and switching documents in the
// Session (in-memory fakes). The browser part is e2e/open-from-tree_test.ts.
import { assert, assertEquals } from "@std/assert";
import { Session } from "../src/session.ts";
import { FakeStore } from "./fake-store.ts";
import { MemoryUnsavedChanges } from "./memory-unsaved-changes.ts";
import { textEdits } from "./runs.ts";

const REVISION = "sha256:" + "0".repeat(64);

/** `drafts`: what an earlier visit left in the browser. */
async function opened(drafts = new MemoryUnsavedChanges()) {
  const store = new FakeStore();
  store.files.set("README.adoc", "Read me first.\n");
  store.files.set("docs/guide.adoc", "The guide.\n");
  const session = new Session(store, undefined, drafts, () => {});
  await session.start("tok", "README.adoc");
  return { store, drafts, session };
}

const shownPath = (session: Session) => session.openDocument?.path;

Deno.test("SUC-06, REQ-068: the document list comes with the documents that have drafts", async () => {
  const drafts = new MemoryUnsavedChanges();
  drafts.seed("docs", "docs/guide.adoc", { baseRevision: REVISION, content: "x" });
  const { session } = await opened(drafts);
  assertEquals(await session.documents(), {
    ok: true,
    paths: ["README.adoc", "docs/guide.adoc"],
    drafts: new Set(["docs/guide.adoc"]),
    gitDrafts: new Set<string>(),
  });
});

Deno.test("UC-06 3a, 3b, 2a: empty, truncated and failed lists have their messages", async () => {
  const { store, session } = await opened();
  store.list = () => Promise.resolve({ ok: true, paths: [], truncated: false });
  assertEquals(await session.documents(), { ok: false, message: "M-17" });
  store.list = () => Promise.resolve({ ok: true, paths: ["a.adoc"], truncated: true });
  assertEquals(await session.documents(), {
    ok: true,
    paths: ["a.adoc"],
    drafts: new Set<string>(),
    gitDrafts: new Set<string>(),
    message: "M-18",
  });
  for (
    const [reason, message] of [
      ["unreachable", "M-01"],
      ["busy", "M-01"],
      ["failed", "M-01"],
      ["rejected", "M-03"],
    ] as const
  ) {
    store.list = () => Promise.resolve({ ok: false, reason });
    assertEquals(await session.documents(), { ok: false, message });
  }
});

Deno.test("SM-02, REQ-069: a clean document is replaced once the chosen one has loaded", async () => {
  const { session } = await opened();
  const outcome = await session.switchTo("docs/guide.adoc");
  assert(outcome.kind === "opened");
  assert(outcome.state.kind === "document");
  assertEquals(outcome.state.path, "docs/guide.adoc");
  assertEquals(shownPath(session), "docs/guide.adoc");
});

Deno.test("SM-02, REQ-069, BR-30: unsaved text is stored as a draft at once, then offered again", async () => {
  const { drafts, session } = await opened();
  session.edit(textEdits([[0, "Read me first. x"]]));
  assert((await session.switchTo("docs/guide.adoc")).kind === "opened");
  assertEquals(drafts.load("docs", "README.adoc"), {
    baseRevision: REVISION,
    content: "Read me first. x\n",
    baseText: "Read me first.\n",
  });
  const back = await session.switchTo("README.adoc");
  assert(back.kind === "opened" && back.state.kind === "document");
  assertEquals(back.state.notice, { message: "M-13", actions: ["restore", "discard"] });
});

Deno.test("SM-02, BR-30: if the draft cannot be stored, the writer stays with M-20", async () => {
  const { store, drafts, session } = await opened();
  session.edit(textEdits([[0, "Read me first. x"]]));
  drafts.refusing = true;
  assertEquals(await session.switchTo("docs/guide.adoc"), {
    kind: "stayed",
    notice: { message: "M-20", actions: ["keep-copy"] },
  });
  assertEquals(shownPath(session), "README.adoc");
  assertEquals(session.openDocument!.written, "Read me first. x\n");
  assertEquals(store.loads, ["README.adoc"]);
  assert(!session.isReadOnly);
});

Deno.test("SM-02, REQ-069: a document that cannot be loaded keeps the current one", async () => {
  const { store, session } = await opened();
  session.edit(textEdits([[0, "Read me first. x"]]));
  for (
    const [reason, message] of [
      ["unreadable", "M-11"],
      ["not-found", "M-02"],
      ["unreachable", "M-01"],
      ["rejected", "M-03"],
    ] as const
  ) {
    store.failures.set("docs/guide.adoc", reason);
    assertEquals(await session.switchTo("docs/guide.adoc"), {
      kind: "stayed",
      notice: { message, actions: [] },
    });
    assertEquals(shownPath(session), "README.adoc");
    assert(session.isDirty);
    assert(!session.isReadOnly);
  }
});

Deno.test("SM-02: the current document is read-only and Open disabled while the chosen one loads", async () => {
  const { store, session } = await opened();
  let release = () => {};
  const load = store.load.bind(store);
  store.load = (path) => new Promise((resolve) => release = () => resolve(load(path)));
  assert(session.canOpen);
  const switching = session.switchTo("docs/guide.adoc");
  await Promise.resolve();
  assert(session.isReadOnly);
  assert(!session.canOpen);
  assertEquals(shownPath(session), "README.adoc");
  // A second choice while switching changes nothing.
  assertEquals(await session.switchTo("README.adoc"), { kind: "stayed" });
  release();
  assert((await switching).kind === "opened");
  assert(session.canOpen);
});

Deno.test("SM-02: a choice during a save waits for it and opens the document if it saved", async () => {
  const { store, session } = await opened();
  let release = () => {};
  store.saveGate = new Promise((resolve) => release = resolve);
  session.edit(textEdits([[0, "Read me first. x"]]));
  const saving = session.save();
  const switching = session.switchTo("docs/guide.adoc");
  await Promise.resolve();
  assertEquals(store.loads, ["README.adoc"]);
  release();
  await saving;
  assert((await switching).kind === "opened");
  assertEquals(shownPath(session), "docs/guide.adoc");
});

Deno.test("SM-02: a save that ends in a conflict keeps the writer on the document", async () => {
  const { store, session } = await opened();
  let release = () => {};
  store.saveGate = new Promise((resolve) => release = resolve);
  store.saveOutcome = { ok: false, reason: "conflict" };
  session.edit(textEdits([[0, "Read me first. x"]]));
  const saving = session.save();
  const switching = session.switchTo("docs/guide.adoc");
  release();
  assertEquals(await saving, {
    ok: false,
    notice: { message: "M-07", actions: ["keep-copy", "load-latest", "hand-over"] },
  });
  assertEquals(await switching, { kind: "stayed" });
  assertEquals(shownPath(session), "README.adoc");
  assert(!session.canOpen); // UC-06 5e: Conflict
});

Deno.test("SM-02: only the last choice during a save is opened", async () => {
  const { store, session } = await opened();
  store.files.set("other.adoc", "Other.\n");
  let release = () => {};
  store.saveGate = new Promise((resolve) => release = resolve);
  session.edit(textEdits([[0, "Read me first. x"]]));
  const saving = session.save();
  const first = session.switchTo("docs/guide.adoc");
  const second = session.switchTo("other.adoc");
  release();
  await saving;
  assertEquals(await first, { kind: "stayed" });
  assert((await second).kind === "opened");
  assertEquals(shownPath(session), "other.adoc");
});

Deno.test("UC-06 5e: Open is disabled while a draft is outdated", async () => {
  const store = new FakeStore();
  store.files.set("README.adoc", "Read me first.\n");
  const drafts = new MemoryUnsavedChanges();
  drafts.seed("docs", "README.adoc", { baseRevision: "sha256:" + "9".repeat(64), content: "x\n" });
  const session = new Session(store, undefined, drafts, () => {});
  await session.start("tok", "README.adoc");
  assert(session.canOpen); // DraftOffered
  await session.restoreDraft();
  assert(!session.canOpen); // DraftOutdated
});

Deno.test("REQ-021, BR-30: a draft write scheduled before a switch does not touch the next document", async () => {
  const store = new FakeStore();
  store.files.set("README.adoc", "Read me first.\n");
  store.files.set("docs/guide.adoc", "The guide.\n");
  const drafts = new MemoryUnsavedChanges();
  const tasks: (() => void)[] = [];
  drafts.seed("docs", "docs/guide.adoc", { baseRevision: REVISION, content: "Old.\n" });
  const session = new Session(store, undefined, drafts, (task) => tasks.push(task));
  await session.start("tok", "README.adoc");
  session.edit(textEdits([[0, "Read me first. x"]]));
  await session.switchTo("docs/guide.adoc");
  session.discardDraft();
  drafts.seed("docs", "docs/guide.adoc", { baseRevision: REVISION, content: "Kept.\n" });
  tasks.forEach((task) => task());
  assertEquals(drafts.load("docs", "docs/guide.adoc")?.content, "Kept.\n");
  assertEquals(drafts.load("docs", "README.adoc")?.content, "Read me first. x\n");
});

Deno.test("REQ-021, Fagan C-04: an edit right after a switch is stored although a write for the old document is still scheduled", async () => {
  const store = new FakeStore();
  store.files.set("README.adoc", "Read me first.\n");
  store.files.set("docs/guide.adoc", "The guide.\n");
  const drafts = new MemoryUnsavedChanges();
  const tasks: (() => void)[] = [];
  const session = new Session(store, undefined, drafts, (task) => tasks.push(task));
  await session.start("tok", "README.adoc");
  session.edit(textEdits([[0, "Read me first. x"]]));
  await session.switchTo("docs/guide.adoc");
  session.edit(textEdits([[0, "The guide. y"]]));
  tasks.splice(0).forEach((task) => task());
  assertEquals(drafts.load("docs", "docs/guide.adoc")?.content, "The guide. y\n");
});

Deno.test("SM-02, BR-30: a clean document switches without storing a draft", async () => {
  const { drafts, session } = await opened();
  drafts.refusing = true;
  assert((await session.switchTo("docs/guide.adoc")).kind === "opened");
  assertEquals(drafts.drafts.size, 0);
});

Deno.test("SM-02: a save that fails without a conflict also keeps the writer on the document", async () => {
  const { store, session } = await opened();
  let release = () => {};
  store.saveGate = new Promise((resolve) => release = resolve);
  store.saveOutcome = { ok: false, reason: "unreachable" };
  session.edit(textEdits([[0, "Read me first. x"]]));
  const saving = session.save();
  const switching = session.switchTo("docs/guide.adoc");
  release();
  await saving;
  assertEquals(await switching, { kind: "stayed" });
  assertEquals(shownPath(session), "README.adoc");
  assert(session.canOpen); // the writer may still switch: the draft keeps the text
});

Deno.test("UC-06 5e: no switch from a conflict or an outdated draft", async () => {
  const { store, session } = await opened();
  store.saveOutcome = { ok: false, reason: "conflict" };
  session.edit(textEdits([[0, "Read me first. x"]]));
  await session.save();
  assertEquals(await session.switchTo("docs/guide.adoc"), { kind: "stayed" });
  assertEquals(shownPath(session), "README.adoc");
  const drafts = new MemoryUnsavedChanges();
  drafts.seed("docs", "README.adoc", { baseRevision: "sha256:" + "9".repeat(64), content: "x\n" });
  const outdated = new Session(store, undefined, drafts, () => {});
  await outdated.start("tok", "README.adoc");
  await outdated.restoreDraft();
  assertEquals(await outdated.switchTo("docs/guide.adoc"), { kind: "stayed" });
  assertEquals(outdated.openDocument?.path, "README.adoc");
});
