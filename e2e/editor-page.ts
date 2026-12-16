// Shared Playwright setup: a backend for a fixture project and a page in the browser named by BROWSER.
import {
  type Browser,
  type BrowserType,
  chromium,
  firefox,
  type Page,
  webkit,
} from "playwright-core";
import { createFixture, type Fixture } from "../backend/test/git-fixture.ts";
import { type Backend, startBackend } from "./backend-process.ts";

export const BROWSER = Deno.env.get("BROWSER") ?? "chromium";
const TYPES: Record<string, BrowserType> = { chromium, firefox, webkit };

export interface EditorPage {
  f: Fixture;
  b: Backend;
  page: Page;
  problems: string[];
}

export async function withEditorPage(
  files: Record<string, string>,
  args: string[],
  fn: (c: EditorPage) => Promise<void>,
  setup: (f: Fixture) => Promise<void> = () => Promise.resolve(),
) {
  const f = await createFixture();
  for (const [name, content] of Object.entries(files)) {
    await Deno.writeTextFile(`${f.clone}/${name}`, content);
  }
  await setup(f);
  const b = await startBackend(["serve", "--project", f.clone, "--port", "0", ...args]);
  let browser: Browser | null = null;
  try {
    browser = await TYPES[BROWSER].launch();
    // Chromium's clipboard works headless only with these permissions; other browsers need none.
    const permissions = BROWSER === "chromium" ? ["clipboard-read", "clipboard-write"] : [];
    const page = await (await browser.newContext({ permissions })).newPage();
    const problems: string[] = [];
    page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await fn({ f, b, page, problems });
  } finally {
    await browser?.close();
    await b.stop();
    await f.cleanup();
  }
}

export const e2eTest = (name: string, fn: () => Promise<void>) =>
  Deno.test({ name, sanitizeResources: false, sanitizeOps: false, fn });
