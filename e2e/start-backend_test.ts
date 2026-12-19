// UC-02, SUC-01: start-backend.feature against the real process (AW_BINARY: the release binary).
import {
  assert,
  assertEquals,
  assertMatch,
  assertNotEquals,
  assertStringIncludes,
} from "@std/assert";
import { createFixture, type Fixture } from "../backend/test/git-fixture.ts";
import { stablePort } from "../backend/src/domain/stable-port.ts";
import { runToExit, startBackend } from "./backend-process.ts";

async function withFixture(fn: (f: Fixture) => Promise<void>) {
  const f = await createFixture();
  try {
    await fn(f);
  } finally {
    await f.cleanup();
  }
}

Deno.test("start-backend.feature: Start with a document", () =>
  withFixture(async (f) => {
    await Deno.mkdir(`${f.clone}/src/docs`, { recursive: true });
    await Deno.writeTextFile(`${f.clone}/src/docs/index.adoc`, "= Doc\n");
    f.git(f.clone, "add", ".");
    f.git(f.clone, "commit", "-q", "-m", "doc");
    f.git(f.clone, "push", "-q");
    const b = await startBackend(["serve", "--project", f.clone, "--doc", "src/docs/index.adoc"]);
    try {
      assertMatch(
        b.url,
        /^http:\/\/127\.0\.0\.1:\d+\/#token=[A-Za-z0-9_-]{43}&doc=src%2Fdocs%2Findex\.adoc$/,
      );
      const res = await fetch(`http://127.0.0.1:${b.port}/api/v1/status`, {
        headers: { authorization: `Bearer ${b.token}` },
      });
      assertEquals(await res.json(), { version: "0.1.0", mode: "wiki", project: { name: "docs" } });
    } finally {
      assertEquals(await b.stop(), 0);
    }
  }));

Deno.test("start-backend.feature: A new token for every run", () =>
  withFixture(async (f) => {
    // One after the other: BR-84 lets only one backend serve a clone at a time.
    const first = await startBackend(["serve", "--project", f.clone, "--port", "0"]);
    await first.stop();
    const second = await startBackend(["serve", "--project", f.clone, "--port", "0"]);
    await second.stop();
    assertNotEquals(first.token, second.token);
  }));

Deno.test("start-backend.feature: The project is not ready", async (t) => {
  const situations: [string, (f: Fixture) => Promise<string>][] = [
    ["a directory that is not a Git working copy", async (f) => {
      await Deno.mkdir(`${f.dir}/plain`);
      return `${f.dir}/plain`;
    }],
    ["a working copy whose branch tracks no remote", (f) => {
      f.git(f.clone, "checkout", "-q", "-b", "local");
      return Promise.resolve(f.clone);
    }],
    ["a working copy with commits missing on the remote", (f) => {
      f.git(f.clone, "commit", "-q", "--allow-empty", "-m", "local");
      return Promise.resolve(f.clone);
    }],
    ["a working copy whose own configuration runs programs", (f) => {
      f.git(f.clone, "config", "--local", "filter.pwn.clean", "touch PWNED");
      return Promise.resolve(f.clone);
    }],
  ];
  for (const [situation, prepare] of situations) {
    await t.step(situation, () =>
      withFixture(async (f) => {
        const r = await runToExit(["serve", "--project", await prepare(f)]);
        assertEquals(r.code, 2);
        assertStringIncludes(r.stderr, "error: ");
        // REQ-047: the integrator learns which setting to remove.
        if (situation.includes("configuration")) assertStringIncludes(r.stderr, "filter.pwn.clean");
      }));
  }
});

Deno.test("start-backend.feature: The document path is not allowed", () =>
  withFixture(async (f) => {
    for (const doc of ["../secret.adoc", "missing.adoc", ".git/config"]) {
      const r = await runToExit(["serve", "--project", f.clone, "--doc", doc]);
      assertEquals(r.code, 1, doc);
    }
  }));

Deno.test("start-backend.feature: Invalid arguments", async () => {
  const r = await runToExit(["serve", "--port", "abc"]);
  assertEquals(r.code, 1);
  assertStringIncludes(r.stderr, "usage: asciidoc-wysiwyg serve");
});

Deno.test("start-backend.feature: The port is taken", () =>
  withFixture(async (f) => {
    using listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
    const port = (listener.addr as Deno.NetAddr).port;
    const r = await runToExit(["serve", "--project", f.clone, "--port", String(port)]);
    assertEquals(r.code, 3);
  }));

/** True when nothing holds the port now; a client socket in Linux's ephemeral range can (#37). */
function portFree(port: number): boolean {
  try {
    Deno.listen({ hostname: "127.0.0.1", port }).close();
    return true;
  } catch (e) {
    if (e instanceof Deno.errors.AddrInUse) return false;
    throw e;
  }
}

/** Runs fn with a project whose stable port is free, so the test checks the port and not the host (#37). */
async function withFreeStablePort(fn: (f: Fixture) => Promise<void>) {
  for (let attempt = 1;; attempt++) {
    const f = await createFixture();
    if (portFree(await stablePort(f.clone)) || attempt === 5) {
      try {
        await fn(f);
      } finally {
        await f.cleanup();
      }
      return;
    }
    await f.cleanup();
  }
}

Deno.test("start-backend.feature: The same project gets the same port", () =>
  withFreeStablePort(async (f) => {
    const first = await startBackend(["serve", "--project", f.clone]);
    await first.stop();
    const second = await startBackend(["serve", "--project", f.clone]);
    await second.stop();
    // A mismatch names its cause: the backend reports in stderr when the stable port was taken.
    const why = `first: ${first.stderr()}\nsecond: ${second.stderr()}`;
    assertEquals(first.port, second.port, why);
    assertEquals(first.port, await stablePort(f.clone), why);
    assert(first.port >= 49152);
  }));

Deno.test("start-backend.feature: The stable port is taken", () =>
  withFixture(async (f) => {
    using _ = Deno.listen({ hostname: "127.0.0.1", port: await stablePort(f.clone) });
    const b = await startBackend(["serve", "--project", f.clone]);
    try {
      assertNotEquals(b.port, await stablePort(f.clone));
      assertStringIncludes(b.stderr(), "Unsaved drafts from earlier sessions are not available");
    } finally {
      await b.stop();
    }
  }));

Deno.test("REQ-038: SIGINT and SIGTERM stop the backend with exit code 0", () =>
  withFixture(async (f) => {
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      const b = await startBackend(["serve", "--project", f.clone, "--port", "0"]);
      assertEquals(await b.stop(signal), 0, signal);
    }
  }));

Deno.test("start-backend.feature: Stopping waits for a running save", () =>
  withFixture(async (f) => {
    // A remote that takes a while to accept the push keeps the save running.
    const hook = `${f.remote}/hooks/pre-receive`;
    await Deno.writeTextFile(hook, "#!/bin/sh\nsleep 2\n");
    await Deno.chmod(hook, 0o755);
    const b = await startBackend(["serve", "--project", f.clone, "--port", "0"]);
    const api = `http://127.0.0.1:${b.port}/api/v1/document?path=index.adoc`;
    const headers = { authorization: `Bearer ${b.token}` };
    const loaded = await (await fetch(api, { headers })).json();
    const saving = fetch(api, {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({
        baseRevision: loaded.revision,
        content: "= Title\n\nSaved while stopping.\n",
      }),
    });
    await new Promise((r) => setTimeout(r, 700));
    const code = await b.stop("SIGINT");
    const res = await saving;
    assertEquals(res.status, 200);
    assertEquals((await res.json()).unchanged, false);
    assertEquals(code, 0);
    assertEquals(f.git(f.remote, "log", "-1", "--format=%s", "main"), "Update index.adoc");
    assertStringIncludes(b.stderr(), 'save "index.adoc" 200 SAVED');
  }));
