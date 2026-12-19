// UC-13 5, 6a, 6c; SUC-14, SUC-15: the Session lists and discards Git-mode drafts
// (BR-59, BR-65, BR-87, BR-98, BR-105, BR-106, BR-133).
import { assertEquals } from "@std/assert";
import type { ListedDraft } from "../src/document-store.ts";
import { Session } from "../src/session.ts";
import { FakeStore } from "./fake-store.ts";
import { textEdits } from "./runs.ts";

const SOURCE = "= Guide\n\nFirst paragraph.\n";
const DRAFTED = "= Guide\n\nFirst paragraph. More.\n";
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

const GUIDE = entry("guide.adoc", { pictures: ["images/new.png"] });
const USED = entry("images/new.png", { kind: "picture" });
const UNUSED = entry("images/old.png", { kind: "picture", unused: true });

async function opened(mode: "git" | "wiki" = "git") {
  const store = new FakeStore();
  if (mode === "git") store.connection = GIT;
  store.files.set("guide.adoc", DRAFTED);
  store.files.set("intro.adoc", SOURCE);
  store.branchVersions.set("guide.adoc", SOURCE);
  store.draftMarks.set("guide.adoc", "saved");
  store.draftList = [GUIDE, USED, UNUSED];
  const session = new Session(store);
  await session.start("tok", "guide.adoc");
  return { store, session };
}

Deno.test("BR-59, BR-87: the list shows documents, and pictures only when unused", async () => {
  const { session } = await opened();
  assertEquals(await session.draftList(), {
    ok: true,
    documents: [GUIDE],
    unusedPictures: [UNUSED],
  });
});

Deno.test("BR-133: a list that cannot be loaded shows M-01, M-03 or M-49", async () => {
  const { store, session } = await opened();
  for (
    const [reason, message] of [
      ["unreachable", "M-01"],
      ["rejected", "M-03"],
      ["failed", "M-49"],
    ] as const
  ) {
    store.draftsFailure = reason;
    assertEquals(await session.draftList(), { ok: false, message });
  }
});

Deno.test("BR-92: Wiki mode asks for no draft list and discards nothing", async () => {
  const { store, session } = await opened("wiki");
  assertEquals((await session.draftList()).ok, false);
  assertEquals((await session.discardEntry(GUIDE)).kind, "failed");
  assertEquals(store.discards, []);
  const list = await session.documents();
  assertEquals(list.ok && [...list.gitDrafts], []);
});

Deno.test("BR-98: the tree learns which documents have a Git-mode draft", async () => {
  const { store, session } = await opened();
  const list = await session.documents();
  assertEquals(list.ok && [...list.gitDrafts], ["guide.adoc"]);
  store.draftsFailure = "failed";
  const without = await session.documents();
  assertEquals(without.ok && [...without.gitDrafts], []);
});

Deno.test("BR-65, BR-105: discarding the open draft sends the listed revision and reloads it", async () => {
  const { store, session } = await opened();
  assertEquals(session.isSavedDraft, true);
  const view = await session.discardEntry(GUIDE);
  assertEquals(store.discards, [{ path: "guide.adoc", revision: REV }]);
  assertEquals(view.kind, "discarded");
  if (view.kind !== "discarded") return;
  assertEquals(view.list, { ok: true, documents: [], unusedPictures: [UNUSED] });
  assertEquals(view.reloaded?.kind === "document" && view.reloaded.path, "guide.adoc");
  assertEquals(session.openDocument?.source, SOURCE);
  assertEquals(session.isSavedDraft, false);
});

Deno.test("BR-105: unsaved changes are kept; the open document is not reloaded", async () => {
  const { store, session } = await opened();
  session.edit(textEdits([[1, "First paragraph. More. Even more."]]));
  const loads = store.loads.length;
  const view = await session.discardEntry(GUIDE);
  assertEquals(view.kind === "discarded" && view.reloaded, undefined);
  assertEquals(store.loads.length, loads);
  assertEquals(session.isDirty, true);
  assertEquals(session.isSavedDraft, false);
});

Deno.test("BR-105: discarding another document's draft leaves the open one alone", async () => {
  const { store, session } = await opened();
  store.draftList.push(entry("intro.adoc"));
  const loads = store.loads.length;
  const view = await session.discardEntry(entry("intro.adoc"));
  assertEquals(view.kind === "discarded" && view.reloaded, undefined);
  assertEquals(store.loads.length, loads);
  assertEquals(session.isSavedDraft, true);
});

Deno.test("UC-13 6c: an unused picture is discarded without reloading the document", async () => {
  const { store, session } = await opened();
  const loads = store.loads.length;
  const view = await session.discardEntry(UNUSED);
  assertEquals(view.kind === "discarded" && view.list, {
    ok: true,
    documents: [GUIDE],
    unusedPictures: [],
  });
  assertEquals(store.loads.length, loads);
});

Deno.test("BR-106: a stale list is reloaded and nothing else changes", async () => {
  const { store, session } = await opened();
  store.discardFailure = "stale";
  const view = await session.discardEntry(GUIDE);
  assertEquals(view, {
    kind: "stale",
    list: { ok: true, documents: [GUIDE], unusedPictures: [UNUSED] },
  });
  assertEquals(session.isSavedDraft, true);
  assertEquals(session.openDocument?.source, DRAFTED);
});

Deno.test("BR-133: a discard that fails shows M-49, M-01 or M-03 and keeps everything", async () => {
  for (
    const [reason, message] of [
      ["failed", "M-49"],
      ["busy", "M-49"],
      ["unreachable", "M-01"],
      ["rejected", "M-03"],
    ] as const
  ) {
    const { store, session } = await opened();
    store.discardFailure = reason;
    assertEquals(await session.discardEntry(GUIDE), { kind: "failed", message });
    assertEquals(session.isSavedDraft, true);
  }
});

Deno.test("BR-105: a missing file is not reloaded after its draft is discarded", async () => {
  const { store, session } = await opened();
  const missing = { ...GUIDE, state: "missing" as const };
  store.draftList = [missing];
  const loads = store.loads.length;
  const view = await session.discardEntry(missing);
  assertEquals(view.kind === "discarded" && view.reloaded, undefined);
  assertEquals(store.loads.length, loads);
  assertEquals(session.isSavedDraft, false);
});
