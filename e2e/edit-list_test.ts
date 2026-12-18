// UC-05, REQ-063 to REQ-067, BR-25: edit-list.feature in a real browser against a real Git remote:
// the keys and the list controls as the browser delivers them, and the markers the CSS draws.
import { assertEquals } from "@std/assert";
import type { Page } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import { BROWSER, e2eTest, openPage, select, withEditorPage } from "./editor-page.ts";

const DOC = "Intro.\n\n- first\n- second\n** nested\n";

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

async function save(page: Page, f: Fixture): Promise<string> {
  await page.click("#save");
  await page.waitForFunction(() => document.getElementById("status")!.textContent === "Saved");
  // The fixture's git helper trims its output: the final newline is not compared.
  return f.git(f.remote, "show", "main:index.adoc") + "\n";
}

/** Each item as level, the marker the CSS draws before it, and its text. */
const items = (page: Page) =>
  page.$$eval(".ProseMirror .item", (nodes) =>
    nodes.map((n) => {
      const marker = getComputedStyle(n, "::before").content.replace(/^"|"$/g, "");
      return `${n.getAttribute("data-level")}${marker}${n.textContent}`;
    }));

/** Items whose marker lies outside their own box, which paint containment clips. */
const outside = (page: Page) =>
  page.$$eval(".ProseMirror .item", (nodes) =>
    nodes.flatMap((n) => {
      const marker = getComputedStyle(n, "::before");
      const left = parseFloat(marker.left);
      const right = left + parseFloat(marker.width);
      return left >= 0 && right <= n.clientWidth ? [] : [n.textContent];
    }));

e2eTest(
  `edit-list.feature: Tab indents an item by one level (${BROWSER})`,
  () =>
    withDoc(DOC, async (page, f) => {
      await select(page, ["second", 0]);
      await page.keyboard.press("Tab");
      assertEquals(await save(page, f), "Intro.\n\n- first\n** second\n*** nested\n");
    }),
);

e2eTest(
  `edit-list.feature: Enter adds an item and keeps the list's markers (${BROWSER})`,
  () =>
    withDoc(DOC, async (page, f) => {
      await select(page, ["first", 5]);
      await page.keyboard.press("Enter");
      await page.keyboard.type("between");
      assertEquals(await save(page, f), "Intro.\n\n- first\n- between\n- second\n** nested\n");
    }),
);

e2eTest(
  `edit-list.feature: A paragraph becomes a numbered list, kept apart from the bulleted list (${BROWSER})`,
  () =>
    withDoc(DOC, async (page, f) => {
      await select(page, ["Intro.", 0]);
      await page.click('[data-control="numbered"]');
      assertEquals(
        await page.getAttribute('[data-control="numbered"]', "aria-pressed"),
        "true",
      );
      assertEquals(await save(page, f), ". Intro.\n\n//-\n\n- first\n- second\n** nested\n");
    }),
);

e2eTest(
  `BR-25: the editor draws markers per level (${BROWSER})`,
  () =>
    withDoc(". one\n. two\n.. inner\n\n//-\n\n* dot\n** ring\n", async (page) => {
      const shown = await items(page);
      assertEquals(shown.slice(3), ["1•dot", "2◦ring"]);
      // Numbers come from CSS counters; computed styles give only their declaration.
      assertEquals(shown.slice(0, 3).map((s) => s[0] + s.slice(-3)), ["1one", "1two", "2ner"]);
      // REQ-082: blocks contain their paint, so a marker outside the block's box is not drawn.
      assertEquals(await outside(page), []);
      // Style containment scopes counters to the block in WebKit, which then numbers every item 0.
      assertEquals(
        await page.$$eval(
          '.ProseMirror .item[data-list="numbered"]',
          (nodes) => nodes.map((n) => getComputedStyle(n).getPropertyValue("content-visibility")),
        ),
        ["visible", "visible", "visible"],
      );
    }),
);

/** REQ-089: each item as text, level, position and set size, as assistive technology gets them. */
const semantics = (page: Page) =>
  page.$$eval(".ProseMirror .item", (nodes) =>
    nodes.map((n) =>
      [
        n.textContent,
        n.getAttribute("role"),
        n.getAttribute("aria-level"),
        `${n.getAttribute("aria-posinset")}/${n.getAttribute("aria-setsize")}`,
      ].join(" ")
    ));

e2eTest(
  `edit-list.feature: Screen readers get the list, its length and each item's level (${BROWSER})`,
  () =>
    withDoc(DOC, async (page) => {
      // The browser's accessibility tree: one list that owns the three items, in order. The
      // markers the CSS draws are part of each item's text.
      assertEquals(
        await page.locator(".ProseMirror").ariaSnapshot(),
        [
          "- paragraph: Intro.",
          "- list:",
          "  - listitem [level=1]: • first",
          "  - listitem [level=1]: • second",
          "  - listitem [level=2]: ◦ nested",
        ].join("\n"),
      );
      assertEquals(await semantics(page), [
        "first listitem 1 1/2",
        "second listitem 1 2/2",
        "nested listitem 2 1/1",
      ]);
      await select(page, ["second", 0]);
      await page.keyboard.press("Tab");
      assertEquals(await semantics(page), [
        "first listitem 1 1/1",
        "second listitem 2 1/1",
        "nested listitem 3 1/1",
      ]);
      assertEquals(await items(page), ["1•first", "2◦second", "3▪nested"]);
    }),
);
