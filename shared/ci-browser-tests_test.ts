// Reads: e2e/**, .github/workflows/ci.yml
import { assert, assertEquals } from "@std/assert";
import { drivesBrowser } from "../scripts/affected-tests.ts";

/**
 * Review A-17: each browser test file runs in Chromium, Firefox and WebKit. Since #121 the CI select
 * job computes the browser test files instead of a hand-written list, so none can be forgotten.
 */
const ROOT = new URL("../", import.meta.url);

/** The e2e test files that drive a browser, read from the folder. */
export async function browserTestFiles(folder: URL): Promise<string[]> {
  const found: string[] = [];
  for await (const entry of Deno.readDir(folder)) {
    if (!entry.isFile || !entry.name.endsWith("_test.ts")) continue;
    if (drivesBrowser(await Deno.readTextFile(new URL(entry.name, folder)))) {
      found.push(`e2e/${entry.name}`);
    }
  }
  return found.sort();
}

/** The commands of the steps of one job in the CI workflow. */
function jobText(workflow: string, job: string): string {
  const start = workflow.indexOf(`\n  ${job}:\n`);
  const end = workflow.slice(start + 1).search(/\n {2}[a-z]+:\n/);
  return workflow.slice(start, end < 0 ? undefined : start + 1 + end);
}

Deno.test("Review A-17, CLAUDE.md: every browser test file runs in the CI browser matrix", async () => {
  const workflow = await Deno.readTextFile(new URL(".github/workflows/ci.yml", ROOT));
  assert(
    jobText(workflow, "browsers").includes(
      "run: deno test --allow-all ${{ needs.select.outputs.browser }}",
    ),
    "the browsers job runs the selected browser test files",
  );
  assert(jobText(workflow, "select").includes("scripts/affected-tests.ts"), "select job");
  // A push to main has no base and selects every test, so every browser test runs there.
  assert(workflow.includes("github.event_name == 'pull_request' && format('origin/{0}'"));
  const files = await browserTestFiles(new URL("e2e/", ROOT));
  assertEquals(files.includes("e2e/browser_test.ts"), true);
  assertEquals(files.includes("e2e/api-security_test.ts"), false);
});
