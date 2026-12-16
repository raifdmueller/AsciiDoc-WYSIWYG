// UC-04, BR-19 to BR-23, REQ-061, REQ-075, REQ-081: format-text.feature in a real browser against
// a real Git remote (the parts of #28: text around formatting and inline atoms).
import Asciidoctor from "@asciidoctor/core";
import { assert, assertEquals } from "@std/assert";
import type { Page } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import { BROWSER, e2eTest, select, withEditorPage } from "./editor-page.ts";

const DOC = "Some *bold* words, see <<intro>> and\nhttps://example.com[the site].\n";

/** Opens `content` as index.adoc, committed and pushed, in the editor. */
function withDoc(content: string, fn: (page: Page, f: Fixture) => Promise<void>) {
  return withEditorPage(
    { "index.adoc": content },
    ["--doc", "index.adoc"],
    async ({ f, b, page, problems }) => {
      await page.goto(b.url);
      await page.waitForSelector("body[data-state=document]");
      await fn(page, f);
      assertEquals(problems, []);
    },
    (f) => {
      f.git(f.clone, "add", "index.adoc");
      f.git(f.clone, "commit", "-q", "-m", "index");
      f.git(f.clone, "push", "-q");
      return Promise.resolve();
    },
  );
}

async function save(page: Page, f: Fixture): Promise<string[]> {
  await page.click("#save");
  await page.waitForFunction(() => document.getElementById("status")!.textContent === "Saved");
  return f.git(f.remote, "show", "main:index.adoc").split("\n");
}

/** Text of the editor, with each formatting element named. */
const snapshot = (page: Page) =>
  page.$eval(
    ".ProseMirror",
    (root) =>
      [...root.querySelectorAll("*")].map((e) => `${e.tagName}.${e.className}:${e.textContent}`)
        .join("|").replace(/ ?ProseMirror-selectednode/g, ""),
  );
const hint = (page: Page) => page.getAttribute("#hint", "data-message");

e2eTest(
  `format-text.feature: Editing text next to formatting keeps the formatting's bytes (${BROWSER})`,
  () =>
    withDoc(DOC, async (page, f) => {
      await select(page, ["the site", 8]);
      await page.keyboard.type(" more");
      const [first, second] = await save(page, f);
      assertEquals(first, "Some *bold* words, see <<intro>> and");
      assertEquals(second, "https://example.com[the site more].");
    }),
);

e2eTest(
  `format-text.feature: A link target is never navigable (${BROWSER})`,
  () =>
    withDoc(
      "See link:javascript:alert(1)[this] and https://example.com[that].\n",
      async (page) => {
        // The page's own stylesheet and script are the only elements with such attributes.
        const navigable = await page.$$eval(
          "[href], [src], [action], [formaction]",
          (els) => els.map((e) => e.outerHTML.slice(0, 80)),
        );
        assertEquals(navigable.length, 2, navigable.join("\n"));
        assert(navigable.every((e) => /\/app\.(css|js)"/.test(e)), navigable.join("\n"));
        assertEquals(await page.$$eval(".ProseMirror a", (els) => els.length), 0);
        const link = await page.$('.link:has-text("this")');
        assertEquals(await link!.getAttribute("title"), "javascript:alert(1)");
      },
    ),
);

e2eTest(
  `format-text.feature: An inline atom is shown read-only and deleted as a whole (${BROWSER})`,
  () =>
    withDoc(DOC, async (page, f) => {
      const atom = await page.$(".atom");
      assertEquals(await atom!.textContent(), "<<intro>>");
      assertEquals(await atom!.getAttribute("contenteditable"), "false");
      assertEquals(await atom!.getAttribute("title"), "This part cannot be edited yet.");
      await select(page, [" and ", 0]);
      await page.keyboard.press("Backspace");
      const [first] = await save(page, f);
      assertEquals(first, "Some *bold* words, see and");
    }),
);

e2eTest(
  `format-text.feature: Typing inside an inline atom is refused (${BROWSER})`,
  () =>
    withDoc(DOC, async (page) => {
      const before = await snapshot(page);
      await page.click(".atom");
      await page.keyboard.type("x");
      assertEquals(await page.textContent(".atom"), "<<intro>>");
      assertEquals(await page.$$eval(".atom", (els) => els.length), 1);
      assertEquals(await snapshot(page), before);
      assertEquals(await hint(page), "M-05");
      assertEquals(await page.isDisabled("#save"), true);
    }),
);

e2eTest(
  `format-text.feature: Typed markup stays text (${BROWSER})`,
  () =>
    withDoc(DOC, async (page, f) => {
      await select(page, [".", 1]);
      await page.keyboard.type(" *not bold*");
      const saved = (await save(page, f)).join("\n");
      const html = Asciidoctor().convert(saved, { safe: "safe" }) as string;
      assert(html.includes("*not bold*"), html);
      assert(!html.includes("<strong>not bold"), html);
    }),
);

e2eTest(
  `structure-text.feature: An edit that would not read back is refused (${BROWSER})`,
  () =>
    withDoc("line one +\nline two\n", async (page) => {
      const before = await page.textContent("p.editable");
      await select(page, [" line two", 0]);
      await page.keyboard.type("x");
      assertEquals(await page.textContent("p.editable"), before);
      assertEquals(await hint(page), "M-19");
      assertEquals(await page.isDisabled("#save"), true);
    }),
);
