// UC-12, SUC-01-R3: git-mode.feature against the real process (AW_BINARY: the release binary).
import { assertEquals, assertStringIncludes } from "@std/assert";
import { createFixture } from "../backend/test/git-fixture.ts";
import { type Backend, runToExit, startBackend } from "./backend-process.ts";

Deno.test("git-mode.feature: An unknown mode stops the backend", async () => {
  const r = await runToExit(["serve", "--mode", "review"]);
  assertEquals(r.code, 2);
  assertStringIncludes(r.stderr, "wiki");
  assertStringIncludes(r.stderr, "git");
});

/** GET /api/v1/status of a running backend. */
async function status(b: Backend) {
  const res = await fetch(`http://127.0.0.1:${b.port}/api/v1/status`, {
    headers: { authorization: `Bearer ${b.token}` },
  });
  return await res.json();
}

Deno.test("SUC-01-R3, SUC-02-R3: Git mode starts on a branch without upstream; Wiki mode does not", async () => {
  const f = await createFixture();
  try {
    f.git(f.clone, "switch", "-q", "-c", "local-only");
    const wiki = await runToExit(["serve", "--project", f.clone]);
    assertEquals(wiki.code, 2);
    const b = await startBackend(["serve", "--mode", "git", "--project", f.clone]);
    try {
      const s = await status(b);
      assertEquals(s.mode, "git");
      assertEquals(s.git, {
        branch: "local-only",
        upstream: null,
        publish: "no-upstream",
        workingCopy: "ready",
      });
    } finally {
      await b.stop();
    }
  } finally {
    await f.cleanup();
  }
});

Deno.test("git-mode.feature: A second backend on the same clone refuses to start", async () => {
  const f = await createFixture();
  try {
    const first = await startBackend(["serve", "--mode", "git", "--project", f.clone]);
    try {
      for (const mode of ["git", "wiki"]) {
        const second = await runToExit(["serve", "--mode", mode, "--project", f.clone]);
        assertEquals(second.code, 2, `${mode}: ${second.stderr}`);
        assertStringIncludes(second.stderr, `process ${first.pid}`);
      }
      assertEquals((await status(first)).mode, "git");
    } finally {
      await first.stop();
    }
  } finally {
    await f.cleanup();
  }
});

Deno.test("git-mode.feature: A lock left by a stopped backend is taken over", async () => {
  const f = await createFixture();
  try {
    const killed = await startBackend(["serve", "--project", f.clone]);
    await killed.stop("SIGKILL");
    const lockFile = f.git(f.clone, "rev-parse", "--git-path", "asciidoc-wysiwyg/serve.lock");
    assertEquals(JSON.parse(await Deno.readTextFile(`${f.clone}/${lockFile}`)).pid, killed.pid);

    const b = await startBackend(["serve", "--mode", "git", "--project", f.clone]);
    try {
      const second = await runToExit(["serve", "--project", f.clone]);
      assertEquals(second.code, 2, second.stderr);
      assertStringIncludes(second.stderr, `process ${b.pid}`);
    } finally {
      await b.stop();
    }
    const again = await startBackend(["serve", "--project", f.clone]);
    await again.stop();
  } finally {
    await f.cleanup();
  }
});

Deno.test("SUC-13, SUC-03-R3: a Git-mode backend saves a draft, commits nothing and marks the load", async () => {
  const f = await createFixture();
  try {
    const head = f.git(f.clone, "rev-parse", "HEAD");
    const b = await startBackend(["serve", "--mode", "git", "--project", f.clone]);
    try {
      const auth = { authorization: `Bearer ${b.token}` };
      const url = `http://127.0.0.1:${b.port}/api/v1/document?path=index.adoc`;
      const loaded = await (await fetch(url, { headers: auth })).json();
      assertEquals(loaded.draft, "none");
      const content = "= Title\n\nA draft.\n";
      const res = await fetch(url, {
        method: "PUT",
        headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify({ baseRevision: loaded.revision, content }),
      });
      assertEquals([res.status, (await res.json()).draft], [200, "saved"]);
      assertEquals(await Deno.readTextFile(`${f.clone}/index.adoc`), content);
      assertEquals(f.git(f.clone, "rev-parse", "HEAD"), head);
      assertEquals(f.git(f.remote, "rev-parse", "main"), head);
      assertEquals(f.git(f.clone, "status", "--porcelain"), "M index.adoc");
      assertEquals((await (await fetch(url, { headers: auth })).json()).draft, "saved");
    } finally {
      await b.stop();
    }
  } finally {
    await f.cleanup();
  }
});
