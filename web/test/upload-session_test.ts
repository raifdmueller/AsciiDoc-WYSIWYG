// UC-09 7 and 8, SM-03, REQ-109 to REQ-113, REQ-129, BR-38, BR-42: the Session names, checks, keeps
// and sends new pictures, and renames one whose name was taken meanwhile.
import { assert, assertEquals } from "@std/assert";
import type { SequenceItem } from "../src/model/document.ts";
import { type Outcome, Session, type Upload } from "../src/session.ts";
import type { MessageId } from "../src/messages.ts";
import { FakeStore } from "./fake-store.ts";
import { MemoryDraftFiles } from "./memory-draft-files.ts";
import { MemoryDrafts } from "./memory-drafts.ts";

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
const SOURCE = "= Guide\n\nFirst paragraph.\n";

async function opened(
  options: { source?: string; fileDrafts?: MemoryDraftFiles; textDrafts?: MemoryDrafts } = {},
) {
  const store = new FakeStore();
  store.files.set("docs/guide.adoc", options.source ?? SOURCE);
  const session = new Session(
    store,
    undefined,
    options.textDrafts ?? new MemoryDrafts(),
    () => {},
    options.fileDrafts ?? new MemoryDraftFiles(),
  );
  await session.start("tok", "docs/guide.adoc");
  return { store, session };
}

/** The editor inserts a block image for `target` at the end of the document. */
function insert(session: Session, target: string, key = 900) {
  const doc = session.openDocument!;
  const item: SequenceItem = { image: key, target, description: null, title: null };
  assert(session.edit([...doc.shown, item]).accepted);
}

/** The editor removes every block image. */
function removeImages(session: Session) {
  const shown = session.openDocument!.shown.filter((item) => !("image" in item));
  assert(session.edit(shown).accepted);
}

const ok = (upload: Upload) => {
  assert(upload.ok, JSON.stringify(upload));
  return upload;
};

Deno.test("REQ-110, VR-18, VR-23: an upload is named, checked with the backend and kept", async () => {
  const { store, session } = await opened();
  const upload = ok(await session.upload({ name: "Screen Shot 1.PNG", bytes: PNG }, new Set()));
  assertEquals(upload, {
    ok: true,
    path: "docs/images/screen-shot-1.png",
    target: "screen-shot-1.png",
    renamed: false,
  });
  assertEquals(store.checked, ["docs/images/screen-shot-1.png"]);
  assertEquals(session.files, [{ path: "docs/images/screen-shot-1.png", bytes: PNG }]);
});

Deno.test("REQ-110, BR-38: a taken name gets the next free number", async () => {
  const { store, session } = await opened();
  store.newFileAnswers.set("docs/images/new.png", "taken");
  // The project's list and the pending files count without asking, by the comparison key.
  const images = new Set(["docs/images/New-2.png"]);
  const first = ok(await session.upload({ name: "new.png", bytes: PNG }, images));
  assertEquals([first.path, first.renamed], ["docs/images/new-3.png", true]);
  const second = ok(await session.upload({ name: "new.png", bytes: PNG }, images));
  assertEquals(second.path, "docs/images/new-4.png");
  assertEquals(store.checked, [
    "docs/images/new.png",
    "docs/images/new-3.png",
    "docs/images/new.png",
    "docs/images/new-4.png",
  ]);
});

Deno.test("REQ-110: LFS, an unavailable folder and ten taken names refuse the upload", async () => {
  const cases: [string, "lfs" | "unavailable" | "invalid" | "taken", MessageId][] = [
    ["a.png", "lfs", "M-28"],
    ["b.png", "unavailable", "M-31"],
    ["c.png", "invalid", "M-31"],
  ];
  for (const [name, answer, message] of cases) {
    const { store, session } = await opened();
    store.newFileAnswers.set(`docs/images/${name}`, answer);
    assertEquals(await session.upload({ name, bytes: PNG }, new Set()), { ok: false, message });
    assertEquals(session.files, []);
  }
  const { store, session } = await opened();
  for (let n = 1; n <= 10; n++) {
    store.newFileAnswers.set(`docs/images/${n === 1 ? "d.png" : `d-${n}.png`}`, "taken");
  }
  assertEquals(await session.upload({ name: "d.png", bytes: PNG }, new Set()), {
    ok: false,
    message: "M-31",
  });
  assertEquals(store.checked.length, 10);
});

Deno.test("REQ-109, REQ-111: a refused file is never named or checked", async () => {
  const { store, session } = await opened();
  assertEquals(await session.upload({ name: "a.jpg", bytes: PNG }, new Set()), {
    ok: false,
    message: "M-25",
  });
  for (let i = 0; i < 20; i++) {
    ok(await session.upload({ name: `p${i}.png`, bytes: PNG }, new Set()));
  }
  const checked = store.checked.length;
  assertEquals(await session.upload({ name: "p.png", bytes: PNG }, new Set()), {
    ok: false,
    message: "M-32",
  });
  assertEquals(store.checked.length, checked);
});

Deno.test("REQ-129: a photo with a location gives hint M-30 and is kept unchanged", async () => {
  const { session } = await opened();
  const xmp = new TextEncoder().encode('<x:xmpmeta exif:GPSLatitude="1"/>');
  const bytes = new Uint8Array([...PNG, ...xmp]);
  const upload = ok(await session.upload({ name: "photo.png", bytes }, new Set()));
  assertEquals(upload.hint, "M-30");
  assertEquals(session.files[0].bytes, bytes);
});

Deno.test("REQ-112, BR-30: a file draft that cannot be stored is reported with the upload", async () => {
  const fileDrafts = new MemoryDraftFiles();
  fileDrafts.refusing = true;
  const { session } = await opened({ fileDrafts });
  const upload = ok(await session.upload({ name: "a.png", bytes: PNG }, new Set()));
  assertEquals(upload.draftLost, true);
});

Deno.test("REQ-105, VR-23: the target for a project file in the open document", async () => {
  const { session } = await opened({ source: "= Guide\n\nimage::images/old.png[]\n" });
  const images = new Set(["docs/images/old.png", "docs/images/logo.png", "images/top.png"]);
  assertEquals(session.targetFor("docs/images/logo.png", images), "images/logo.png");
  assertEquals(session.targetFor("images/top.png", images), "top.png");
});

Deno.test("REQ-113, BR-42: a save sends the new files the document names, once", async () => {
  const { store, session } = await opened();
  const upload = ok(await session.upload({ name: "new.png", bytes: PNG }, new Set()));
  insert(session, upload.target);
  assert((await session.save())?.ok);
  assertEquals(store.saves[0].files, [{ path: "docs/images/new.png", bytes: PNG }]);
  assertEquals(store.saves[0].content, "= Guide\n\nFirst paragraph.\n\nimage::new.png[]\n");
  // Undo and redo after the save bring the picture back; the stored file is not sent again.
  removeImages(session);
  assert((await session.save())?.ok);
  insert(session, upload.target, 901);
  assert((await session.save())?.ok);
  assertEquals(store.saves.map((s) => s.files?.length ?? 0), [1, 0, 0]);
  assertEquals(session.files.length, 1);
});

Deno.test("REQ-113: a file added and removed again is not sent", async () => {
  const { store, session } = await opened();
  const kept = ok(await session.upload({ name: "kept.png", bytes: PNG }, new Set()));
  const dropped = ok(await session.upload({ name: "dropped.png", bytes: PNG }, new Set()));
  insert(session, kept.target, 900);
  insert(session, dropped.target, 901);
  const shown = session.openDocument!.shown.filter(
    (item) => !("image" in item && item.target === dropped.target),
  );
  assert(session.edit(shown).accepted);
  assert((await session.save())?.ok);
  assertEquals(store.saves[0].files?.map((f) => f.path), ["docs/images/kept.png"]);
});

Deno.test("SM-03: a name taken meanwhile renames the file and its targets, with M-27", async () => {
  const { store, session } = await opened();
  const upload = ok(await session.upload({ name: "new.png", bytes: PNG }, new Set()));
  insert(session, upload.target);
  store.saveOutcome = { ok: false, reason: "name-taken", path: "docs/images/new.png" };
  store.newFileAnswers.set("docs/images/new-2.png", "taken");
  const outcome = await session.save() as Extract<Outcome, { ok: false }>;
  assertEquals(outcome, {
    ok: false,
    notice: { message: "M-27", actions: [], name: "new-3.png" },
    renamed: [{ target: "new.png", to: "new-3.png" }],
  });
  assertEquals(session.files.map((f) => f.path), ["docs/images/new-3.png"]);
  assert(session.isDirty);
  assert(!session.isReadOnly);
  // The editor changes the target; the next save sends the renamed file.
  const shown = session.openDocument!.shown.map((item) =>
    "image" in item ? { ...item, target: "new-3.png" } : item
  );
  assert(session.edit(shown).accepted);
  store.saveOutcome = { ok: true, revision: "sha256:" + "2".repeat(64) };
  assert((await session.save())?.ok);
  assertEquals(store.saves[1].files?.map((f) => f.path), ["docs/images/new-3.png"]);
});

Deno.test("SM-03, #100: the file and its references change in one step", async () => {
  const { store, session } = await opened();
  const upload = ok(await session.upload({ name: "new.png", bytes: PNG }, new Set()));
  insert(session, upload.target);
  store.saveOutcome = { ok: false, reason: "name-taken", path: "docs/images/new.png" };
  await session.save();
  // Without any edit of the editor, the text already names the renamed file.
  assert(session.openDocument!.written.includes("image::new-2.png[]"));
  store.saveOutcome = { ok: true, revision: "sha256:" + "2".repeat(64) };
  assert((await session.save())?.ok);
  assertEquals(store.saves[1].files?.map((f) => f.path), ["docs/images/new-2.png"]);
  assert(store.saves[1].content.includes("image::new-2.png[]"));
});

Deno.test("SM-03, #100: if the references cannot change, the file keeps its name: M-09", async () => {
  const { store, session } = await opened();
  const upload = ok(await session.upload({ name: "new.png", bytes: PNG }, new Set()));
  insert(session, upload.target);
  store.saveOutcome = { ok: false, reason: "name-taken", path: "docs/images/new.png" };
  // The written-back text refuses the change, e.g. because it does not read back (BR-17).
  session.edit = () => ({ accepted: false, dirty: true });
  const outcome = await session.save() as Extract<Outcome, { ok: false }>;
  assertEquals(outcome, { ok: false, notice: { message: "M-09", actions: [] } });
  assertEquals(session.files.map((f) => f.path), ["docs/images/new.png"]);
  assert(session.openDocument!.written.includes("image::new.png[]"));
  assert(session.isDirty);
});

Deno.test("#101, VR-23: after Load latest, a new picture goes to the folder the header names", async () => {
  const { store, session } = await opened();
  store.files.set("docs/guide.adoc", "= Guide\n:imagesdir: pics\n\nFirst paragraph.\n");
  assert((await session.loadLatest())?.ok);
  const upload = ok(await session.upload({ name: "new.png", bytes: PNG }, new Set()));
  assertEquals([upload.path, upload.target], ["docs/pics/new.png", "new.png"]);
});

Deno.test("SM-03: a taken numbered name goes on counting", async () => {
  const { store, session } = await opened();
  store.newFileAnswers.set("docs/images/new.png", "taken");
  const upload = ok(await session.upload({ name: "new.png", bytes: PNG }, new Set()));
  assertEquals(upload.path, "docs/images/new-2.png");
  insert(session, upload.target);
  store.saveOutcome = { ok: false, reason: "name-taken", path: "docs/images/new-2.png" };
  const outcome = await session.save() as Extract<Outcome, { ok: false }>;
  assertEquals(outcome.notice.name, "new-3.png");
  assertEquals(outcome.renamed, [{ target: "new-2.png", to: "new-3.png" }]);
});

Deno.test("SUC-11: refused new files show the message of their cause", async () => {
  const cases: [Parameters<typeof failing>[0], MessageId][] = [
    [{ ok: false, reason: "lfs" }, "M-28"],
    [{ ok: false, reason: "invalid-file", path: "docs/images/a.png", file: "content" }, "M-25"],
    [{ ok: false, reason: "invalid-file", path: "docs/images/a.png", file: "folder" }, "M-31"],
    [{ ok: false, reason: "invalid-file", path: "docs/images/a.png", file: "ignored" }, "M-31"],
    [{ ok: false, reason: "invalid-file", path: "docs/images/a.png", file: "attributes" }, "M-31"],
    [{ ok: false, reason: "invalid-file", file: "name" }, "M-09"],
  ];
  for (const [outcome, message] of cases) {
    const result = await failing(outcome);
    assertEquals(result, { ok: false, notice: { message, actions: [] } });
  }
});

async function failing(outcome: FakeStore["saveOutcome"]): Promise<Outcome | null> {
  const { store, session } = await opened();
  const upload = ok(await session.upload({ name: "a.png", bytes: PNG }, new Set()));
  insert(session, upload.target);
  store.saveOutcome = outcome;
  const result = await session.save();
  assert(session.isDirty && !session.isReadOnly);
  return result;
}

Deno.test("REQ-112, F-05: a draft that cannot be stored after an edit is reported at once", async () => {
  const textDrafts = new MemoryDrafts();
  textDrafts.refusing = true;
  const store = new FakeStore();
  store.files.set("docs/guide.adoc", SOURCE);
  const soon: (() => void)[] = [];
  const session = new Session(store, undefined, textDrafts, (task) => soon.push(task));
  await session.start("tok", "docs/guide.adoc");
  let lost = 0;
  session.onDraftLost = () => lost++;
  insert(session, "a.png");
  soon.shift()!();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(lost, 1);
});

Deno.test("REQ-112, REQ-113: a draft after a save keeps only the files no save stored", async () => {
  const fileDrafts = new MemoryDraftFiles();
  const { session } = await opened({ fileDrafts });
  const first = ok(await session.upload({ name: "first.png", bytes: PNG }, new Set()));
  insert(session, first.target);
  assert((await session.save())?.ok);
  ok(await session.upload({ name: "second.png", bytes: PNG }, new Set()));
  const stored = [...fileDrafts.files.values()];
  assertEquals(stored.map((files) => files.map((f) => f.path)), [["docs/images/second.png"]]);
});

Deno.test("REQ-123, BR-30: a draft that cannot be stored after a rename is reported (M-20)", async () => {
  const textDrafts = new MemoryDrafts();
  const { store, session } = await opened({ textDrafts });
  const upload = ok(await session.upload({ name: "new.png", bytes: PNG }, new Set()));
  insert(session, upload.target);
  store.saveOutcome = { ok: false, reason: "name-taken", path: "docs/images/new.png" };
  textDrafts.refusing = true;
  const outcome = await session.save() as Extract<Outcome, { ok: false }>;
  // The text lives only in the editor: M-20 instead of M-27; the targets are renamed all the same.
  assertEquals(outcome, {
    ok: false,
    notice: { message: "M-20", actions: ["keep-copy"] },
    renamed: [{ target: "new.png", to: "new-2.png" }],
  });
});
