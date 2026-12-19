// UC-01 steps 6 to 9, SM-01, REQ-011, REQ-015 to REQ-017: the Session's save flow (fake store).
import { assert, assertEquals } from "@std/assert";
import { Session } from "../src/session.ts";
import { FakeStore } from "./fake-store.ts";
import { para, textEdits } from "./runs.ts";

const SOURCE = "= Guide\n\nOld text.\n";

async function opened() {
  const store = new FakeStore();
  store.files.set("guide.adoc", SOURCE);
  const session = new Session(store);
  await session.start("tok", "guide.adoc");
  return { store, session };
}

Deno.test("save-wiki-mode.feature: Save is disabled without changes (REQ-011)", async () => {
  const { store, session } = await opened();
  assertEquals(await session.save(), null);
  assertEquals(store.saves, []);
});

Deno.test("REQ-016: a successful save sends the written-back source and makes it the new base", async () => {
  const { store, session } = await opened();
  session.edit(textEdits([[1, "New *text*."]]));
  const view = await session.save();
  assertEquals(store.saves, [{
    path: "guide.adoc",
    baseRevision: "sha256:" + "0".repeat(64),
    content: "= Guide\n\nNew ++*text*.++\n",
  }]);
  assertEquals(view, {
    ok: true,
    blocks: [{ type: "title", id: 0, text: "Guide", attached: true }, para(1, "New *text*.")],
    kept: true,
  });
  assert(!session.isDirty);
  assertEquals(session.openDocument!.revision, "sha256:" + "1".repeat(64));
  session.edit(textEdits([[1, "Newer."]]));
  await session.save();
  assertEquals(store.saves[1].baseRevision, "sha256:" + "1".repeat(64));
});

Deno.test("save-wiki-mode.feature: Text is read-only while saving (REQ-015)", async () => {
  const { store, session } = await opened();
  let release!: () => void;
  store.saveGate = new Promise((r) => (release = r));
  session.edit(textEdits([[1, "Changed."]]));
  const saving = session.save();
  assert(session.isReadOnly);
  assertEquals(await session.save(), null);
  release();
  assert((await saving)!.ok);
  assert(!session.isReadOnly);
});

Deno.test("REQ-017, SPEC-07: failed saves keep the text and show the mapped notice", async (t) => {
  const cases = [
    ["not-ready", "M-10", [], false],
    ["unreachable", "M-08", [], false],
    ["failed", "M-09", [], false],
    ["too-large", "M-12", [], false],
    ["conflict", "M-07", ["keep-copy", "load-latest", "hand-over"], true],
    ["rejected", "M-03", ["keep-copy"], true],
    ["not-found", "M-02", ["keep-copy"], true],
  ] as const;
  for (const [reason, message, actions, readOnly] of cases) {
    await t.step(reason, async () => {
      const { store, session } = await opened();
      store.saveOutcome = { ok: false, reason };
      session.edit(textEdits([[1, "Changed."]]));
      assertEquals(await session.save(), { ok: false, notice: { message, actions: [...actions] } });
      assert(session.isDirty);
      assertEquals(session.copy()!.content, "= Guide\n\nChanged.\n");
      // SM-01, SPEC-08: a conflict or a refused save keeps the text read-only; other failures do not.
      assertEquals(session.isReadOnly, readOnly);
    });
  }
});

Deno.test("SM-01: opening the document again leaves the conflict", async () => {
  const { store, session } = await opened();
  store.saveOutcome = { ok: false, reason: "conflict" };
  session.edit(textEdits([[1, "Changed."]]));
  await session.save();
  await session.open("guide.adoc");
  assert(!session.isReadOnly);
});

Deno.test("REQ-015, Fagan F-01: input arriving while saving is ignored, never marked as saved", async () => {
  const { store, session } = await opened();
  let release!: () => void;
  store.saveGate = new Promise((r) => (release = r));
  session.edit(textEdits([[1, "Sent text."]]));
  const saving = session.save();
  assertEquals(session.edit(textEdits([[1, "Sent text. Late"]])).dirty, true);
  release();
  const view = await saving;
  assert(view!.ok);
  assertEquals(store.saves[0].content, "= Guide\n\nSent text.\n");
  assertEquals(session.openDocument!.source, "= Guide\n\nSent text.\n");
  assertEquals(session.openDocument!.written, "= Guide\n\nSent text.\n");
  assert(!session.isDirty);
});
