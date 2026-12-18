// #56: the demo for GitHub Pages runs the editor page with the in-browser sample project.
import { assert, assertEquals } from "@std/assert";
import { serveDir } from "@std/http/file-server";
import {
  type Browser,
  type BrowserType,
  chromium,
  firefox,
  type Page,
  webkit,
} from "playwright-core";
import { buildDemo } from "../scripts/build-demo.ts";
import { BROWSER, e2eTest, openPage, select } from "./editor-page.ts";

const TYPES: Record<string, BrowserType> = { chromium, firefox, webkit };

async function withDemo(fn: (page: Page, problems: string[]) => Promise<void>) {
  const dir = await Deno.makeTempDir();
  await buildDemo(dir);
  // Served below a path, as GitHub Pages serves a project site.
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    (req) => serveDir(req, { fsRoot: dir, urlRoot: "AsciiDoc-WYSIWYG", quiet: true }),
  );
  let browser: Browser | null = null;
  try {
    browser = await TYPES[BROWSER].launch();
    const page = await (await browser.newContext()).newPage();
    const problems: string[] = [];
    page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await openPage(page, `http://127.0.0.1:${server.addr.port}/AsciiDoc-WYSIWYG/`);
    await page.waitForSelector(".ProseMirror");
    await fn(page, problems);
  } finally {
    await browser?.close();
    await server.shutdown();
    await Deno.remove(dir, { recursive: true });
  }
}

const saved = (page: Page) =>
  page.waitForFunction(() => document.getElementById("status")!.textContent === "Saved");

e2eTest(
  `#56: the demo edits and saves the sample document (${BROWSER})`,
  () =>
    withDemo(async (page, problems) => {
      assertEquals(await page.textContent("#project"), "demo");
      assertEquals(await page.textContent("#path"), "index.adoc");
      // The page's icon lies next to it, as GitHub Pages serves a project site.
      const icon = await page.evaluate(async () => {
        const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')!;
        const r = await fetch(link.href);
        return `${r.status} ${(await r.text()).slice(0, 4)}`;
      });
      assertEquals(icon, "200 <svg");
      await select(page, ["Click into a paragraph and type.", 0]);
      await page.keyboard.type("Hello. ");
      await page.click("#save");
      await saved(page);
      await page.click("#demo-source-button");
      const source = await page.textContent("#demo-source-text");
      assert(source!.includes("\nHello. Click into a paragraph and type.\n"), source!);
      await page.click("#demo-source-close");
      assertEquals(problems, []);
    }),
);

e2eTest(
  `#56, SUC-08: the demo merges a change of a colleague (${BROWSER})`,
  () =>
    withDemo(async (page, problems) => {
      await page.click("#demo-colleague");
      await select(page, ["Click into a paragraph and type.", 0]);
      await page.keyboard.type("Mine. ");
      await page.click("#save");
      await page.waitForSelector("#message[data-message=M-14]");
      const text = await page.textContent(".ProseMirror");
      assert(text!.includes("Mine. Click into"), text!);
      assert(text!.includes("A colleague added this paragraph"), text!);
      await page.click("#save");
      await saved(page);
      assertEquals(problems, []);
    }),
);
