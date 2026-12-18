import { assertEquals } from "@std/assert";

/**
 * Review A-17: CI names the browser test files by hand, so that each runs in Chromium, Firefox and
 * WebKit. A browser test file missing from that list would run in Chromium only.
 */
const ROOT = new URL("../", import.meta.url);

/** The e2e test files that drive a browser, read from the folder. */
export async function browserTestFiles(folder: URL): Promise<string[]> {
  const found: string[] = [];
  for await (const entry of Deno.readDir(folder)) {
    if (!entry.isFile || !entry.name.endsWith("_test.ts")) continue;
    const text = await Deno.readTextFile(new URL(entry.name, folder));
    if (/playwright|editor-page|BROWSER/.test(text)) found.push(`e2e/${entry.name}`);
  }
  return found.sort();
}

/** The files of the "Browser tests" step in the CI workflow. */
export function listedInCi(workflow: string): string[] {
  const line = workflow.split("\n").find((l) => /deno test .*e2e\/browser_test\.ts/.test(l));
  return (line?.match(/e2e\/[\w-]+_test\.ts/g) ?? []).sort();
}

Deno.test("Review A-17, CLAUDE.md: every browser test file runs in the CI browser matrix", async () => {
  const workflow = await Deno.readTextFile(new URL(".github/workflows/ci.yml", ROOT));
  assertEquals(listedInCi(workflow), await browserTestFiles(new URL("e2e/", ROOT)));
});
