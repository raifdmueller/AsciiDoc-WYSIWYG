// UC-13, SUC-03-R3, SUC-13: the Session and the API Client with Git-mode drafts (BR-54, BR-58, BR-60, BR-61).
import { assertEquals } from "@std/assert";
import { ApiClient } from "../src/api-client.ts";
import { Session } from "../src/session.ts";
import { FakeStore } from "./fake-store.ts";
import { textEdits } from "./runs.ts";

const SOURCE = "= Guide\n\nFirst paragraph.\n";
const GIT = {
  ok: true,
  projectName: "docs",
  mode: "git",
  git: { branch: "main", upstream: "origin/main", publish: "possible", workingCopy: "ready" },
} as const;

async function opened(draft?: "none" | "saved" | "changed-outside") {
  const store = new FakeStore();
  store.connection = GIT;
  store.files.set("guide.adoc", SOURCE);
  if (draft !== undefined) store.draftMarks.set("guide.adoc", draft);
  const session = new Session(store);
  const view = await session.start("tok", "guide.adoc");
  return { store, session, view };
}

Deno.test("BR-58: a saved draft is marked; a file without a draft is not", async () => {
  assertEquals((await opened("saved")).session.isSavedDraft, true);
  assertEquals((await opened("none")).session.isSavedDraft, false);
  assertEquals((await opened()).session.isSavedDraft, false);
});

Deno.test("BR-60: a draft changed outside shows the file as it is, with M-37", async () => {
  const { view, session } = await opened("changed-outside");
  assertEquals(view.kind === "document" && view.notice, {
    message: "M-37",
    actions: ["discard-draft"],
  });
  assertEquals(session.isSavedDraft, false);
});

Deno.test("SM-04, M-37: a draft changed outside saves without changes and is a draft again", async () => {
  const { store, session } = await opened("changed-outside");
  assertEquals([session.isDirty, session.canSave], [false, true]);
  store.saveOutcome = { ok: true, revision: "sha256:" + "1".repeat(64), draft: "saved" };
  const outcome = await session.save();
  assertEquals(outcome?.ok && outcome.notice, { message: "M-36", actions: [] });
  assertEquals(store.saves.at(-1)?.content, SOURCE);
  assertEquals([session.isSavedDraft, session.canSave], [true, false]);
  assertEquals((await opened("saved")).session.canSave, false);
});

Deno.test("BR-61: a save that writes a draft shows M-36 and marks the document", async () => {
  const { store, session } = await opened("none");
  store.saveOutcome = { ok: true, revision: "sha256:" + "1".repeat(64), draft: "saved" };
  session.edit(textEdits([[1, "First paragraph. More."]]));
  const outcome = await session.save();
  assertEquals(outcome?.ok && outcome.notice, { message: "M-36", actions: [] });
  assertEquals(session.isSavedDraft, true);
  assertEquals(session.isDirty, false);
});

Deno.test("BR-54: a file with uncommitted changes keeps the text and shows M-47 with its name", async () => {
  const { store, session } = await opened("none");
  store.saveOutcome = { ok: false, reason: "not-clean" };
  session.edit(textEdits([[1, "First paragraph. More."]]));
  const outcome = await session.save();
  assertEquals(outcome?.ok === false && outcome.notice, {
    message: "M-47",
    actions: [],
    name: "guide.adoc",
  });
  assertEquals(session.isDirty, true);
  assertEquals(session.isSavedDraft, false);
});

const respond = (status: number, body: unknown): typeof fetch => () =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

Deno.test("SUC-13, SUC-03-R3: the API Client maps draft marks and DOCUMENT_NOT_CLEAN", async () => {
  const revision = "sha256:" + "2".repeat(64);
  const loaded = await new ApiClient(
    "tok",
    respond(200, { path: "g.adoc", content: "x", revision, draft: "changed-outside" }),
  ).load("g.adoc");
  assertEquals(loaded.ok && loaded.document.draft, "changed-outside");
  const unknown = await new ApiClient(
    "tok",
    respond(200, { path: "g.adoc", content: "x", revision, draft: "weird" }),
  ).load("g.adoc");
  assertEquals(unknown.ok && unknown.document.draft, undefined);
  const saved = await new ApiClient(
    "tok",
    respond(200, { revision, unchanged: false, draft: "saved" }),
  )
    .save("g.adoc", revision, "y");
  assertEquals(saved, { ok: true, revision, draft: "saved" });
  const refused = await new ApiClient(
    "tok",
    respond(409, { code: "DOCUMENT_NOT_CLEAN", message: "document not saved" }),
  ).save("g.adoc", revision, "y");
  assertEquals(refused, { ok: false, reason: "not-clean" });
});
