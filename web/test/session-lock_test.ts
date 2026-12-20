// #172, REQ-015, SM-02: every request that locks the text takes the lock as it starts and frees it
// when it ends, also after a failure; the page hears both changes (onLockChange).
import { assert, assertEquals, assertRejects } from "@std/assert";
import type { ChangedDocument } from "../src/document-store.ts";
import { sha256Revision } from "../src/model/merge.ts";
import { Session } from "../src/session.ts";
import { RequestLock } from "../src/request-lock.ts";
import { FakeStore } from "./fake-store.ts";
import { textEdits } from "./runs.ts";

const SOURCE = "= Guide\n\nFirst paragraph.\n\nSecond paragraph.\n";
const THEIRS = "= Guide\n\nFirst paragraph.\n\nSecond paragraph, by a colleague.\n";
const GIT = {
  ok: true,
  projectName: "docs",
  mode: "git",
  git: { branch: "main", upstream: "origin/main", publish: "possible", workingCopy: "ready" },
} as const;

/** guide.adoc open in Git mode with an unsaved change; `heard` records isReadOnly at each change. */
async function opened() {
  const store = new FakeStore();
  store.connection = GIT;
  store.files.set("guide.adoc", SOURCE);
  store.files.set("other.adoc", "= Other\n");
  const session = new Session(store, undefined, undefined, () => {});
  await session.start("tok", "guide.adoc");
  assert(session.edit(textEdits([[1, "First paragraph. Typed."]])).accepted);
  const heard: boolean[] = [];
  session.onLockChange = () => heard.push(session.isReadOnly);
  return { store, session, heard };
}

async function changed(): Promise<ChangedDocument> {
  return {
    path: "guide.adoc",
    base: { content: SOURCE, revision: await sha256Revision(SOURCE) },
    latest: { content: THEIRS, revision: await sha256Revision(THEIRS), commit: "c".repeat(40) },
  };
}

type Opened = Awaited<ReturnType<typeof opened>> & { input: ChangedDocument };
type Action = [string, (o: Opened) => Promise<unknown>];

const actions: Action[] = [
  ["save", ({ session }) => session.save()],
  ["save that fails", ({ store, session }) => {
    store.saveOutcome = { ok: false, reason: "failed" };
    return session.save();
  }],
  ["switch", ({ session }) => session.switchTo("other.adoc")],
  ["switch that cannot load", ({ store, session }) => {
    store.failures.set("other.adoc", "not-found");
    return session.switchTo("other.adoc");
  }],
  ["hand-over", ({ session }) => session.handOver()],
  ["hand-over that fails", ({ store, session }) => {
    store.handoverResults.push({ kind: "unreachable" });
    return session.handOver();
  }],
  ["merge at a publish", ({ session, input }) => session.mergeForPublish(input)],
];

Deno.test("#172: each locking request is read-only from its start until it ends", async () => {
  for (const [name, act] of actions) {
    const o = { ...await opened(), input: await changed() };
    const pending = act(o);
    assert(o.session.isReadOnly, `${name}: read-only at the start`);
    await pending;
    assertEquals(o.heard.slice(0, 2), [true, false], name);
    assertEquals(o.heard.at(-1), false, `${name}: the lock is free at the end`);
  }
});

Deno.test("#172: a request that throws still frees the lock", async () => {
  const save = await opened();
  save.store.saveGate = Promise.reject(new Error("network"));
  await assertRejects(() => save.session.save());
  assertEquals(save.heard, [true, false]);
  assert(!save.session.isReadOnly);

  const handOver = await opened();
  handOver.store.beforeHandover = () => Promise.reject(new Error("network"));
  await assertRejects(() => handOver.session.handOver());
  assertEquals(handOver.heard, [true, false]);
  assert(!handOver.session.isReadOnly);
});

Deno.test("#172, SM-02: a switch waits only for a save, after the save took its outcome over", async () => {
  const order: string[] = [];
  const lock = new RequestLock(() => {});
  const save = lock.run("saving", () => Promise.resolve("saved"));
  const waiting = lock.running.then(() => order.push("switch"));
  await save.then(() => order.push("save took over"));
  await waiting;
  assertEquals(order, ["save took over", "switch"]);
  // A merge is read-only like a save, but `running` does not wait for it.
  let release = () => {};
  const merge = lock.run("merging", () => new Promise<void>((resolve) => release = resolve));
  assert(lock.saving);
  await lock.running;
  release();
  await merge;
  assert(!lock.saving && !lock.switching);
});
