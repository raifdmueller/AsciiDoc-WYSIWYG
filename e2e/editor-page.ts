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

/**
 * Opens `url` in `page`. Firefox loads the page, but Playwright's goto there often never sees the
 * navigation commit or the load event (CI timeouts at random tests, 5 of 10 local runs in one
 * test); callers wait for the page's own state instead.
 */
export async function openPage(page: Page, url: string): Promise<void> {
  await page.evaluate((to) => location.href = to, url);
}

export const e2eTest = (name: string, fn: () => Promise<void>) =>
  Deno.test({ name, sanitizeResources: false, sanitizeOps: false, fn });

/** Puts the caret (or a selection) into the editor via the DOM, as a mouse would. */
export async function select(page: Page, from: [string, number], to?: [string, number]) {
  await page.evaluate(([from, to]) => {
    const find = ([text, offset]: [string, number]) => {
      const walker = document.createTreeWalker(
        document.querySelector(".ProseMirror")!,
        NodeFilter.SHOW_TEXT,
      );
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const i = n.textContent!.indexOf(text);
        if (i >= 0) return { node: n, offset: i + offset };
      }
      throw new Error(`text not found: ${text}`);
    };
    const a = find(from);
    const b = to ? find(to) : a;
    (document.querySelector(".ProseMirror") as HTMLElement).focus();
    const range = document.createRange();
    range.setStart(a.node, a.offset);
    range.setEnd(b.node, b.offset);
    const sel = getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
  }, [from, to] as const);
  await page.waitForTimeout(50);
}

/** Real clipboard: copy plain text from a scratch text area, paste into the selection. */
export async function paste(page: Page, text: string, at: [string, number], to?: [string, number]) {
  await page.evaluate((text) => {
    const source = document.createElement("textarea");
    source.id = "clipboard-source";
    source.value = text;
    document.body.append(source);
    source.select();
  }, text);
  await page.keyboard.press("ControlOrMeta+c");
  await page.evaluate(() => document.getElementById("clipboard-source")!.remove());
  await select(page, at, to);
  await page.keyboard.press("ControlOrMeta+v");
  await page.waitForTimeout(100);
}
