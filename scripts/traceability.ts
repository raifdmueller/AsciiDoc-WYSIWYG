/**
 * Fails when a Gherkin scenario has no test, or a test names a scenario that does not exist.
 * A test covers a scenario when its name contains "<feature file>: <scenario name>",
 * optionally followed by a suffix in parentheses.
 * Scenarios that need a later story are listed in PENDING with that story's issue.
 */

const FEATURES = [
  "start-backend.feature",
  "api-security.feature",
  "open-document.feature",
  "edit-paragraph.feature",
  "round-trip.feature",
  "save-wiki-mode.feature",
];
const FEATURE_DIR = new URL("../src/docs/spec/r0/features/", import.meta.url);
const TEST_DIRS = ["../backend/", "../web/", "../e2e/"].map((d) => new URL(d, import.meta.url));

const PENDING: Record<string, string> = {
  "edit-paragraph.feature: Unsaved text survives reloading the page": "#9",
  "edit-paragraph.feature: Unsaved text survives a backend restart": "#9",
  "edit-paragraph.feature: A draft for an outdated version is not applied": "#9",
  "edit-paragraph.feature: Discarding a draft deletes it": "#9",
  "save-wiki-mode.feature: A successful save deletes the draft": "#9",
  "save-wiki-mode.feature: The writer keeps a copy after a conflict": "#9",
  "save-wiki-mode.feature: The writer loads the latest version after a conflict": "#9",
};

const scenarios: string[] = [];
for (const feature of FEATURES) {
  const text = await Deno.readTextFile(new URL(feature, FEATURE_DIR));
  for (const m of text.matchAll(/^\s*Scenario(?: Outline)?:\s*(.+?)\s*$/gm)) {
    scenarios.push(`${feature}: ${m[1]}`);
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
for (const s of scenarios) {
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
  `${scenarios.length - pending.length} scenarios tested, ${pending.length} pending: ` +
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
