// UC-01 2e and 8a, REQ-019, REQ-021 to REQ-024: drafts and conflicts in the Session (in-memory fakes).
import { assert, assertEquals } from "@std/assert";
import type { UnsavedChanges } from "../src/unsaved-changes-port.ts";
import { Session } from "../src/session.ts";
import { FakeStore } from "./fake-store.ts";
import { MemoryUnsavedChanges } from "./memory-unsaved-changes.ts";
import { para, textEdits } from "./runs.ts";

const SOURCE = "= Guide\n\nFirst paragraph.\n";
const REVISION = "sha256:" + "0".repeat(64);
const OLDER = "sha256:" + "9".repeat(64);

/** Lets the draft writes queued so far end. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Runs scheduled draft writes on demand, so the test controls time. */
class Clock {
  tasks: (() => void)[] = [];
  schedule = (task: () => void) => void this.tasks.push(task);
  run() {
    const tasks = this.tasks.splice(0);
    tasks.forEach((task) => task());
  }
}

async function opened(draft?: UnsavedChanges) {
  const store = new FakeStore();
  store.files.set("guide.adoc", SOURCE);
  const drafts = new MemoryUnsavedChanges();
  if (draft) drafts.seed("docs", "guide.adoc", draft);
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
    baseText: SOURCE, // BR-79
  });
});

Deno.test("REQ-021: undoing every change deletes the draft", async () => {
  const { drafts, clock, session } = await opened();
  session.edit(textEdits([[1, "Other."]]));
  clock.run();
  session.edit(textEdits([[1, "First paragraph."]]));
  clock.run();
  await tick(); // the delete waits for the write before it (#83)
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
    baseText: SOURCE,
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
