// UC-14 3b: a publish that meets changes of others merges them into the open draft (BR-70), saves
// the merged draft with `mergedWith` (BR-113), and offers the choice of UC-11 for conflicts.
import { assert, assertEquals } from "@std/assert";
import type { ChangedDocument, ListedDraft } from "../src/document-store.ts";
import { sha256Revision } from "../src/model/merge.ts";
import { Session } from "../src/session.ts";
import { FakeStore } from "./fake-store.ts";
import { textEdits } from "./runs.ts";

const BASE = "= Guide\n\nFirst paragraph.\n\nSecond paragraph.\n";
const DRAFTED = "= Guide\n\nFirst paragraph, by the writer.\n\nSecond paragraph.\n";
const THEIRS = "= Guide\n\nFirst paragraph.\n\nSecond paragraph, by a colleague.\n";
const MERGED = "= Guide\n\nFirst paragraph, by the writer.\n\nSecond paragraph, by a colleague.\n";
const OVERLAP = "= Guide\n\nFirst paragraph, by a colleague.\n\nSecond paragraph.\n";
const REV = "sha256:" + "a".repeat(64);
const TIP = "c".repeat(40);
const GIT = {
  ok: true,
  projectName: "docs",
  mode: "git",
  git: { branch: "main", upstream: "origin/main", publish: "possible", workingCopy: "ready" },
} as const;

const GUIDE: ListedDraft = {
  kind: "document",
  path: "guide.adoc",
  state: "saved",
  revision: REV,
  branch: "main",
  pictures: [],
  unused: false,
};

async function changed(
  theirs: string | null,
  path = "guide.adoc",
  base = BASE,
): Promise<ChangedDocument> {
  const doc: ChangedDocument = {
    path,
    base: { content: base, revision: await sha256Revision(base) },
  };
  if (theirs === null) return doc;
  return {
    ...doc,
    latest: { content: theirs, revision: await sha256Revision(theirs), commit: TIP },
  };
}

/** The open draft of guide.adoc and a publish that answers CHANGED_BY_OTHERS for it. */
async function publishMeets(theirs: string | null, drafted = DRAFTED, base = BASE) {
  const store = new FakeStore();
  store.connection = GIT;
  store.files.set("guide.adoc", drafted);
  store.draftMarks.set("guide.adoc", "saved");
  store.draftList = [GUIDE];
  const session = new Session(store, undefined, undefined, () => {});
  await session.start("tok", "guide.adoc");
  store.publishResults = [{
    kind: "changed-by-others",
    documents: [await changed(theirs, "guide.adoc", base)],
    more: false,
  }];
  const view = await session.publish([GUIDE], "Explain the setup");
  return { store, session, view };
}

Deno.test("BR-70, BR-113: a clean merge is saved at once with mergedWith and shows M-14", async () => {
  const { store, session, view } = await publishMeets(THEIRS);
  assertEquals(view.changed?.map((d) => d.path), ["guide.adoc"]);
  const outcome = await session.mergeForPublish(view.changed![0]);
  assert(outcome.ok, JSON.stringify(outcome));
  assertEquals(outcome.notice?.message, "M-14");
  assertEquals(store.saves.at(-1), {
    path: "guide.adoc",
    baseRevision: "sha256:" + "0".repeat(64),
    content: MERGED,
    mergedWith: TIP,
  });
  assertEquals(session.openDocument?.source, MERGED);
  assertEquals(session.isDirty, false);
});

Deno.test("BR-70, UC-11: overlapping changes offer the choice; the chosen text is saved with mergedWith", async () => {
  const { store, session, view } = await publishMeets(OVERLAP);
  const saves = store.saves.length;
  const outcome = await session.mergeForPublish(view.changed![0]);
  assert(!outcome.ok && outcome.conflicts !== undefined, JSON.stringify(outcome));
  assertEquals(outcome.notice.message, "M-24");
  assertEquals(store.saves.length, saves);
  const chosen = await session.chooseVersions(["theirs"]);
  assert(chosen?.ok, JSON.stringify(chosen));
  assertEquals(chosen.notice?.message, "M-14");
  assertEquals(store.saves.at(-1)?.content, OVERLAP);
  assertEquals(store.saves.at(-1)?.mergedWith, TIP);
});

Deno.test("BR-113: keeping every own version still saves with mergedWith", async () => {
  const { store, session, view } = await publishMeets(OVERLAP);
  await session.mergeForPublish(view.changed![0]);
  const chosen = await session.chooseVersions(["ours"]);
  assert(chosen?.ok);
  assertEquals(store.saves.at(-1)?.content, DRAFTED);
  assertEquals(store.saves.at(-1)?.mergedWith, TIP);
});

Deno.test("BR-70: the choice merges on the answer's base, so the colleague's other change stays", async () => {
  // A third paragraph, far from the writer's changes; the writer also added a paragraph, so the
  // draft's lines no longer match the base's.
  const base = `${BASE}\nThird paragraph.\n`;
  const drafted =
    "= Guide\n\nIntro.\n\nFirst paragraph, by the writer.\n\nSecond paragraph.\n\nThird paragraph.\n";
  const theirs =
    "= Guide\n\nFirst paragraph, by a colleague.\n\nSecond paragraph.\n\nThird, by a colleague.\n";
  const { store, session, view } = await publishMeets(theirs, drafted, base);
  const outcome = await session.mergeForPublish(view.changed![0]);
  assert(!outcome.ok && outcome.conflicts?.length === 1, JSON.stringify(outcome));
  const chosen = await session.chooseVersions(["ours"]);
  assert(chosen?.ok, JSON.stringify(chosen));
  assertEquals(
    store.saves.at(-1)?.content,
    "= Guide\n\nIntro.\n\nFirst paragraph, by the writer.\n\nSecond paragraph.\n\nThird, by a colleague.\n",
  );
});

Deno.test("UC-11 3a: cancelling the choice saves nothing and leaves the draft editable", async () => {
  const { store, session, view } = await publishMeets(OVERLAP);
  const saves = store.saves.length;
  await session.mergeForPublish(view.changed![0]);
  const cancelled = session.cancelChoice();
  assert(cancelled !== null && !cancelled.ok);
  assertEquals(cancelled.notice.message, "M-07");
  assertEquals(store.saves.length, saves);
  assertEquals(session.isReadOnly, false);
  assertEquals(session.openDocument?.source, DRAFTED);
});

Deno.test("SUC-16 step 5: a document without a latest version shows M-07 and saves nothing", async () => {
  const { store, session, view } = await publishMeets(null);
  const saves = store.saves.length;
  const outcome = await session.mergeForPublish(view.changed![0]);
  assert(!outcome.ok);
  assertEquals(outcome.notice.message, "M-07");
  assertEquals(store.saves.length, saves);
  assertEquals(session.isReadOnly, false);
});

Deno.test("BR-70: only the open document is merged; a failed save keeps the draft", async () => {
  const { store, session, view } = await publishMeets(THEIRS);
  const other = await session.mergeForPublish(await changed(THEIRS, "intro.adoc"));
  assert(!other.ok);
  assertEquals(other.notice.message, "M-09");
  store.saveOutcome = { ok: false, reason: "unreachable" };
  const failed = await session.mergeForPublish(view.changed![0]);
  assert(!failed.ok);
  assertEquals(failed.notice.message, "M-08");
  assertEquals(session.openDocument?.source, DRAFTED);
  assertEquals(session.isReadOnly, false);
});

Deno.test("BR-70, REQ-074: the text is read-only while the publish merge runs", async () => {
  for (const theirs of [THEIRS, OVERLAP]) {
    const { store, session, view } = await publishMeets(theirs);
    const merging = session.mergeForPublish(view.changed![0]);
    assert(session.isReadOnly);
    session.edit(textEdits([[0, "Typed while merging."]]));
    const outcome = await merging;
    if (theirs === THEIRS) {
      assert(outcome.ok, JSON.stringify(outcome));
      assertEquals(store.saves.at(-1)?.content, MERGED);
      assertEquals(session.openDocument!.written, MERGED);
    } else {
      assertEquals(outcome.notice?.message, "M-24");
      await session.chooseVersions(["ours"]);
      assertEquals(store.saves.at(-1)?.content, DRAFTED);
    }
    assert(!session.isDirty);
  }
});
