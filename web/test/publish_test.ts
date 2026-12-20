// UC-14 steps 1, 2 and 6: what the publish dialog offers and what the editor says after a publish
// (BR-66, BR-67, BR-73, BR-88, BR-89, BR-110, BR-111; M-40, M-41, M-42, M-48).
import { assertEquals } from "@std/assert";
import type { GitConnection, ListedDraft, PublishOutcome } from "../src/document-store.ts";
import { gitText } from "../src/git-messages.ts";
import {
  branchProblem,
  defaultMessage,
  MAX_PUBLISH,
  publishChoice,
  publishNotice,
  publishProblem,
} from "../src/publish.ts";

const REV = "sha256:" + "a".repeat(64);
const GIT: GitConnection = {
  branch: "main",
  upstream: "origin/main",
  publish: "possible",
  workingCopy: "ready",
};

function doc(path: string, more: Partial<ListedDraft> = {}): ListedDraft {
  return {
    kind: "document",
    path,
    state: "saved",
    revision: REV,
    branch: "main",
    pictures: [],
    unused: false,
    ...more,
  };
}

const paths = (n: number) =>
  Array.from({ length: n }, (_, i) => `d${String(i).padStart(3, "0")}.adoc`);

Deno.test("UC-14 1, BR-66, BR-110: saved drafts are chosen, the others shown with their state", () => {
  const choice = publishChoice([
    doc("intro.adoc"),
    doc("b.adoc", { state: "changed-outside" }),
    doc("a.adoc", { state: "missing" }),
    doc("guide.adoc", { pictures: ["images/a.png"] }),
  ], "main");
  assertEquals(
    choice.rows.map((r) => [r.entry.path, r.choosable, r.chosen, r.state]),
    [
      ["a.adoc", false, false, "state-missing"],
      ["b.adoc", false, false, "state-changed-outside"],
      ["guide.adoc", true, true, null],
      ["intro.adoc", true, true, null],
    ],
  );
  assertEquals(choice.rows[2].entry.pictures, ["images/a.png"]);
  assertEquals(choice.capped, false);
  assertEquals(choice.otherBranch, null);
});

Deno.test("BR-88: the first 100 saved drafts by path are chosen, for any number of drafts", () => {
  for (const n of [1, 99, 100, 101, 150, 250]) {
    // Shuffled input: the order comes from the paths, not from the list.
    const all = paths(n).reverse().map((p) => doc(p));
    // A draft that cannot be chosen does not count towards the 100.
    all.push(doc("a-outside.adoc", { state: "changed-outside" }));
    const choice = publishChoice(all, "main");
    const chosen = choice.rows.filter((r) => r.chosen).map((r) => r.entry.path);
    assertEquals(chosen, paths(Math.min(n, MAX_PUBLISH)), `n=${n}`);
    assertEquals(choice.capped, n > MAX_PUBLISH, `n=${n}`);
  }
});

Deno.test("BR-89: drafts of another branch name the saved branch and their paths", () => {
  const choice = publishChoice([
    doc("guide.adoc"),
    doc("intro.adoc", { branch: "release" }),
    doc("notes.adoc", { branch: "release" }),
    doc("old.adoc", { branch: null }),
  ], "main");
  assertEquals(choice.otherBranch, {
    savedBranch: "release",
    paths: ["intro.adoc", "notes.adoc"],
  });
});

Deno.test("D-R3-3, BR-111: the message names one document, or counts several", () => {
  assertEquals(defaultMessage(["guide.adoc"]), "Update guide.adoc");
  assertEquals(defaultMessage(["guide.adoc", "intro.adoc"]), "Update 2 documents");
  for (const n of [2, 10, 100]) assertEquals(defaultMessage(paths(n)), `Update ${n} documents`);
  assertEquals(defaultMessage([]), "");
});

Deno.test("BR-67, VR-25: Publish says which rule the message fails, or that nothing is chosen", () => {
  assertEquals(publishProblem("Update guide.adoc", 1), null);
  assertEquals(publishProblem("", 1), "first-line-empty");
  assertEquals(publishProblem("  \n\nbody", 1), "first-line-empty");
  assertEquals(publishProblem("x".repeat(101), 1), "first-line-too-long");
  assertEquals(publishProblem("x".repeat(100), 1), null);
  assertEquals(publishProblem("x\n" + "y".repeat(10_000), 1), "too-long");
  assertEquals(publishProblem("x\u0007", 1), "control-character");
  assertEquals(publishProblem("x\ud800", 1), "unpaired-surrogate");
  assertEquals(publishProblem("Update guide.adoc", 0), "none-chosen");
  // Each problem has a text of the Git-mode catalogue (BR-62).
  for (
    const p of [
      "first-line-empty",
      "first-line-too-long",
      "too-long",
      "control-character",
      "unpaired-surrogate",
      "none-chosen",
    ] as const
  ) assertEquals(gitText(p).length > 0, true);
});

const COMMIT = "0123456789abcdef0123456789abcdef01234567";

Deno.test("UC-14 6, BR-73: M-40 when adopted, else M-42 with the banner for the clone's state", () => {
  const chosen = [doc("guide.adoc")];
  const published = { kind: "published", commit: COMMIT, branch: "main" } as const;
  assertEquals(publishNotice({ ...published, adopted: true }, chosen, GIT), {
    notice: { message: "M-40", actions: [], values: { branch: "main", "short commit": "0123456" } },
  });
  // A Git-host store (R6) leaves `adopted` out: the publish counts as adopted.
  assertEquals(publishNotice(published, chosen, GIT).notice.message, "M-40");
  for (const reason of ["behind", "diverged"] as const) {
    const view = publishNotice({ ...published, adopted: false, reason }, chosen, GIT);
    assertEquals(view.notice.message, "M-42");
    assertEquals(view.banner, reason);
  }
  assertEquals(publishNotice({ ...published, adopted: false }, chosen, GIT).banner, "behind");
  assertEquals(
    gitText("M-40", { branch: "main", "short commit": "0123456" }),
    "Published to main as 0123456.",
  );
});

Deno.test("BR-89, M-48: TARGET_CHANGED names the saved branch, the current one and the paths", () => {
  const view = publishNotice(
    { kind: "target-changed", paths: ["guide.adoc", "intro.adoc"], branch: "release" },
    [doc("guide.adoc"), doc("intro.adoc")],
    { ...GIT, branch: "release" },
  );
  assertEquals(view.notice.message, "M-48");
  assertEquals(
    gitText("M-48", view.notice.values),
    "These drafts were saved on main, but release is checked out now: guide.adoc, intro.adoc. " +
      "Switch back to main to publish them, or discard them.",
  );
});

Deno.test("publish.feature: Unpushed local commits on a drafted document stop the publish (notice)", () => {
  // BR-139, UC-14 3d, M-50 (#182).
  const view = publishNotice(
    { kind: "local-commits", paths: ["guide.adoc", "intro.adoc"] },
    [doc("guide.adoc"), doc("intro.adoc")],
    GIT,
  );
  assertEquals(view.notice.message, "M-50");
  assertEquals(
    gitText("M-50", view.notice.values),
    "Your clone has commits that are not on origin/main and change guide.adoc, intro.adoc. " +
      "Ask a developer to push them first; your drafts stay here.",
  );
});

Deno.test("UC-14 5a, BR-71, M-41: a refused push shows the reason and offers a new branch", () => {
  const view = publishNotice({ kind: "refused", reason: "protected branch" }, [doc("g")], GIT);
  assertEquals(view.notice, {
    message: "M-41",
    actions: ["new-branch", "cancel"],
    values: { branch: "main", reason: "protected branch" },
  });
});

Deno.test("BR-108: a publish to a new branch is M-40, never M-42 with a banner", () => {
  const view = publishNotice(
    {
      kind: "published",
      commit: "0123456789",
      branch: "asciidoc-editor/x",
      adopted: false,
      remote: "a local folder",
    },
    [doc("g")],
    GIT,
  );
  assertEquals(view, {
    notice: {
      message: "M-40",
      actions: [],
      values: { "branch": "asciidoc-editor/x", "short commit": "0123456" },
    },
  });
});

Deno.test("BR-116, VR-26: the branch dialog names the rule a name fails, for each rule", () => {
  const cases: [string, string | null][] = [
    ["asciidoc-editor/2026-12-19-guide", null],
    ["feature/x", "branch-prefix"],
    [`asciidoc-editor/${"a".repeat(85)}`, "branch-too-long"],
    ["asciidoc-editor/a b", "branch-character"],
    ["asciidoc-editor/a//b", "branch-empty-segment"],
    ["asciidoc-editor/.a", "branch-segment-start"],
    ["asciidoc-editor/a.lock", "branch-lock"],
    ["asciidoc-editor/a..b", "branch-dots"],
    ["asciidoc-editor/a.", "branch-end"],
    ["asciidoc-editor/HEAD", "branch-reserved"],
    ["asciidoc-editor/heads/x", "branch-namespace"],
  ];
  for (const [name, problem] of cases) assertEquals(branchProblem(name), problem, name);
});

Deno.test("UC-14 3a, 3c, 4a: each failed publish has its message", () => {
  const cases: [PublishOutcome, string][] = [
    [{ kind: "draft-changed", paths: ["guide.adoc"] }, "M-37"],
    [{ kind: "changed-by-others", documents: [], more: false }, "M-09"],
    [{ kind: "name-taken", path: "x" }, "M-09"],
    [{ kind: "not-a-draft", path: "notes.txt" }, "M-09"],
    [{ kind: "no-branch" }, "M-44"],
    [{ kind: "too-large" }, "M-09"],
    [{ kind: "not-ready" }, "M-10"],
    [{ kind: "unreachable" }, "M-08"],
    [{ kind: "busy" }, "M-09"],
    [{ kind: "invalid" }, "M-09"],
    [{ kind: "rejected" }, "M-03"],
    [{ kind: "failed" }, "M-09"],
    [{ kind: "branch-taken" }, "M-09"],
  ];
  for (const [outcome, message] of cases) {
    const view = publishNotice(outcome, [doc("guide.adoc")], GIT);
    assertEquals([outcome.kind, view.notice.message, view.banner], [
      outcome.kind,
      message,
      undefined,
    ]);
  }
});
