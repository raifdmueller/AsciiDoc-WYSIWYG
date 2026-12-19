// UC-14 5a, VR-26, D-R3-4: the name of a new branch after a refused publish.
import { assert, assertEquals } from "@std/assert";
import {
  BRANCH_PREFIX,
  branchNameProblem,
  handoverBranchName,
  MAX_BRANCH_NAME,
  proposedBranchName,
  slugOf,
} from "./branch-name.ts";

Deno.test("VR-26: a proposed name passes the check", () => {
  assertEquals(branchNameProblem("asciidoc-editor/2026-12-19-guide"), null);
  assertEquals(branchNameProblem("asciidoc-editor/2026-12-19-guide-2"), null);
  assertEquals(branchNameProblem("asciidoc-editor/team/v1.2_fix"), null);
});

Deno.test("VR-26: each rule refuses the names it names", () => {
  const refused: Record<string, string> = {
    "feature/guide": "prefix",
    "asciidoc-editor": "prefix",
    "asciidoc-editor/": "empty-segment",
    "asciidoc-editor//x": "empty-segment",
    "asciidoc-editor/x/": "empty-segment",
    "asciidoc-editor/.x": "segment-start",
    "asciidoc-editor/-x": "segment-start",
    "asciidoc-editor/x.lock": "lock",
    "asciidoc-editor/x..y": "dots",
    "asciidoc-editor/x.": "end",
    "asciidoc-editor/HEAD": "reserved",
    "asciidoc-editor/a/FETCH_HEAD": "reserved",
    "asciidoc-editor/ORIG_HEAD": "reserved",
    "asciidoc-editor/MERGE_HEAD": "reserved",
    "asciidoc-editor/refs": "reserved",
    "asciidoc-editor/heads/x": "namespace",
    "asciidoc-editor/tags/x": "namespace",
    "asciidoc-editor/remotes/x": "namespace",
    "asciidoc-editor/a b": "character",
    "asciidoc-editor/a@{1}": "character",
    "asciidoc-editor/ä": "character",
    "asciidoc-editor/a~1": "character",
    "asciidoc-editor/a:b": "character",
    "asciidoc-editor/a\nb": "character",
  };
  for (const [name, problem] of Object.entries(refused)) {
    assertEquals(branchNameProblem(name), problem, JSON.stringify(name));
  }
});

Deno.test("VR-26: at most 100 characters", () => {
  const at = (n: number) => BRANCH_PREFIX + "a".repeat(n - BRANCH_PREFIX.length);
  assertEquals(branchNameProblem(at(MAX_BRANCH_NAME)), null);
  assertEquals(branchNameProblem(at(MAX_BRANCH_NAME + 1)), "too-long");
});

Deno.test("VR-26 slug: file name without extension, lower case, other runs become one -", () => {
  assertEquals(slugOf(["docs/guide.adoc"]), "guide");
  assertEquals(slugOf(["Setup Guide (v2).adoc"]), "setup-guide-v2");
  assertEquals(slugOf(["--Über uns--.adoc"]), "ber-uns");
  assertEquals(slugOf(["a/README"]), "readme");
  assertEquals(slugOf(["äöü.adoc"]), "document");
});

Deno.test("VR-26 slug: the alphabetically first chosen document gives it", () => {
  assertEquals(slugOf(["intro.adoc", "guide.adoc"]), "guide");
  assertEquals(slugOf(["b/a.adoc", "a/z.adoc"]), "z");
});

Deno.test("VR-26 slug: cut to 40 characters", () => {
  assertEquals(slugOf([`${"x".repeat(60)}.adoc`]), "x".repeat(40));
});

Deno.test("D-R3-4: the proposal carries the date and, from the second try, a number", () => {
  const day = new Date(2026, 0, 5, 23, 59);
  assertEquals(proposedBranchName(["guide.adoc"], day), "asciidoc-editor/2026-01-05-guide");
  assertEquals(proposedBranchName(["guide.adoc"], day, 2), "asciidoc-editor/2026-01-05-guide-2");
});

Deno.test("SUC-17 step 5: a hand-over branch lies under handover/, from the second try numbered", () => {
  const day = new Date(2026, 0, 5, 23, 59);
  assertEquals(
    handoverBranchName("docs/index.adoc", day),
    "asciidoc-editor/handover/2026-01-05-index",
  );
  assertEquals(
    handoverBranchName("index.adoc", day, 3),
    "asciidoc-editor/handover/2026-01-05-index-3",
  );
});

Deno.test("VR-26, invariant: every proposal passes the check, whatever the file names", () => {
  const names = [
    "guide.adoc",
    "..adoc",
    ".hidden.adoc",
    "HEAD.adoc",
    "refs.adoc",
    "x.lock.adoc",
    "a.b.c.adoc",
    "-.adoc",
    "日本語.adoc",
    `${"long-".repeat(30)}.adoc`,
    "heads.adoc",
    "tags.adoc",
  ];
  for (const name of names) {
    for (const n of [1, 2, 3, 99]) {
      const day = new Date(2026, 11, 31);
      for (
        const proposal of [
          proposedBranchName([`docs/${name}`], day, n),
          handoverBranchName(`docs/${name}`, day, n),
        ]
      ) {
        assertEquals(branchNameProblem(proposal), null, proposal);
        assert(proposal.length <= MAX_BRANCH_NAME, proposal);
      }
    }
  }
});
