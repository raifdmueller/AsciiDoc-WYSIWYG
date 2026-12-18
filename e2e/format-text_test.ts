// UC-04, BR-19 to BR-23, REQ-061, REQ-075, REQ-081: format-text.feature in a real browser against
// a real Git remote (the parts of #28: text around formatting and inline atoms).
import Asciidoctor from "@asciidoctor/core";
import { assert, assertEquals } from "@std/assert";
import type { Page } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import { BROWSER, e2eTest, openPage, select, withEditorPage } from "./editor-page.ts";

const DOC = "Some *bold* words, see <<intro>> and\nhttps://example.com[the site].\n";

/** Opens `content` as index.adoc, committed and pushed, in the editor. */
function withDoc(content: string, fn: (page: Page, f: Fixture) => Promise<void>) {
  return withEditorPage(
    { "index.adoc": content },
    ["--doc", "index.adoc"],
    async ({ f, b, page, problems }) => {
      await openPage(page, b.url);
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
        // The page's own stylesheet, script and icon are the only elements with such attributes.
        const navigable = await page.$$eval(
          "[href], [src], [action], [formaction]",
          (els) => els.map((e) => e.outerHTML.slice(0, 80)),
        );
        assertEquals(navigable.length, 3, navigable.join("\n"));
        assert(
          navigable.every((e) => /\/(app\.(css|js)|favicon\.svg)"/.test(e)),
          navigable.join("\n"),
        );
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

// #31: formatting and the link dialog in the browser.

const dialogOpen = (page: Page) => page.$eval("#link-dialog", (d) => (d as HTMLDialogElement).open);

e2eTest(
  `format-text.feature: Making a word bold changes one line (${BROWSER})`,
  () =>
    withDoc(DOC, async (page, f) => {
      await select(page, ["words", 0], ["words", 5]);
      await page.keyboard.press("ControlOrMeta+b");
      assertEquals(await page.textContent(".ProseMirror strong >> nth=1"), "words");
      const [first, second] = await save(page, f);
      assertEquals(first, "Some *bold* *words*, see <<intro>> and");
      assertEquals(second, "https://example.com[the site].");
    }),
);

e2eTest(
  `format-text.feature: Adding a link (${BROWSER})`,
  () =>
    withDoc(DOC, async (page, f) => {
      await select(page, ["words", 1], ["words", 5]);
      await page.keyboard.press("ControlOrMeta+k");
      assert(await dialogOpen(page));
      // A selection needs no link text; the address field has the focus.
      assertEquals(await page.isVisible("#link-text"), false);
      await page.keyboard.type("https://docs.example.com/x");
      await page.keyboard.press("Enter");
      assertEquals(await dialogOpen(page), false);
      assertEquals(
        await page.getAttribute('.link:has-text("words")', "title"),
        "https://docs.example.com/x",
      );
      const [first] = await save(page, f);
      assertEquals(first, "Some *bold* https://docs.example.com/x[words], see <<intro>> and");
    }),
);

e2eTest(
  `format-text.feature: Invalid link input keeps the dialog open (${BROWSER})`,
  () =>
    withDoc(DOC, async (page) => {
      const before = await snapshot(page);
      await select(page, [" and ", 4]);
      await page.click('[data-control="link"]');
      assert(await dialogOpen(page));
      await page.keyboard.type("words");
      await page.fill("#link-address", "ftp://example.com");
      await page.click("#link-dialog button[type=submit]");
      assertEquals(await page.getAttribute("#link-error", "data-message"), "M-15");
      assert(await dialogOpen(page));
      await page.fill("#link-text", "wo*rds");
      await page.fill("#link-address", "https://example.com");
      await page.keyboard.press("Enter");
      assertEquals(await page.getAttribute("#link-error", "data-message"), "M-16");
      assert(await dialogOpen(page));
      // Escape closes the dialog and changes nothing.
      await page.keyboard.press("Escape");
      assertEquals(await dialogOpen(page), false);
      assertEquals(await snapshot(page), before);
      assertEquals(await page.isDisabled("#save"), true);
    }),
);

e2eTest(
  `format-text.feature: Markup characters cannot be typed into link text (${BROWSER})`,
  () =>
    withDoc(DOC, async (page) => {
      const before = await snapshot(page);
      await select(page, ["the site", 3]);
      await page.keyboard.type("*");
      assertEquals(await snapshot(page), before);
      assertEquals(await hint(page), "M-16");
      assertEquals(await page.isDisabled("#save"), true);
    }),
);

e2eTest(
  `format-text.feature: Formatting is disabled inside link text (${BROWSER})`,
  () =>
    withDoc(DOC, async (page) => {
      await select(page, ["the site", 2]);
      for (const id of ["bold", "italic", "monospace"]) {
        assertEquals(await page.isDisabled(`[data-control="${id}"]`), true, id);
      }
      assertEquals(await page.getAttribute('[data-control="link"]', "aria-pressed"), "true");
    }),
);

e2eTest(
  `format-text.feature: Removing a link keeps its text (${BROWSER})`,
  () =>
    withDoc(DOC, async (page, f) => {
      await select(page, ["the site", 2]);
      await page.keyboard.press("ControlOrMeta+k");
      assertEquals(await page.inputValue("#link-address"), "https://example.com");
      await page.click("#link-remove");
      assertEquals(await dialogOpen(page), false);
      assertEquals(await page.$$eval(".ProseMirror .link", (els) => els.length), 0);
      const [, second] = await save(page, f);
      assertEquals(second, "the site.");
    }),
);

e2eTest(
  `REQ-081, REQ-061: links and inline atoms stand out from the text around them (${BROWSER})`,
  () =>
    withDoc(DOC, async (page) => {
      const style = (selector: string) =>
        page.$eval(selector, (e) => {
          const s = getComputedStyle(e);
          return { color: s.color, line: s.textDecorationLine, background: s.backgroundColor };
        });
      const text = await style("p.editable");
      const link = await style(".ProseMirror .link");
      assert(link.line.includes("underline"), JSON.stringify(link));
      assert(link.color !== text.color, JSON.stringify({ link, text }));
      const atom = await style(".ProseMirror .atom");
      assert(atom.background !== text.background, JSON.stringify({ atom, text }));
    }),
);
