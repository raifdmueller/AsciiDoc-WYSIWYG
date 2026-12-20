// UC-12, BR-56, BR-62, BR-74, BR-80, BR-93: the Git-mode controls and the catalogue per mode.
// Reads: src/docs/spec/r3/_06-supplementary.adoc
import { assertEquals, assertStringIncludes } from "@std/assert";
import type { GitConnection } from "../src/document-store.ts";
import { GIT_MESSAGES, gitText } from "../src/git-messages.ts";
import { gitControls } from "../src/git-mode.ts";
import { MESSAGES } from "../src/messages.ts";

const PUBLISH = ["possible", "no-branch", "no-upstream"] as const;
const WORKING_COPY = ["ready", "behind", "diverged", "not-ready"] as const;

Deno.test("BR-56, BR-74, BR-80: the Git-mode controls over every status and draft count", () => {
  for (const publish of PUBLISH) {
    for (const workingCopy of WORKING_COPY) {
      for (const drafts of [0, 1, 7, 100]) {
        const git: GitConnection = {
          branch: publish === "no-branch" ? null : "main",
          upstream: publish === "possible" ? "origin/main" : null,
          publish,
          workingCopy,
        };
        const c = gitControls(git, drafts);
        const at = `${publish}/${workingCopy}/${drafts}`;
        assertEquals(c.publishLabel, `Publish (${drafts})`, at);
        assertEquals(c.publishEnabled, publish === "possible" && drafts > 0, at);
        assertEquals(c.publishExplanation, publish === "possible" ? null : gitText("M-44"), at);
        const behind = workingCopy === "behind" || workingCopy === "diverged";
        assertEquals(c.banner !== null, behind, at);
        if (behind) assertStringIncludes(c.banner!, git.upstream ?? "the remote branch", at);
      }
    }
  }
});

Deno.test("BR-80: M-43 tells behind from diverged and names the upstream", () => {
  const git = (workingCopy: GitConnection["workingCopy"]): GitConnection => ({
    branch: "main",
    upstream: "origin/main",
    publish: "possible",
    workingCopy,
  });
  assertEquals(
    gitControls(git("behind"), 0).banner,
    "Your clone is behind origin/main. The editor publishes on the latest version anyway; run `git pull` to update your files.",
  );
  assertEquals(
    gitControls(git("diverged"), 0).banner,
    "Your branch has commits that are not on origin/main. The editor publishes on origin/main; integrate your commits with `git pull --rebase`.",
  );
});

Deno.test("BR-62: the Git-mode catalogue holds the texts of the R3 specification", async () => {
  const spec = await Deno.readTextFile(
    new URL("../../src/docs/spec/r3/_06-supplementary.adoc", import.meta.url),
  );
  for (
    const id of [
      "M-36",
      "M-37",
      "M-39",
      "M-43-behind",
      "M-43-diverged",
      "M-44",
      "M-47",
      "M-49",
      "M-38",
      "M-40",
      "M-41",
      "M-42",
      "M-48",
      "M-50",
      "publish-label",
      "publishing",
      "message",
      "save-and-continue",
      "publish-heading",
      "at-most-100",
      "none-chosen",
      "first-line-empty",
      "first-line-too-long",
      "too-long",
      "control-character",
      "unpaired-surrogate",
      "new-branch",
      "branch-name",
      "M-45-git",
      "branch-taken",
      "branch-prefix",
      "branch-too-long",
      "branch-character",
      "branch-empty-segment",
      "branch-segment-start",
      "branch-lock",
      "branch-dots",
      "branch-end",
      "branch-reserved",
      "branch-namespace",
    ] as const
  ) {
    assertStringIncludes(spec, GIT_MESSAGES[id], id);
  }
});

Deno.test("BR-44, BR-77: the texts both modes show with a hand-over are those of the R3 specification", async () => {
  const spec = await Deno.readTextFile(
    new URL("../../src/docs/spec/r3/_06-supplementary.adoc", import.meta.url),
  );
  for (const id of ["M-45", "hand-over", "developer-note", "copy", "close"] as const) {
    assertStringIncludes(spec, MESSAGES[id], id);
  }
});

Deno.test("BR-62, BR-44: the Wiki catalogue keeps every R2 text and no Git-mode text", () => {
  // R0 to R2 define M-01 to M-35; M-06 left with R1 (Enter splits a paragraph).
  const r2 = Array.from({ length: 35 }, (_, i) => `M-${String(i + 1).padStart(2, "0")}`)
    .filter((id) => id !== "M-06");
  assertEquals(r2.filter((id) => !(id in MESSAGES)), []);
  assertEquals(Object.keys(MESSAGES).length >= r2.length, true);
  const wikiTexts = new Set<string>(Object.values(MESSAGES));
  assertEquals(Object.values(GIT_MESSAGES).filter((t) => wikiTexts.has(t)), []);
  assertEquals(Object.keys(GIT_MESSAGES).filter((id) => id in MESSAGES), []);
});
