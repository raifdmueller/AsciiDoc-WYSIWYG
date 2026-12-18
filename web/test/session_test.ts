// UC-01 steps 1-2, SUC-02, M-01, M-03: connecting to the document store.
import { assertEquals } from "@std/assert";
import { Session } from "../src/session.ts";
import { FakeStore } from "./fake-store.ts";

Deno.test("SUC-02: a reachable backend without a document asks for a path", async () => {
  assertEquals(await new Session(new FakeStore()).start("tok", null), {
    kind: "ask-path",
    projectName: "docs",
  });
});

Deno.test("SUC-02-R3: the Session keeps the Git state of a Git-mode backend, none in Wiki mode", async () => {
  const wiki = new Session(new FakeStore());
  await wiki.start("tok", null);
  assertEquals(wiki.git, null);
  const store = new FakeStore();
  const git = {
    branch: null,
    upstream: null,
    publish: "no-branch",
    workingCopy: "ready",
  } as const;
  store.connection = { ok: true, projectName: "docs", mode: "git", git };
  const session = new Session(store);
  assertEquals(await session.start("tok", null), { kind: "ask-path", projectName: "docs" });
  assertEquals(session.git, git);
});

Deno.test("M-01: a backend that is unreachable at start shows M-01", async () => {
  const store = new FakeStore();
  store.connection = { ok: false, reason: "unreachable" };
  assertEquals(await new Session(store).start("tok", null), { kind: "message", message: "M-01" });
});

Deno.test("M-03: without a token the store is not asked", async () => {
  const store = new FakeStore();
  let asked = false;
  store.connect = () => {
    asked = true;
    return Promise.resolve(store.connection);
  };
  assertEquals(await new Session(store).start(null, null), { kind: "message", message: "M-03" });
  assertEquals(asked, false);
});

Deno.test("M-03: a token rejected while loading ends the session", async () => {
  const store = new FakeStore();
  store.failures.set("a.adoc", "rejected");
  assertEquals(await new Session(store).start("tok", "a.adoc"), {
    kind: "message",
    message: "M-03",
  });
});
