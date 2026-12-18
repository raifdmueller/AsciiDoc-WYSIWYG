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

e2eTest(
  `#112, QS-09: a new writer works through the tutorial and saves (${BROWSER})`,
  () =>
    withDemo(async (page, problems) => {
      const status = () => page.textContent("#status");
      const blocks = (text: string) =>
        page.evaluate(
          (text) =>
            [...document.querySelectorAll(".ProseMirror [data-block]")].filter((b) =>
              b.textContent === text
            ).length,
          text,
        );
      await page.click("#demo-tutorial");
      await page.waitForFunction(() =>
        document.getElementById("path")!.textContent === "getting-started.adoc"
      );
      // Step 1: type a word.
      await select(page, ["My name is", 10]);
      await page.keyboard.type(" Ada");
      assertEquals(await status(), "Unsaved changes");
      // Step 2: split a paragraph and join it again.
      await select(page, ["Second half of the paragraph.", 0]);
      await page.keyboard.press("Enter");
      assertEquals(await blocks("Second half of the paragraph."), 1);
      await page.keyboard.press("Backspace");
      assertEquals(await blocks("First half of the paragraph. Second half of the paragraph."), 1);
      // Step 3: make a word bold.
      await select(page, ["important", 0], ["important", 9]);
      await page.keyboard.press("ControlOrMeta+b");
      assertEquals(await page.locator(".ProseMirror strong", { hasText: "important" }).count(), 1);
      // Step 4: add an item to a list.
      await select(page, ["Bread", 5]);
      await page.keyboard.press("Enter");
      await page.keyboard.type("Milk");
      assertEquals(
        await page.locator(".ProseMirror [data-list=bulleted]", { hasText: "Milk" }).count(),
        1,
      );
      // Step 5: turn a sentence into a note.
      await select(page, ["Remember to save", 0]);
      await page.selectOption('[data-control="style"]', "NOTE");
      assertEquals(
        await page.locator('.ProseMirror .admonition[data-kind="note"]').textContent(),
        "Remember to save before you close the tab.",
      );
      // Step 6: insert a table.
      await select(page, ["My week at a glance.", 0]);
      await page.selectOption('[data-control="insert"]', "table");
      await page.keyboard.type("Day");
      await page.keyboard.press("Tab");
      await page.keyboard.type("Task");
      assertEquals(
        await page.locator(".ProseMirror table tr").first().locator("th, td").allTextContents(),
        ["Day", "Task", ""],
      );
      // Step 7: describe a picture; the drawing of the demo is shown.
      // Pictures load when they come into view (REQ-103).
      await page.locator("figure.picture").scrollIntoViewIfNeeded();
      await page.waitForFunction(() =>
        (document.querySelector("figure.picture img") as HTMLImageElement | null)?.naturalWidth ===
          200
      );
      await page.dblclick("figure.picture");
      await page.waitForSelector("#picture-dialog[open]");
      await page.fill("#picture-description", "A yellow flower");
      await page.fill("#picture-title", "My first picture");
      await page.click('#picture-form button[type="submit"]');
      const caption = () => page.locator("figure.picture figcaption").textContent();
      assertEquals(await caption(), "My first picture");
      // Step 8: undo and redo.
      await page.keyboard.press("ControlOrMeta+z");
      assertEquals(await page.locator("figure.picture figcaption").count(), 0);
      await page.keyboard.press("ControlOrMeta+y");
      assertEquals(await caption(), "My first picture");
      // Step 9: save.
      await page.keyboard.press("ControlOrMeta+s");
      await saved(page);
      // Step 10: the file holds every change, and the lines around them are unchanged.
      await page.click("#demo-source-button");
      const source = (await page.textContent("#demo-source-text"))!;
      for (
        const expected of [
          "\nMy name is Ada\n",
          "\nFirst half of the paragraph. Second half of the paragraph.\n",
          "*important*",
          "\n* Bread\n* Milk\n",
          "\nNOTE: Remember to save before you close the tab.\n",
          "|Day |Task",
          "\n.My first picture\nimage::images/flower.svg[A yellow flower]\n",
        ]
      ) {
        assert(source.includes(expected), `${expected}\n---\n${source}`);
      }
      assertEquals(problems, []);
    }),
);
