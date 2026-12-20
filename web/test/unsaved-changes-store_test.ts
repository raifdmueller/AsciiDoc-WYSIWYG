// A-11, REQ-112, BR-30, BR-79: a draft is one unit over text, base and new files, kept in one store.
import { assert, assertEquals } from "@std/assert";
import type { NewFile } from "../src/document-store.ts";
import { MAX_PROJECT_UNSAVED_BYTES, UnsavedChangesStore } from "../src/unsaved-changes-store.ts";
import { Session } from "../src/session.ts";
import { FakeStore } from "./fake-store.ts";
import { MemoryUnsavedChanges } from "./memory-unsaved-changes.ts";
import { textEdits } from "./runs.ts";

const REVISION = "sha256:" + "0".repeat(64);
const SOURCE = "= Guide\n\nFirst paragraph.\n";
const EDITED = "= Guide\n\nFirst paragraph. More.\n";
const file = (name: string, size = 3): NewFile => ({
  path: `images/${name}.png`,
  bytes: new Uint8Array(size).fill(name.length),
});
const text = (content: string, files: NewFile[] = []) => ({
  baseRevision: REVISION,
  content,
  baseText: SOURCE,
  files,
});

/** A gate the test opens by hand. */
function gate() {
  let open = () => {};
  const closed = new Promise<void>((resolve) => open = resolve);
  return { closed, open };
}

async function unit() {
  const store = new MemoryUnsavedChanges();
  const drafts = new UnsavedChangesStore(store);
  await drafts.open("p");
  return { store, drafts };
}

Deno.test("A-11: text and files are stored, restored and deleted together", async () => {
  const { store, drafts } = await unit();
  assert(await drafts.store("p", "a.adoc", text(EDITED, [file("x")])));
  const draft = drafts.peek("p", "a.adoc")!;
  assertEquals(draft, {
    baseRevision: REVISION,
    content: EDITED,
    baseText: SOURCE,
    files: [{ path: "images/x.png", size: 3 }],
  });
  assertEquals(store.load("p", "a.adoc"), draft);
  assertEquals(await drafts.filesOf("p", "a.adoc", draft), [file("x")]);
  drafts.delete("p", "a.adoc");
  // REQ-024: gone for this tab at once, and from the store once the write ran.
  assertEquals(drafts.peek("p", "a.adoc"), null);
  await drafts.settled();
  assertEquals([store.drafts.size, store.files.size], [0, 0]);
});

Deno.test("A-11: a draft without files is stored as one write that removes earlier files", async () => {
  const { store, drafts } = await unit();
  assert(await drafts.store("p", "a.adoc", text(SOURCE, [file("x")])));
  assert(await drafts.store("p", "a.adoc", text(EDITED)));
  assertEquals(store.puts, 2);
  assertEquals(store.files.size, 0);
  assertEquals(drafts.peek("p", "a.adoc"), {
    baseRevision: REVISION,
    content: EDITED,
    baseText: SOURCE,
  });
});

Deno.test("A-11: this tab knows a draft only once its write committed", async () => {
  const { store, drafts } = await unit();
  const g = gate();
  store.gate = g.closed;
  const stored = drafts.store("p", "a.adoc", text(EDITED));
  await Promise.resolve();
  assertEquals(drafts.peek("p", "a.adoc"), null);
  g.open();
  assert(await stored);
  assertEquals(drafts.peek("p", "a.adoc")?.content, EDITED);
});

Deno.test("BR-30, BR-128: a draft that is refused keeps the earlier unit and reports false", async () => {
  const { store, drafts } = await unit();
  assert(await drafts.store("p", "a.adoc", text(SOURCE, [file("x")])));
  store.refusing = true;
  assertEquals(await drafts.store("p", "a.adoc", text(EDITED, [file("y")])), false);
  // Fagan F-04: a refused text-only draft keeps the files of the earlier one as well.
  assertEquals(await drafts.store("p", "a.adoc", text(EDITED)), false);
  const kept = drafts.peek("p", "a.adoc")!;
  assertEquals(kept.content, SOURCE);
  assertEquals(store.load("p", "a.adoc"), kept);
  assertEquals(await drafts.filesOf("p", "a.adoc", kept), [file("x")]);
});

Deno.test("A-11: writes end in call order, and the last one is kept", async () => {
  const { store, drafts } = await unit();
  const g = gate();
  store.gate = g.closed;
  const first = drafts.store("p", "a.adoc", text(SOURCE, [file("x")]));
  const second = drafts.store("p", "a.adoc", text(EDITED));
  g.open();
  assert(await first);
  assert(await second);
  await drafts.settled();
  assertEquals(store.load("p", "a.adoc")?.content, EDITED);
  assertEquals(drafts.peek("p", "a.adoc")?.content, EDITED);
  assertEquals(store.files.size, 0);
});

Deno.test("REQ-024: a write that was running when the draft was deleted does not bring it back", async () => {
  const { store, drafts } = await unit();
  const g = gate();
  store.gate = g.closed;
  const stored = drafts.store("p", "a.adoc", text(EDITED));
  drafts.delete("p", "a.adoc");
  assertEquals(drafts.peek("p", "a.adoc"), null);
  g.open();
  assert(await stored);
  await drafts.settled();
  assertEquals(drafts.peek("p", "a.adoc"), null);
  assertEquals(store.load("p", "a.adoc"), null);
  // A draft stored after the delete counts again.
  assert(await drafts.store("p", "a.adoc", text(SOURCE)));
  assertEquals(drafts.peek("p", "a.adoc")?.content, SOURCE);
});

Deno.test("A-11: reading a draft's files waits for a write still running", async () => {
  const { store, drafts } = await unit();
  const g = gate();
  store.gate = g.closed;
  const stored = drafts.store("p", "a.adoc", text(EDITED, [file("x")]));
  const read = drafts.filesOf("p", "a.adoc", {
    baseRevision: REVISION,
    content: EDITED,
    files: [{ path: "images/x.png", size: 3 }],
  });
  g.open();
  assert(await stored);
  assertEquals(await read, [file("x")]);
});

Deno.test("REQ-112: a restore leaves out files that are missing or changed", async () => {
  const store = new MemoryUnsavedChanges();
  const draft = {
    baseRevision: REVISION,
    content: EDITED,
    files: [
      { path: "images/x.png", size: 3 },
      { path: "images/y.png", size: 3 },
      { path: "images/z.png", size: 9 },
    ],
  };
  store.seed("p", "a.adoc", draft, [file("x"), file("z", 4)]);
  const drafts = new UnsavedChangesStore(store);
  await drafts.open("p");
  assertEquals(await drafts.filesOf("p", "a.adoc", drafts.peek("p", "a.adoc")!), [file("x")]);
});

Deno.test("REQ-068: open reads the project's drafts; a draft this tab wrote meanwhile stays", async () => {
  const store = new MemoryUnsavedChanges();
  store.seed("p", "a.adoc", { baseRevision: REVISION, content: "older" });
  store.seed("p", "b.adoc", { baseRevision: REVISION, content: "b" });
  store.seed("q", "c.adoc", { baseRevision: REVISION, content: "c" });
  const drafts = new UnsavedChangesStore(store);
  const g = gate();
  const all = store.all.bind(store);
  store.all = async (project) => {
    const read = await all(project);
    await g.closed;
    return read;
  };
  const opening = drafts.open("p");
  assert(await drafts.store("p", "a.adoc", text(EDITED)));
  g.open();
  await opening;
  assertEquals(drafts.drafted("p"), new Set(["a.adoc", "b.adoc"]));
  assertEquals(drafts.peek("p", "a.adoc")?.content, EDITED);
  assertEquals(drafts.peek("q", "c.adoc"), null);
  // Once per project.
  await drafts.open("p");
  assertEquals(drafts.peek("p", "a.adoc")?.content, EDITED);
});

Deno.test("BR-79: a draft that would take the project above 25 MiB is refused", async () => {
  const { store, drafts } = await unit();
  const MiB = 1024 * 1024;
  const pictures = [file("big", 20 * MiB)];
  assert(await drafts.store("p", "a.adoc", { ...text("", pictures), baseText: "" }));
  // 20 MiB taken: another 5 MiB fit exactly, one byte more does not.
  const fits = { baseRevision: REVISION, content: "x".repeat(5 * MiB), files: [] };
  assert(await drafts.store("p", "b.adoc", fits));
  assertEquals(await drafts.store("p", "c.adoc", { ...fits, content: "y" }), false);
  assertEquals(store.puts, 2);
  // A draft replaces its own earlier unit: its earlier size does not count twice.
  assert(await drafts.store("p", "b.adoc", { ...fits, content: "z".repeat(5 * MiB) }));
  // Other projects have their own 25 MiB.
  await drafts.open("q");
  assert(await drafts.store("q", "a.adoc", fits));
});

Deno.test("BR-79: the limit counts texts in UTF-8 bytes, base text and pictures included", async () => {
  // Invariant: a draft is stored exactly when all the project's drafts take at most 25 MiB.
  for (const spare of [-3, -2, -1, 0, 1, 2]) {
    const { drafts } = await unit();
    const pictures = [file("p", MAX_PROJECT_UNSAVED_BYTES / 2)];
    // "ä" takes two bytes in UTF-8: a limit counted in characters would let more through.
    const rest = MAX_PROJECT_UNSAVED_BYTES / 2 - 4 + spare;
    const content = "ä".repeat(Math.floor(rest / 2)) + "a".repeat(rest % 2);
    const ok = await drafts.store("p", "a.adoc", {
      baseRevision: REVISION,
      content,
      baseText: "base",
      files: pictures,
    });
    assertEquals(ok, spare <= 0, `spare ${spare}`);
  }
});

async function opened(store = new MemoryUnsavedChanges()) {
  const documents = new FakeStore();
  documents.files.set("guide.adoc", SOURCE);
  documents.files.set("other.adoc", "Other.\n");
  const session = new Session(documents, undefined, store, () => {});
  await session.start("tok", "guide.adoc");
  session.edit(textEdits([[1, "First paragraph. More."]]));
  return { documents, session, store };
}

/** Another tab, or the same tab after a reload. */
async function reloaded(store: MemoryUnsavedChanges) {
  const documents = new FakeStore();
  documents.files.set("guide.adoc", SOURCE);
  const later = new Session(documents, undefined, store, () => {});
  const view = await later.start("tok", "guide.adoc");
  return { later, view };
}

Deno.test("REQ-112: a new file is stored with the text, and a restored draft brings it back", async () => {
  const { session, store } = await opened();
  assert(await session.addFile(file("x")));
  assertEquals(session.files, [file("x")]);
  const { later, view } = await reloaded(store);
  assertEquals(view.kind === "document" && view.notice?.message, "M-13");
  assert((await later.restoreDraft())?.ok);
  assertEquals(later.files, [file("x")]);
  assertEquals(later.openDocument?.written, EDITED);
});

Deno.test("REQ-112, BR-30: a switch waits until the file draft is stored", async () => {
  const { documents, session, store } = await opened();
  const g = gate();
  store.gate = g.closed;
  const added = session.addFile(file("x"));
  const switched = session.switchTo("other.adoc");
  await new Promise((resolve) => setTimeout(resolve, 10));
  assertEquals(documents.loads, ["guide.adoc"]);
  assert(session.isReadOnly);
  g.open();
  assert(await added);
  assertEquals((await switched).kind, "opened");
  assertEquals(documents.loads, ["guide.adoc", "other.adoc"]);
  // REQ-113: new files belong to their document.
  assertEquals(session.files, []);
});

Deno.test("REQ-112, BR-30: a switch waits for a file write also when the text needs no draft", async () => {
  const store = new MemoryUnsavedChanges();
  const documents = new FakeStore();
  documents.files.set("guide.adoc", SOURCE);
  documents.files.set("other.adoc", "Other.\n");
  const session = new Session(documents, undefined, store, () => {});
  await session.start("tok", "guide.adoc");
  const g = gate();
  store.gate = g.closed;
  const added = session.addFile(file("x"));
  const switched = session.switchTo("other.adoc");
  await new Promise((resolve) => setTimeout(resolve, 10));
  assertEquals(documents.loads, ["guide.adoc"]);
  g.open();
  assert(await added);
  assertEquals((await switched).kind, "opened");
});

Deno.test("REQ-112, BR-30: a draft that cannot be stored keeps the writer with M-20", async () => {
  const store = new MemoryUnsavedChanges();
  store.refusing = true;
  const { documents, session } = await opened(store);
  assertEquals(await session.addFile(file("x")), false);
  assertEquals(await session.switchTo("other.adoc"), {
    kind: "stayed",
    notice: { message: "M-20", actions: ["keep-copy"] },
  });
  assertEquals(documents.loads, ["guide.adoc"]);
  assertEquals(session.openDocument?.path, "guide.adoc");
  assertEquals(session.isReadOnly, false);
});

Deno.test("REQ-024, REQ-112: a successful save deletes the text and the file draft", async () => {
  const { session, store } = await opened();
  assert(await session.addFile(file("x")));
  assert((await session.save())?.ok);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals([store.drafts.size, store.files.size], [0, 0]);
});

Deno.test("REQ-024, REQ-112: discarding an offered draft deletes its files too", async () => {
  const { session, store } = await opened();
  assert(await session.addFile(file("x")));
  const { later } = await reloaded(store);
  later.discardDraft();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals([store.drafts.size, store.files.size], [0, 0]);
  assertEquals(later.files, []);
});

Deno.test("REQ-112: a draft whose text equals the document but keeps files is still offered", async () => {
  const store = new MemoryUnsavedChanges();
  store.seed("docs", "guide.adoc", {
    baseRevision: REVISION,
    content: SOURCE,
    files: [{ path: "images/x.png", size: 3 }],
  }, [file("x")]);
  const { view } = await reloaded(store);
  assertEquals(view.kind === "document" && view.notice?.message, "M-13");
});

Deno.test("REQ-068, BR-79: a start without a document still marks the documents with drafts", async () => {
  const store = new MemoryUnsavedChanges();
  store.seed("docs", "guide.adoc", { baseRevision: REVISION, content: EDITED });
  const documents = new FakeStore();
  documents.files.set("guide.adoc", SOURCE);
  const session = new Session(documents, undefined, store, () => {});
  assertEquals((await session.start("tok", null)).kind, "ask-path");
  const list = await session.documents();
  assert(list.ok);
  assertEquals(list.drafts, new Set(["guide.adoc"]));
});
