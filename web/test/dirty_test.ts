// UC-01 steps 4-5 and 4e, REQ-010, REQ-012: the Session tracks which paragraphs differ from the loaded text.
import { assert, assertEquals } from "@std/assert";
import { Session } from "../src/session.ts";
import { FakeStore } from "./fake-store.ts";
import { textEdits, textRuns } from "./runs.ts";

async function opened() {
  const store = new FakeStore();
  store.files.set("index.adoc", "First paragraph.\n\n----\ncode\n----\n\nSecond paragraph.\n");
  const session = new Session(store);
  await session.start("tok", "index.adoc");
  return session;
}

Deno.test("REQ-010: a changed paragraph makes the document unsaved", async () => {
  const s = await opened();
  assertEquals(s.isDirty, false);
  assertEquals(
    s.edit(textEdits([[0, "First paragraph. More."], [2, "Second paragraph."]])).dirty,
    true,
  );
  assertEquals(s.isDirty, true);
  // Only the changed paragraph leaves the anchors (ADR-007).
  assertEquals(s.openDocument!.plan.regions.flat(), [
    { paragraph: 0, runs: textRuns("First paragraph. More.") },
  ]);
});

Deno.test("REQ-012: typing the loaded text back makes the document unchanged", async () => {
  const s = await opened();
  s.edit(textEdits([[0, "Changed."], [2, "Second paragraph."]]));
  assertEquals(s.edit(textEdits([[0, "First paragraph."], [2, "Second paragraph."]])).dirty, false);
  assertEquals(s.openDocument!.plan.regions.flat(), []);
});

Deno.test("round-trip.feature: Typing and reverting leaves the document unchanged", async () => {
  const s = await opened();
  assertEquals(s.edit(textEdits([[0, "First paragraph. again"]])).dirty, true);
  assertEquals(s.edit(textEdits([[0, "First paragraph."]])).dirty, false);
});

Deno.test("round-trip.feature: Whitespace between words is not content (REQ-012)", async () => {
  const s = await opened();
  assertEquals(s.edit(textEdits([[0, " First  paragraph. "]])).dirty, false);
  assertEquals(s.copy()!.content, "First paragraph.\n\n----\ncode\n----\n\nSecond paragraph.\n");
});

Deno.test("REQ-018: the copy is the written-back source, named like the document", async () => {
  const store = new FakeStore();
  store.files.set("docs/guide.adoc", "Old text.\n");
  const s = new Session(store);
  await s.start("tok", "docs/guide.adoc");
  s.edit(textEdits([[0, "New *text*."]]));
  assertEquals(s.copy(), { fileName: "guide.adoc", content: "New ++*text*.++\n" });
});

Deno.test("SM-01: opening another document starts clean", async () => {
  const s = await opened();
  s.edit(textEdits([[0, "Changed."]]));
  await s.open("index.adoc");
  assert(!s.isDirty);
});
