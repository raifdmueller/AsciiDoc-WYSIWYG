// UC-14: the Session publishes the chosen drafts (SUC-16), locks Save and Discard meanwhile while the
// text stays editable (BR-75, BR-118), and reloads the open document afterwards (BR-117).
import { assert, assertEquals } from "@std/assert";
import type { ListedDraft, PublishOutcome } from "../src/document-store.ts";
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

const DAY = new Date(2026, 11, 19, 10, 0);
const NEW = "asciidoc-editor/2026-12-19-guide";

/** A publish of guide.adoc and intro.adoc that the remote refused (UC-14 5a). */
async function refused() {
  const opened_ = await opened();
  opened_.store.publishResults.push({ kind: "refused", reason: "protected branch hook declined" });
  const view = await opened_.session.publish([GUIDE, INTRO], "Explain");
  assertEquals(view.notice.actions, ["new-branch", "cancel"]);
  return opened_;
}

Deno.test("BR-116, D-R3-4: after a refusal the editor proposes a dated name from the first document", async () => {
  const { session } = await refused();
  assertEquals(session.newBranchName(DAY), NEW);
  session.cancelNewBranch();
  assertEquals(session.newBranchName(DAY), null);
});

Deno.test("UC-14 5a, BR-72, BR-117: the refused drafts go to the new branch; the note follows", async () => {
  const { store, session } = await refused();
  store.publishResults.push({
    kind: "published",
    commit: "0123456789abcdef",
    branch: NEW,
    adopted: false,
    remote: "github.com/acme/docs.git",
  });
  store.beforePublish = () => {
    store.files.set("guide.adoc", PUBLISHED);
    return Promise.resolve();
  };
  const view = await session.publishToNewBranch(NEW, DAY);
  assertEquals(store.publishes.at(-1), {
    paths: ["guide.adoc", "intro.adoc"],
    message: "Explain",
    branch: NEW,
  });
  assertEquals(view.notice.message, "M-40");
  assertEquals(view.banner, undefined);
  assertEquals(
    view.note,
    `Hello, the branch I usually publish to is protected, so my changes to guide.adoc, intro.adoc are on branch ${NEW} of github.com/acme/docs.git, commit 0123456.\n` +
      "Please merge this branch or tell me what to change.\n",
  );
  assertEquals(session.openDocument?.source, PUBLISHED);
  // The refusal is done: no second publish to a new branch from it.
  assertEquals(session.newBranchName(DAY), null);
  assertEquals((await session.publishToNewBranch(NEW, DAY)).notice.message, "M-09");
});

Deno.test("BR-50, D2 of #134: a taken name keeps M-41 and proposes the next number", async () => {
  const { store, session } = await refused();
  store.publishResults.push({ kind: "branch-taken" }, { kind: "branch-taken" });
  let view = await session.publishToNewBranch(NEW, DAY);
  assertEquals(view.taken, { branch: NEW, next: `${NEW}-2` });
  assertEquals(view.notice, {
    message: "M-41",
    actions: ["new-branch", "cancel"],
    values: { branch: "main", reason: "protected branch hook declined" },
  });
  view = await session.publishToNewBranch("asciidoc-editor/mine", DAY);
  assertEquals(view.taken, { branch: "asciidoc-editor/mine", next: `${NEW}-3` });
  assertEquals(view.note, undefined);
});

Deno.test("#134 review A-01: a publish that pushed nothing new shows no note for a developer", async () => {
  const { store, session } = await refused();
  // BR-97: the upstream already held every change, so the backend answers for the upstream.
  store.publishResults.push({
    kind: "published",
    commit: "0123456789",
    branch: "main",
    adopted: true,
  });
  const view = await session.publishToNewBranch(NEW, DAY);
  assertEquals(view.note, undefined);
  assertEquals(view.notice.message, "M-40");
  assertEquals(view.notice.values?.branch, "main");
});

Deno.test("UC-14 5a: a remote that refuses the new branch too names it in M-41", async () => {
  const { store, session } = await refused();
  store.publishResults.push({ kind: "refused", reason: "no new branches" });
  const view = await session.publishToNewBranch(NEW, DAY);
  assertEquals(view.notice.values, { branch: NEW, reason: "no new branches" });
  assertEquals(view.notice.actions, ["new-branch", "cancel"]);
  assertEquals(session.newBranchName(DAY), `${NEW}-2`);
});

Deno.test("UC-14 5a: any other outcome ends the refusal with its own message", async () => {
  const { store, session } = await refused();
  store.publishResults.push({ kind: "unreachable" });
  const view = await session.publishToNewBranch(NEW, DAY);
  assertEquals(view.notice.message, "M-08");
  assertEquals(session.newBranchName(DAY), null);
});

Deno.test("UC-14 5a: a publish that is not refused leaves nothing to publish to a new branch", async () => {
  const { session } = await opened();
  await session.publish([GUIDE], "Explain");
  assertEquals(session.newBranchName(DAY), null);
});

Deno.test("BR-75: a publish to a new branch locks Save like every publish", async () => {
  const { store, session } = await refused();
  const release = hold(store);
  const pending = session.publishToNewBranch(NEW, DAY);
  assert(session.isPublishing);
  assertEquals(session.canSave, false);
  release();
  await pending;
  assertEquals(session.isPublishing, false);
});

/** The revision FakeStore loads every document with. */
const LOADED = "sha256:" + "0".repeat(64);
const COMMIT = "c".repeat(40);
const BEHIND = {
  kind: "published",
  commit: COMMIT,
  branch: "main",
  adopted: false,
  reason: "behind",
} as const;

/** A publish of `chosen` answering `outcome`, while the writer types in guide.adoc (BR-118). */
async function typedDuring(outcome: PublishOutcome, chosen: ListedDraft[]) {
  const opened_ = await opened();
  const { store, session } = opened_;
  store.publishResults.push(outcome);
  const release = hold(store);
  const pending = session.publish(chosen, "Explain");
  assert(session.edit(textEdits([[1, "First paragraph. More. Typed."]])).accepted);
  release();
  assertEquals((await pending).reloaded, undefined);
  return opened_;
}

Deno.test("BR-134, UC-14 5b: after a publish the clone did not take over, the next save builds on the published commit", async () => {
  const { store, session } = await typedDuring(BEHIND, [entry("guide.adoc", { revision: LOADED })]);
  assert((await session.save())?.ok);
  assertEquals(store.saves.at(-1), {
    path: "guide.adoc",
    baseRevision: LOADED,
    content: "= Guide\n\nFirst paragraph. More. Typed.\n",
    mergedWith: COMMIT,
  });
  // Once saved, the draft has its own base: later saves send no commit.
  assert(session.edit(textEdits([[1, "First paragraph. More. Typed. Again."]])).accepted);
  assert((await session.save())?.ok);
  assertEquals(store.saves.at(-1)?.mergedWith, undefined);
});

Deno.test("BR-134: only a publish of the open text on the upstream gives the next save a commit", async () => {
  const cases: [string, PublishOutcome, ListedDraft[]][] = [
    ["adopted", { ...BEHIND, adopted: true, reason: undefined }, [
      entry("guide.adoc", { revision: LOADED }),
    ]],
    ["new branch", { ...BEHIND, reason: undefined, remote: "h/p" }, [
      entry("guide.adoc", { revision: LOADED }),
    ]],
    ["other document", BEHIND, [entry("intro.adoc", { revision: LOADED })]],
    ["other text", BEHIND, [entry("guide.adoc")]],
  ];
  for (const [name, outcome, chosen] of cases) {
    const { store, session } = await typedDuring(outcome, chosen);
    assert((await session.save())?.ok, name);
    assertEquals(store.saves.at(-1)?.mergedWith, undefined, name);
  }
});

Deno.test("BR-134: a save the backend refuses with the commit is sent without it next time", async () => {
  const { store, session } = await typedDuring(BEHIND, [entry("guide.adoc", { revision: LOADED })]);
  store.saveOutcome = { ok: false, reason: "failed" };
  assertEquals((await session.save())?.notice?.message, "M-09");
  assertEquals(store.saves.at(-1)?.mergedWith, COMMIT);
  store.saveOutcome = { ok: true, revision: "sha256:" + "1".repeat(64) };
  assert((await session.save())?.ok);
  assertEquals(store.saves.at(-1)?.mergedWith, undefined);
});

Deno.test("BR-134, BR-117: a document reloaded after the publish starts from the file, without a commit", async () => {
  const { store, session } = await opened();
  store.publishResults.push(BEHIND);
  const view = await session.publish([entry("guide.adoc", { revision: LOADED })], "Explain");
  assertEquals(view.reloaded?.kind, "document");
  assert(session.edit(textEdits([[1, "First paragraph. More. Later."]])).accepted);
  assert((await session.save())?.ok);
  assertEquals(store.saves.at(-1)?.mergedWith, undefined);
});
