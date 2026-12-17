// UC-01 2e and 8a, REQ-019, REQ-021 to REQ-024: drafts and conflicts in the Session (in-memory fakes).
import { assert, assertEquals } from "@std/assert";
import { type Draft, LocalStorageDraftStore } from "../src/draft-store.ts";
import { Session } from "../src/session.ts";
import { FakeStore } from "./fake-store.ts";
import { MemoryDrafts } from "./memory-drafts.ts";
import { para, textEdits } from "./runs.ts";

const SOURCE = "= Guide\n\nFirst paragraph.\n";
const REVISION = "sha256:" + "0".repeat(64);
const OLDER = "sha256:" + "9".repeat(64);

/** Runs scheduled draft writes on demand, so the test controls time. */
class Clock {
  tasks: (() => void)[] = [];
  schedule = (task: () => void) => void this.tasks.push(task);
  run() {
    const tasks = this.tasks.splice(0);
    tasks.forEach((task) => task());
  }
}

async function opened(draft?: Draft) {
  const store = new FakeStore();
  store.files.set("guide.adoc", SOURCE);
  const drafts = new MemoryDrafts();
  if (draft) drafts.save("docs", "guide.adoc", draft);
  const clock = new Clock();
  const session = new Session(store, undefined, drafts, clock.schedule);
  const view = await session.start("tok", "guide.adoc");
  return { store, drafts, clock, session, view };
}

Deno.test("REQ-021: unsaved text is stored as a draft after a change, once per burst", async () => {
  const { drafts, clock, session } = await opened();
  session.edit(textEdits([[1, "First paragraph. More"]]));
  session.edit(textEdits([[1, "First paragraph. More."]]));
  assertEquals(clock.tasks.length, 1);
  assertEquals(drafts.drafts.size, 0);
  clock.run();
  assertEquals(drafts.load("docs", "guide.adoc"), {
    baseRevision: REVISION,
    content: "= Guide\n\nFirst paragraph. More.\n",
  });
});

Deno.test("REQ-021: undoing every change deletes the draft", async () => {
  const { drafts, clock, session } = await opened();
  session.edit(textEdits([[1, "Other."]]));
  clock.run();
  session.edit(textEdits([[1, "First paragraph."]]));
  clock.run();
  assertEquals(drafts.drafts.size, 0);
});

Deno.test("edit-paragraph.feature: Unsaved text survives reloading the page (Session)", async () => {
  const draft = { baseRevision: REVISION, content: "= Guide\n\nFirst paragraph. More.\n" };
  const { session, view } = await opened(draft);
  // REQ-022: the editor offers the draft before the writer can edit.
  assertEquals(view.kind === "document" && view.notice, {
    message: "M-13",
    actions: ["restore", "discard"],
  });
  assert(session.isReadOnly);
  assert(!session.isDirty);
  assertEquals(await session.restoreDraft(), {
    ok: true,
    blocks: [
      { type: "title", id: 0, text: "Guide", attached: true },
      para(1, "First paragraph. More."),
    ],
  });
  assert(session.isDirty);
  assert(!session.isReadOnly);
  // Further edits are written back onto the restored text.
  session.edit(textEdits([[1, "First paragraph. More!"]]));
  assertEquals(session.openDocument!.written, "= Guide\n\nFirst paragraph. More!\n");
});

Deno.test("REQ-016, REQ-024: saving a restored draft sends it on the loaded revision and deletes it", async () => {
  const draft = { baseRevision: REVISION, content: "= Guide\n\nFirst paragraph. More.\n" };
  const { store, drafts, session } = await opened(draft);
  await session.restoreDraft();
  assert((await session.save())!.ok);
  assertEquals(store.saves, [{
    path: "guide.adoc",
    baseRevision: REVISION,
    content: draft.content,
  }]);
  assertEquals(drafts.drafts.size, 0);
  assert(!session.isDirty);
});

Deno.test("edit-paragraph.feature: A draft for an outdated version is not applied (Session)", async () => {
  const draft = { baseRevision: OLDER, content: "= Guide\n\nOld words.\n" };
  const { drafts, session } = await opened(draft);
  assertEquals(await session.restoreDraft(), {
    ok: false,
    notice: { message: "M-07", actions: ["keep-copy", "discard"] },
  });
  assertEquals(session.openDocument!.written, SOURCE);
  assert(session.isReadOnly);
  // REQ-023: the copy holds the draft, which stays until the writer discards it.
  assertEquals(session.copy(), { fileName: "guide.adoc", content: draft.content });
  assertEquals(drafts.load("docs", "guide.adoc"), draft);
  session.discardDraft();
  assertEquals(drafts.drafts.size, 0);
  assert(!session.isReadOnly);
});

Deno.test("edit-paragraph.feature: Discarding a draft deletes it (Session)", async () => {
  const draft = { baseRevision: REVISION, content: "= Guide\n\nFirst paragraph. More.\n" };
  const { drafts, session } = await opened(draft);
  session.discardDraft();
  assertEquals(drafts.drafts.size, 0);
  assert(!session.isReadOnly);
  assert(!session.isDirty);
  assertEquals(await session.restoreDraft(), null);
});

Deno.test("REQ-022: a draft equal to the loaded text is deleted, not offered", async () => {
  const { drafts, session, view } = await opened({ baseRevision: OLDER, content: SOURCE });
  assertEquals(view.kind === "document" && view.notice, undefined);
  assertEquals(drafts.drafts.size, 0);
  assert(!session.isReadOnly);
});

Deno.test("REQ-021: a change saved before its draft was written still gets a draft on a conflict", async () => {
  const { store, drafts, clock, session } = await opened();
  store.saveOutcome = { ok: false, reason: "conflict" };
  session.edit(textEdits([[1, "Changed."]]));
  await session.save();
  clock.run();
  assertEquals(drafts.load("docs", "guide.adoc"), {
    baseRevision: REVISION,
    content: "= Guide\n\nChanged.\n",
  });
});

Deno.test("REQ-024: a draft write scheduled before a successful save does not bring the draft back", async () => {
  const { drafts, clock, session } = await opened();
  session.edit(textEdits([[1, "Changed."]]));
  await session.save();
  clock.run();
  assertEquals(drafts.drafts.size, 0);
});

Deno.test("save-wiki-mode.feature: The writer loads the latest version after a conflict (Session)", async () => {
  const { store, drafts, clock, session } = await opened();
  store.saveOutcome = { ok: false, reason: "conflict" };
  session.edit(textEdits([[1, "Changed."]]));
  clock.run();
  await session.save();
  store.files.set("guide.adoc", "= Guide\n\nTheir text.\n");
  const result = await session.loadLatest();
  assert(result?.ok);
  const view = result.state;
  assertEquals(view.kind === "document" && view.blocks[1], para(1, "Their text."));
  assert(!session.isDirty);
  assert(!session.isReadOnly);
  assertEquals(drafts.drafts.size, 0); // REQ-024
});

Deno.test("save-wiki-mode.feature: The writer keeps a copy after a conflict (Session)", async () => {
  const { store, session } = await opened();
  store.saveOutcome = { ok: false, reason: "conflict" };
  session.edit(textEdits([[1, "Changed."]]));
  await session.save();
  assertEquals(session.copy(), { fileName: "guide.adoc", content: "= Guide\n\nChanged.\n" });
  assert(session.isReadOnly);
});

class MapStorage {
  items = new Map<string, string>();
  failing = false;
  get length() {
    if (this.failing) throw new Error("SecurityError");
    return this.items.size;
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null;
  }
  getItem(key: string) {
    if (this.failing) throw new Error("SecurityError");
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    if (this.failing) throw new Error("QuotaExceededError");
    this.items.set(key, value);
  }
  removeItem(key: string) {
    if (this.failing) throw new Error("SecurityError");
    this.items.delete(key);
  }
}

Deno.test("REQ-021: the local storage adapter keys drafts by project and path", () => {
  const storage = new MapStorage();
  const drafts = new LocalStorageDraftStore(storage as unknown as Storage);
  const draft = { baseRevision: REVISION, content: "text" };
  drafts.save("docs", "a/b.adoc", draft);
  drafts.save("docs:a", "b.adoc", { baseRevision: OLDER, content: "other" });
  assertEquals(drafts.load("docs", "a/b.adoc"), draft);
  assertEquals(drafts.load("docs", "b.adoc"), null);
  assertEquals([...drafts.drafted("docs")], ["a/b.adoc"]);
  assertEquals([...drafts.drafted("docs:a")], ["b.adoc"]);
  drafts.delete("docs", "a/b.adoc");
  assertEquals(drafts.load("docs", "a/b.adoc"), null);
  assertEquals(storage.items.size, 1);
});

Deno.test("REQ-112, A-11: the local storage adapter keeps the list of the draft's files", () => {
  const storage = new MapStorage();
  const drafts = new LocalStorageDraftStore(storage as unknown as Storage);
  const files = [{ path: "images/a.png", size: 3 }, { path: "images/b.svg", size: 0 }];
  drafts.save("docs", "a.adoc", { baseRevision: REVISION, content: "text", files });
  assertEquals(drafts.load("docs", "a.adoc"), { baseRevision: REVISION, content: "text", files });
  const key = 'asciidoc-wysiwyg.draft.v1:["docs","a.adoc"]';
  for (
    const broken of [
      "{}",
      '[{"path":"a.png"}]',
      '[{"path":1,"size":1}]',
      '[{"path":"a.png","size":-1}]',
      '[{"path":"a.png","size":1.5}]',
    ]
  ) {
    storage.items.set(key, `{"baseRevision":"${REVISION}","content":"t","files":${broken}}`);
    // A draft whose file list cannot be trusted is no draft (it is never offered half).
    assertEquals(drafts.load("docs", "a.adoc"), null, broken);
  }
});

Deno.test("ARCH-01: broken or blocked storage never breaks the editor", () => {
  const storage = new MapStorage();
  const drafts = new LocalStorageDraftStore(storage as unknown as Storage);
  storage.items.set('asciidoc-wysiwyg.draft.v1:["docs","x.adoc"]', "{not json");
  assertEquals(drafts.load("docs", "x.adoc"), null);
  storage.items.set('asciidoc-wysiwyg.draft.v1:["docs","y.adoc"]', '{"content":1}');
  assertEquals(drafts.load("docs", "y.adoc"), null);
  storage.items.set("other.app:key", "{}");
  // A key of another application, as long as the prefix, is not a draft.
  storage.items.set("x".repeat(26) + '["docs","foreign.adoc"]', "{}");
  assertEquals(drafts.save("docs", "z.adoc", { baseRevision: REVISION, content: "t" }), true);
  assertEquals([...drafts.drafted("docs")].sort(), ["x.adoc", "y.adoc", "z.adoc"]);
  storage.failing = true;
  // REQ-069, BR-30: the Session learns that the draft was not stored.
  assertEquals(drafts.save("docs", "x.adoc", { baseRevision: REVISION, content: "t" }), false);
  assertEquals(drafts.drafted("docs"), new Set());
  drafts.delete("docs", "x.adoc");
  assertEquals(drafts.load("docs", "x.adoc"), null);
});

Deno.test("REQ-019, Fagan F-05: loading the latest version fails without losing the text or draft", async () => {
  const { store, drafts, clock, session } = await opened();
  store.saveOutcome = { ok: false, reason: "conflict" };
  session.edit(textEdits([[1, "Changed."]]));
  clock.run();
  await session.save();
  store.failures.set("guide.adoc", "unreachable");
  assertEquals(await session.loadLatest(), {
    ok: false,
    notice: { message: "M-01", actions: ["keep-copy", "load-latest"] },
  });
  assertEquals(session.copy()!.content, "= Guide\n\nChanged.\n");
  assert(session.isReadOnly);
  assertEquals(drafts.load("docs", "guide.adoc")!.content, "= Guide\n\nChanged.\n");
});
