// A-11, REQ-112, BR-30: a draft is one unit over text, base revision and new files.
import { assert, assertEquals } from "@std/assert";
import type { NewFile } from "../src/document-store.ts";
import { Drafts } from "../src/drafts.ts";
import { Session } from "../src/session.ts";
import { FakeStore } from "./fake-store.ts";
import { MemoryDraftFiles } from "./memory-draft-files.ts";
import { MemoryDrafts } from "./memory-drafts.ts";
import { textEdits } from "./runs.ts";

const REVISION = "sha256:" + "0".repeat(64);
const SOURCE = "= Guide\n\nFirst paragraph.\n";
const EDITED = "= Guide\n\nFirst paragraph. More.\n";
const file = (name: string, size = 3): NewFile => ({
  path: `images/${name}.png`,
  bytes: new Uint8Array(size).fill(name.length),
});

/** A gate the test opens by hand. */
function gate() {
  let open = () => {};
  const closed = new Promise<void>((resolve) => open = resolve);
  return { closed, open };
}

function unit() {
  const text = new MemoryDrafts();
  const files = new MemoryDraftFiles();
  return { text, files, drafts: new Drafts(text, files) };
}

Deno.test("A-11: text and files are stored, restored and deleted together", async () => {
  const { text, files, drafts } = unit();
  assert(
    await drafts.store("p", "a.adoc", {
      baseRevision: REVISION,
      content: EDITED,
      files: [file("x")],
    }),
  );
  const draft = drafts.peek("p", "a.adoc")!;
  assertEquals(draft, {
    baseRevision: REVISION,
    content: EDITED,
    files: [{ path: "images/x.png", size: 3 }],
  });
  assertEquals(await drafts.filesOf("p", "a.adoc", draft), [file("x")]);
  drafts.delete("p", "a.adoc");
  assertEquals(text.drafts.size, 0);
  await drafts.settled();
  assertEquals(files.files.size, 0);
});

Deno.test("A-11: without files the text is stored at once and the file store is untouched", async () => {
  const { text, files, drafts } = unit();
  const stored = drafts.store("p", "a.adoc", {
    baseRevision: REVISION,
    content: EDITED,
    files: [],
  });
  // Stored before the promise settles: the Session relies on it (REQ-021).
  assertEquals(text.load("p", "a.adoc"), { baseRevision: REVISION, content: EDITED });
  assert(await stored);
  assertEquals(files.puts, 0);
  assertEquals(await drafts.filesOf("p", "a.adoc", text.load("p", "a.adoc")!), []);
});

Deno.test("A-11: files are written before the text that lists them", async () => {
  const { text, files, drafts } = unit();
  const g = gate();
  files.gate = g.closed;
  const stored = drafts.store("p", "a.adoc", {
    baseRevision: REVISION,
    content: EDITED,
    files: [file("x")],
  });
  await Promise.resolve();
  assertEquals(text.load("p", "a.adoc"), null);
  g.open();
  assert(await stored);
  assertEquals(text.load("p", "a.adoc")?.content, EDITED);
});

Deno.test("BR-30: a file draft that is refused keeps the earlier unit and reports false", async () => {
  const { text, files, drafts } = unit();
  assert(
    await drafts.store("p", "a.adoc", {
      baseRevision: REVISION,
      content: SOURCE,
      files: [file("x")],
    }),
  );
  files.refusing = true;
  assertEquals(
    await drafts.store("p", "a.adoc", {
      baseRevision: REVISION,
      content: EDITED,
      files: [file("y")],
    }),
    false,
  );
  assertEquals(text.load("p", "a.adoc")?.content, SOURCE);
  assertEquals(await drafts.filesOf("p", "a.adoc", text.load("p", "a.adoc")!), [file("x")]);
});

Deno.test("A-11: a text-only draft waits for a running file write and then replaces it", async () => {
  const { text, files, drafts } = unit();
  const g = gate();
  files.gate = g.closed;
  const first = drafts.store("p", "a.adoc", {
    baseRevision: REVISION,
    content: SOURCE,
    files: [file("x")],
  });
  const second = drafts.store("p", "a.adoc", {
    baseRevision: REVISION,
    content: EDITED,
    files: [],
  });
  g.open();
  assert(await first);
  assert(await second);
  await drafts.settled();
  assertEquals(text.load("p", "a.adoc"), { baseRevision: REVISION, content: EDITED });
  assertEquals(files.files.size, 0);
});

Deno.test("A-11: reading a draft's files waits for a write still running", async () => {
  const { files, drafts } = unit();
  const g = gate();
  files.gate = g.closed;
  const stored = drafts.store("p", "a.adoc", {
    baseRevision: REVISION,
    content: EDITED,
    files: [file("x")],
  });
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
  const { text, files, drafts } = unit();
  text.save("p", "a.adoc", {
    baseRevision: REVISION,
    content: EDITED,
    files: [
      { path: "images/x.png", size: 3 },
      { path: "images/y.png", size: 3 },
      { path: "images/z.png", size: 9 },
    ],
  });
  await files.put("p", "a.adoc", [file("x"), file("z", 4)]);
  assertEquals(await drafts.filesOf("p", "a.adoc", text.load("p", "a.adoc")!), [file("x")]);
});

async function opened(fileDrafts = new MemoryDraftFiles(), textDrafts = new MemoryDrafts()) {
  const store = new FakeStore();
  store.files.set("guide.adoc", SOURCE);
  store.files.set("other.adoc", "Other.\n");
  const session = new Session(store, undefined, textDrafts, () => {}, fileDrafts);
  await session.start("tok", "guide.adoc");
  session.edit(textEdits([[1, "First paragraph. More."]]));
  return { store, session, fileDrafts, textDrafts };
}

Deno.test("REQ-112: a new file is stored with the text, and a restored draft brings it back", async () => {
  const { session, fileDrafts, textDrafts } = await opened();
  assert(await session.addFile(file("x")));
  assertEquals(session.files, [file("x")]);
  // Another tab, or the same tab after a reload.
  const store = new FakeStore();
  store.files.set("guide.adoc", SOURCE);
  const later = new Session(store, undefined, textDrafts, () => {}, fileDrafts);
  const view = await later.start("tok", "guide.adoc");
  assertEquals(view.kind === "document" && view.notice?.message, "M-13");
  assert((await later.restoreDraft())?.ok);
  assertEquals(later.files, [file("x")]);
  assertEquals(later.openDocument?.written, EDITED);
});

Deno.test("REQ-112, BR-30: a switch waits until the file draft is stored", async () => {
  const fileDrafts = new MemoryDraftFiles();
  const { store, session } = await opened(fileDrafts);
  const g = gate();
  fileDrafts.gate = g.closed;
  const added = session.addFile(file("x"));
  const switched = session.switchTo("other.adoc");
  await new Promise((resolve) => setTimeout(resolve, 10));
  assertEquals(store.loads, ["guide.adoc"]);
  assert(session.isReadOnly);
  g.open();
  assert(await added);
  assertEquals((await switched).kind, "opened");
  assertEquals(store.loads, ["guide.adoc", "other.adoc"]);
  // REQ-113: new files belong to their document.
  assertEquals(session.files, []);
});

Deno.test("REQ-112, BR-30: a switch waits for a file write also when the text needs no draft", async () => {
  const fileDrafts = new MemoryDraftFiles();
  const store = new FakeStore();
  store.files.set("guide.adoc", SOURCE);
  store.files.set("other.adoc", "Other.\n");
  const session = new Session(store, undefined, new MemoryDrafts(), () => {}, fileDrafts);
  await session.start("tok", "guide.adoc");
  const g = gate();
  fileDrafts.gate = g.closed;
  const added = session.addFile(file("x"));
  const switched = session.switchTo("other.adoc");
  await new Promise((resolve) => setTimeout(resolve, 10));
  assertEquals(store.loads, ["guide.adoc"]);
  g.open();
  assert(await added);
  assertEquals((await switched).kind, "opened");
});

Deno.test("REQ-112, BR-30: a file draft that cannot be stored keeps the writer with M-20", async () => {
  const fileDrafts = new MemoryDraftFiles();
  fileDrafts.refusing = true;
  const { store, session } = await opened(fileDrafts);
  assertEquals(await session.addFile(file("x")), false);
  assertEquals(await session.switchTo("other.adoc"), {
    kind: "stayed",
    notice: { message: "M-20", actions: ["keep-copy"] },
  });
  assertEquals(store.loads, ["guide.adoc"]);
  assertEquals(session.openDocument?.path, "guide.adoc");
  assertEquals(session.isReadOnly, false);
});

Deno.test("REQ-024, REQ-112: a successful save deletes the text and the file draft", async () => {
  const { session, fileDrafts, textDrafts } = await opened();
  assert(await session.addFile(file("x")));
  assert((await session.save())?.ok);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(textDrafts.drafts.size, 0);
  assertEquals(fileDrafts.files.size, 0);
});

Deno.test("REQ-024, REQ-112: discarding an offered draft deletes its files too", async () => {
  const { session, fileDrafts, textDrafts } = await opened();
  assert(await session.addFile(file("x")));
  const store = new FakeStore();
  store.files.set("guide.adoc", SOURCE);
  const later = new Session(store, undefined, textDrafts, () => {}, fileDrafts);
  await later.start("tok", "guide.adoc");
  later.discardDraft();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(textDrafts.drafts.size, 0);
  assertEquals(fileDrafts.files.size, 0);
  assertEquals(later.files, []);
});

Deno.test("REQ-112: a draft whose text equals the document but keeps files is still offered", async () => {
  const textDrafts = new MemoryDrafts();
  const fileDrafts = new MemoryDraftFiles();
  textDrafts.save("docs", "guide.adoc", {
    baseRevision: REVISION,
    content: SOURCE,
    files: [{ path: "images/x.png", size: 3 }],
  });
  await fileDrafts.put("docs", "guide.adoc", [file("x")]);
  const store = new FakeStore();
  store.files.set("guide.adoc", SOURCE);
  const session = new Session(store, undefined, textDrafts, () => {}, fileDrafts);
  const view = await session.start("tok", "guide.adoc");
  assertEquals(view.kind === "document" && view.notice?.message, "M-13");
});

Deno.test("Fagan F-04: a text draft that is refused keeps the files of the earlier draft", async () => {
  const { text, files, drafts } = unit();
  assert(
    await drafts.store("p", "a.adoc", {
      baseRevision: REVISION,
      content: SOURCE,
      files: [file("x")],
    }),
  );
  text.refusing = true;
  assertEquals(
    await drafts.store("p", "a.adoc", { baseRevision: REVISION, content: EDITED, files: [] }),
    false,
  );
  await drafts.settled();
  // The earlier draft still lists its file, and the file is still there.
  assertEquals(await drafts.filesOf("p", "a.adoc", text.load("p", "a.adoc")!), [file("x")]);
  assertEquals(files.files.size, 1);
});
