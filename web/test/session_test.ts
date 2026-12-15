// UC-01 step 1-2, SUC-02, M-01, M-03: the session connects to the document store and decides what the writer sees.
import { assertEquals } from "@std/assert";
import type { Connection, DocumentStore } from "../src/document-store.ts";
import { startSession } from "../src/session.ts";

const store = (result: Connection): DocumentStore => ({ connect: () => Promise.resolve(result) });

Deno.test("SUC-02: a reachable backend shows the project name", async () => {
  const view = await startSession("tok", store({ ok: true, projectName: "my-docs", mode: "wiki" }));
  assertEquals(view, { kind: "ready", projectName: "my-docs" });
});

Deno.test("M-01: an unreachable backend shows M-01", async () => {
  assertEquals(await startSession("tok", store({ ok: false, reason: "unreachable" })), {
    kind: "message",
    message: "M-01",
  });
});

Deno.test("M-03: a rejected link shows M-03", async () => {
  assertEquals(await startSession("tok", store({ ok: false, reason: "rejected" })), {
    kind: "message",
    message: "M-03",
  });
});

Deno.test("M-03: without a token the store is not asked", async () => {
  let asked = false;
  const spy: DocumentStore = {
    connect: () => {
      asked = true;
      return Promise.resolve({ ok: true, projectName: "x", mode: "wiki" });
    },
  };
  assertEquals(await startSession(null, spy), { kind: "message", message: "M-03" });
  assertEquals(asked, false);
});
