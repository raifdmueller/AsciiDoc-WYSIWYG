// UC-07, edit-box.feature (C-15, REQ-090, REQ-095): admonition paragraphs in a real browser with
// real keys and a real Git remote.
import { assert, assertEquals } from "@std/assert";
import type { Page } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import { BROWSER, e2eTest, select, withEditorPage } from "./editor-page.ts";

const INDEX = "Intro.\n\nNOTE: Short note.\n";
const styleSelect = '[data-control="style"]';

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

const saved = (f: Fixture) => f.git(f.remote, "show", "main:index.adoc") + "\n";

async function save(page: Page) {
  await page.keyboard.press("ControlOrMeta+s");
  await page.waitForFunction(() => document.getElementById("status")!.textContent === "Saved");
}

e2eTest(
  `edit-box.feature: An admonition paragraph shows as a box and its text is editable (${BROWSER})`,
  () =>
    withDoc(INDEX, async (page, f) => {
      const box = page.locator('p.admonition[role="note"]');
      assertEquals(await box.getAttribute("aria-label"), "Note");
      assertEquals(await box.textContent(), "Short note.");
      await select(page, ["Short note.", 10]);
      await page.keyboard.type(" here");
      await save(page);
      assertEquals(saved(f), INDEX.replace("Short note.", "Short note here."));
    }),
);

e2eTest(
  `edit-box.feature: An admonition paragraph changes its label (${BROWSER})`,
  () =>
    withDoc(INDEX, async (page, f) => {
      await select(page, ["Short note.", 3]);
      assertEquals(await page.inputValue(styleSelect), "NOTE");
      await page.selectOption(styleSelect, "IMPORTANT");
      // The caret stays in the box: typing goes on there.
      await page.keyboard.type("!");
      await save(page);
      assertEquals(saved(f), "Intro.\n\nIMPORTANT: Sho!rt note.\n");
    }),
);

e2eTest(
  `edit-box.feature: A paragraph becomes a note and back (${BROWSER})`,
  () =>
    withDoc(INDEX, async (page) => {
      await select(page, ["Intro.", 2]);
      await page.selectOption(styleSelect, "NOTE");
      assertEquals(await page.locator("p.admonition").count(), 2);
      assert(!(await page.isDisabled("#save")));
      await page.selectOption(styleSelect, "normal");
      assertEquals(await page.locator("p.admonition").count(), 1);
      assert(await page.isDisabled("#save"));
    }),
);
