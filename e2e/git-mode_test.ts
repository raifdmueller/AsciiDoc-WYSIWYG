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
