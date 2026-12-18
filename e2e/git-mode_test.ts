// UC-12, SUC-01-R3: git-mode.feature against the real process (AW_BINARY: the release binary).
import { assertEquals, assertStringIncludes } from "@std/assert";
import { runToExit } from "./backend-process.ts";

Deno.test("git-mode.feature: An unknown mode stops the backend", async () => {
  const r = await runToExit(["serve", "--mode", "review"]);
  assertEquals(r.code, 2);
  assertStringIncludes(r.stderr, "wiki");
  assertStringIncludes(r.stderr, "git");
});
