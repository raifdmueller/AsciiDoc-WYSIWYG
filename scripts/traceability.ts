// Reads: src/docs/spec/**, backend/**, web/**, shared/**, e2e/**
/**
 * Fails when a Gherkin scenario has no test, or a test names a scenario that does not exist.
 * A test covers a scenario when its name contains "<feature file>: <scenario name>",
 * optionally followed by a suffix in parentheses.
 * Scenarios that need a later story are listed in PENDING with that story's issue.
 * Scenarios that a later release replaces are listed in REPLACED with the replacing scenario,
 * which must be tested instead.
 */

const SPEC = new URL("../src/docs/spec/", import.meta.url);
const FEATURE_DIRS: Record<string, string[]> = {
  "r0/features/": [
    "start-backend.feature",
    "api-security.feature",
    "open-document.feature",
    "edit-paragraph.feature",
    "round-trip.feature",
    "save-wiki-mode.feature",
  ],
  "r1/features/": [
    "structure-text.feature",
    "format-text.feature",
    "edit-list.feature",
    "open-from-tree.feature",
    "auto-merge.feature",
    "round-trip-r1.feature",
  ],
  "r2/features/": [
    "edit-box.feature",
    "edit-table.feature",
    "add-image.feature",
    "edit-code.feature",
    "choose-version.feature",
    "keyboard-shortcuts.feature",
    "toolbar-r2.feature",
    "context-menu.feature",
    "fixes-r2.feature",
    "round-trip-r2.feature",
  ],
  "r3/features/": [
    "git-mode.feature",
    "git-mode-drafts.feature",
    "publish.feature",
    "hand-over.feature",
    "fixes-r3.feature",
  ],
};
const FEATURES = Object.values(FEATURE_DIRS).flat();
const TEST_DIRS = ["../backend/", "../web/", "../e2e/"].map((d) => new URL(d, import.meta.url));

/** Scenarios that wait for a later story, with that story's issue. */
const PENDING: Record<string, string> = {
  // R3 (epic #137): each scenario waits for the story that builds it.
  "git-mode.feature: Git mode shows Save and Publish": "#129",
  "git-mode.feature: Wiki mode stays as it was": "#129",
  "git-mode.feature: An unknown mode stops the backend": "#129",
  "git-mode.feature: Without a branch to publish to, drafts save but Publish explains why": "#129",
  "git-mode.feature: Local commits do not stop Git mode": "#129",
  "git-mode.feature: A second backend on the same clone refuses to start": "#129",
  "git-mode.feature: Drafts of a Git-mode run are uncommitted changes in Wiki mode": "#130",
  "git-mode.feature: Wiki-mode texts contain no Git words": "#129",
  "git-mode-drafts.feature: Save writes a draft and commits nothing": "#130",
  "git-mode-drafts.feature: The developer's own changes stay untouched": "#130",
  "git-mode-drafts.feature: A file with the developer's uncommitted change cannot become a draft":
    "#130",
  "git-mode-drafts.feature: A draft shows when the document is opened again": "#130",
  "git-mode-drafts.feature: A draft changed outside the editor is never overwritten": "#130",
  "git-mode-drafts.feature: Saving a draft changed outside the editor makes it a draft again":
    "#130",
  "git-mode-drafts.feature: A change on disk during editing leads to a merge": "#130",
  "git-mode-drafts.feature: Discarding a draft restores the branch's version and keeps its pictures":
    "#131",
  "git-mode-drafts.feature: An unused picture can be discarded": "#131",
  "git-mode-drafts.feature: A picture that a draft refers to cannot be discarded alone": "#131",
  "git-mode-drafts.feature: Discarding keeps a file that changed outside the editor": "#131",
  "git-mode-drafts.feature: A discard from a stale list changes nothing": "#131",
  "git-mode-drafts.feature: A draft whose file is gone is missing and can be discarded": "#131",
  "git-mode-drafts.feature: A save interrupted after the record leaves no false draft": "#130",
  "publish.feature: The publish dialog lists the target, the drafts and a prefilled message":
    "#132",
  "publish.feature: The chosen drafts become one commit on the branch": "#132",
  "publish.feature: A publish brings along the pictures the chosen documents refer to": "#132",
  "publish.feature: An empty message keeps Publish disabled": "#132",
  "publish.feature: Drafts saved on another branch are not published there": "#132",
  "publish.feature: A document changed on the remote is merged before publishing": "#133",
  "publish.feature: Overlapping changes at publish lead to the choice per conflict": "#133",
  "publish.feature: A branch that moved for another file between fetch and push is no conflict":
    "#132",
  "publish.feature: A branch that keeps moving answers busy": "#132",
  "publish.feature: An unreachable remote changes nothing": "#132",
  "publish.feature: A failing signature changes nothing": "#132",
  "publish.feature: A push whose answer is lost counts as done if the remote has the commit":
    "#132",
  "publish.feature: A protected branch offers a new branch": "#134",
  "publish.feature: A new branch never replaces an existing one": "#134",
  "publish.feature: Control and format characters in the remote's reason are removed": "#134",
  "publish.feature: Settings of the clone do not widen the push": "#132",
  "publish.feature: A clone that cannot take the commit over is behind": "#132",
  "publish.feature: Local commits of the developer never go out with a publish": "#132",
  "publish.feature: A draft changed outside the editor is not published": "#132",
  "publish.feature: A path without a draft is refused": "#132",
  "hand-over.feature: In Wiki mode the writer hands the version over": "#135",
  "hand-over.feature: After the hand-over the editor shows the latest version": "#135",
  "hand-over.feature: The current branch and the working copy stay unchanged": "#135",
  "hand-over.feature: In Git mode the hand-over starts from the draft's base and discards the draft":
    "#135",
  "hand-over.feature: The note names everything a developer needs and no credentials": "#135",
  "hand-over.feature: Without the starting version the note says the whole document shows as changed":
    "#135",
  "hand-over.feature: A failed hand-over keeps the text": "#135",
  "fixes-r3.feature: Unsaved changes of an older version are merged": "#83",
  "fixes-r3.feature: Unsaved changes keep their new pictures": "#83",
  "fixes-r3.feature: Unsaved changes kept before R3 are refused as before": "#83",
  "fixes-r3.feature: Git mode shows when the clone is behind": "#132",
  "git-mode-drafts.feature: A picture that cannot be stored writes nothing": "#130",
  "git-mode-drafts.feature: A full disk writes nothing": "#130",
  "git-mode-drafts.feature: A draft record behind a link is never followed": "#130",
  "publish.feature: Save, Publish and Discard wait while a publish runs": "#132",
  "publish.feature: One publish takes at most 100 drafts": "#132",
  "publish.feature: A publish is logged without message, content or credentials": "#132",
  "git-mode.feature: A lock left by a stopped backend is taken over": "#129",
  "git-mode-drafts.feature: A draft record write that stops halfway leaves the old record": "#130",
  "publish.feature: Unsaved changes are saved as a draft before the dialog opens": "#132",
  "publish.feature: More than 10 changed documents are merged in rounds": "#133",
  "hand-over.feature: Without a clipboard, Copy selects the note": "#135",
  "fixes-r3.feature: A browser that refuses to store unsaved changes says so": "#83",
};

/** Scenarios that a later release replaces, with the scenario that replaces them. */
const REPLACED: Record<string, string> = {
  // R2 SUC-08 and UC-11: blocks both sides changed lead to a choice (M-24) instead of M-07.
  "auto-merge.feature: Changes to the same block are a conflict":
    "choose-version.feature: Both versions of an overlapping block show side by side",
  "auto-merge.feature: An insertion next to a changed block is a conflict":
    "choose-version.feature: Both versions of an overlapping block show side by side",
  "auto-merge.feature: Deleting a block next to a changed block is a conflict":
    "choose-version.feature: Both versions of an overlapping block show side by side",
  // R1 01-scope.adoc narrows REQ-006: every document body offers a place to type (REQ-051).
  "open-document.feature: A document without plain paragraphs is read-only":
    "structure-text.feature: Only a document that shows nothing but its title shows the hint M-04",
};

/**
 * Releases whose specification keeps rules and requirements in one EARS list (from R3 on): every
 * rule has a name and exactly one "shall", every scenario cites a rule in its own tags, every rule
 * has a scenario, and every use-case extension has a scenario tagged `@UC-<n>-<extension>`.
 */
const RULE_CITING = ["r3/"];

/** Problems of one release's citations. */
function citationProblems(
  rules: string,
  useCases: string,
  features: { name: string; text: string }[],
): string[] {
  const problems: string[] = [];
  const tags = new Set<string>();
  for (const { name, text } of features) {
    const lines = text.split("\n");
    lines.forEach((line, i) => {
      const m = line.match(/^\s*Scenario(?: Outline)?:\s*(.+?)\s*$/);
      if (m === null) return;
      const own = (lines[i - 1] ?? "").trim().split(/\s+/).filter((t) => t.startsWith("@"));
      own.forEach((t) => tags.add(t));
      if (!own.some((t) => /^@BR-\d+$/.test(t))) {
        problems.push(`scenario cites no rule: ${name}: ${m[1]}`);
      }
    });
  }
  // A rule row: ID, name, one EARS statement with exactly one "shall", source.
  for (
    const [, id, name, rule] of rules.matchAll(/^\|\[\[(BR-\d+)\]\]BR-\d+\n\|(.*)\n\|(.*)\n/gm)
  ) {
    if (!tags.has(`@${id}`)) problems.push(`rule has no scenario: ${id}`);
    if (name.trim() === "") problems.push(`rule has no name: ${id}`);
    const shalls = rule.match(/\bshall\b/g)?.length ?? 0;
    if (shalls !== 1 || rule.includes(";")) {
      problems.push(`rule is not one obligation (${shalls} "shall"): ${id}`);
    }
  }
  const parts = useCases.split(/\n\[\[(UC-[0-9A-Z-]+)\]\]\n/);
  for (let k = 1; k < parts.length; k += 2) {
    for (const [, ext] of parts[k + 1].matchAll(/^(\d+[a-z]\d?)\. .*:::$/gm)) {
      if (!tags.has(`@${parts[k]}-${ext}`)) {
        problems.push(`extension has no scenario: ${parts[k]} ${ext}`);
      }
    }
  }
  return problems;
}

const scenarios: string[] = [];
for (const [dir, features] of Object.entries(FEATURE_DIRS)) {
  for (const feature of features) {
    const text = await Deno.readTextFile(new URL(dir + feature, SPEC));
    for (const m of text.matchAll(/^\s*Scenario(?: Outline)?:\s*(.+?)\s*$/gm)) {
      scenarios.push(`${feature}: ${m[1]}`);
    }
  }
}

let tests = "";
for (const dir of TEST_DIRS) tests += await readTests(dir);

const cited = new Set(
  // A suffix in parentheses, e.g. " (browser)", marks a second test of the same scenario.
  [...tests.matchAll(/["`]((?:[\w-]+)\.feature: [^"`]+)["`]/g)].map((m) =>
    m[1].replace(/ \([^)]*\)$/, "")
  ),
);
const problems: string[] = [];
for (const dir of RULE_CITING) {
  const read = (file: string) => Deno.readTextFile(new URL(dir + file, SPEC));
  const features = await Promise.all(
    FEATURE_DIRS[dir + "features/"].map(async (name) => ({
      name,
      text: await read("features/" + name),
    })),
  );
  problems.push(
    ...citationProblems(
      await read("04-business-rules.adoc"),
      await read("02-persona-use-cases.adoc"),
      features,
    ),
  );
}
for (const key of Object.keys(PENDING)) {
  if (!scenarios.includes(key)) problems.push(`pending entry names an unknown scenario: ${key}`);
}
for (const [old, replacement] of Object.entries(REPLACED)) {
  if (!scenarios.includes(old)) problems.push(`replaced entry names an unknown scenario: ${old}`);
  if (!scenarios.includes(replacement)) {
    problems.push(`replacement names an unknown scenario: ${replacement}`);
  }
  if (cited.has(old)) problems.push(`replaced scenario still has a test: ${old}`);
}
for (const s of scenarios) {
  if (s in REPLACED) continue;
  const covered = cited.has(s);
  if (!covered && !(s in PENDING)) problems.push(`no test: ${s}`);
  if (covered && s in PENDING) {
    problems.push(`tested but still pending (remove from PENDING): ${s}`);
  }
}
for (const c of cited) {
  if (FEATURES.some((f) => c.startsWith(f)) && !scenarios.includes(c)) {
    problems.push(`test names an unknown scenario: ${c}`);
  }
}

const pending = scenarios.filter((s) => s in PENDING);
console.log(
  `${scenarios.length - pending.length - Object.keys(REPLACED).length} scenarios tested, ` +
    `${Object.keys(REPLACED).length} replaced, ${pending.length} pending: ` +
    pending.map((s) => `${s} (${PENDING[s]})`).join("; "),
);
if (problems.length > 0) {
  console.error(problems.join("\n"));
  Deno.exit(1);
}

async function readTests(dir: URL): Promise<string> {
  let text = "";
  for await (const entry of Deno.readDir(dir)) {
    const url = new URL(entry.name + (entry.isDirectory ? "/" : ""), dir);
    if (entry.isDirectory && entry.name !== "dist") text += await readTests(url);
    else if (entry.name.endsWith("_test.ts")) text += await Deno.readTextFile(url);
  }
  return text;
}
