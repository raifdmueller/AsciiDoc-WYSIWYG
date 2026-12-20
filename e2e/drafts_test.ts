// UC-01 2e, REQ-021 to REQ-024, ARCH-01: drafts in edit-paragraph.feature in a real browser.
import { assert, assertEquals } from "@std/assert";
import { type BrowserType, chromium, firefox, type Page, webkit } from "playwright-core";
import { createFixture, type Fixture } from "../backend/test/git-fixture.ts";
import { startBackend } from "./backend-process.ts";
import { BROWSER, e2eTest, openPage, withEditorPage } from "./editor-page.ts";
import {
  seedUnsavedChanges,
  storedUnsavedChanges,
  waitForUnsavedChanges,
} from "./browser-unsaved-changes.ts";

const INDEX = "First paragraph.\n\n++++\ncode\n++++\n\nSecond paragraph.\n";

function commit(f: Fixture) {
  f.git(f.clone, "add", "index.adoc");
  f.git(f.clone, "commit", "-q", "-m", "index");
  f.git(f.clone, "push", "-q");
  return Promise.resolve();
}

/** Opens index.adoc in the editor; the page keeps its local storage across reloads. */
function withIndex(fn: (page: Page) => Promise<void>) {
  return withEditorPage(
    { "index.adoc": INDEX },
    ["--doc", "index.adoc"],
    async ({ b, page, problems }) => {
      await openPage(page, b.url);
      await page.waitForSelector("body[data-state=document]");
      await fn(page);
      assertEquals(problems, []);
    },
    commit,
  );
}

async function typeMore(page: Page) {
  await page.click("p.editable >> nth=0");
  await page.keyboard.press("End");
  await page.keyboard.type(" More.");
  // REQ-021: the draft is written at most one second after the last change.
  await waitForUnsavedChanges(page, (drafts) => drafts.length === 1);
}

async function reload(page: Page) {
  await page.reload();
  await page.waitForSelector("body[data-state=document]");
}

async function assertDraftOffered(page: Page) {
  assertEquals(await page.getAttribute("#message", "data-message"), "M-13");
  assertEquals(await page.locator("#actions button").allTextContents(), [
    "Restore unsaved changes",
    "Discard",
  ]);
  // REQ-022: the writer decides before editing.
  assertEquals(await page.getAttribute(".ProseMirror", "contenteditable"), "false");
}

e2eTest(
  `edit-paragraph.feature: Unsaved text survives reloading the page (${BROWSER})`,
  () =>
    withIndex(async (page) => {
      await typeMore(page);
      await reload(page);
      await assertDraftOffered(page);
      assertEquals(await page.textContent("p.editable >> nth=0"), "First paragraph.");
      await page.click("[data-action=restore]");
      assertEquals(await page.textContent("p.editable >> nth=0"), "First paragraph. More.");
      assertEquals(await page.getAttribute(".ProseMirror", "contenteditable"), "true");
      assertEquals(await page.textContent("#status"), "Unsaved changes");
      assert(!(await page.isDisabled("#save")));
      assert(await page.isHidden("#message"));
    }),
);

e2eTest(
  `edit-paragraph.feature: Discarding a draft deletes it (${BROWSER})`,
  () =>
    withIndex(async (page) => {
      await typeMore(page);
      await reload(page);
      await page.click("[data-action=discard]");
      assert(await page.isHidden("#actions"));
      assertEquals(await page.getAttribute(".ProseMirror", "contenteditable"), "true");
      // The delete is an IndexedDB transaction; a reload before it commits may keep the draft (R-59).
      await waitForUnsavedChanges(page, (drafts) => drafts.length === 0);
      await reload(page);
      assert(await page.isHidden("#message"));
      assertEquals(await storedUnsavedChanges(page), {});
    }),
);

e2eTest(
  `edit-paragraph.feature: A draft for an outdated version is not applied (${BROWSER})`,
  () =>
    withIndex(async (page) => {
      await seedUnsavedChanges(page, "index.adoc", {
        baseRevision: "sha256:" + "9".repeat(64),
        content: "Old words.\n",
      });
      await reload(page);
      await assertDraftOffered(page);
      await page.click("[data-action=restore]");
      await page.waitForSelector("#message[data-message=M-07]");
      // UC-06 5e, Fagan C-05: the toolbar follows the outdated draft at once.
      assert(await page.isDisabled('[data-control="open"]'));
      assertEquals(await page.textContent("p.editable >> nth=0"), "First paragraph.");
      assertEquals(await page.locator("#actions button").allTextContents(), [
        "Keep a copy of my text",
        "Discard",
      ]);
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.click("[data-action=keep-copy]"),
      ]);
      assertEquals(download.suggestedFilename(), "index.adoc");
      assertEquals(await Deno.readTextFile((await download.path())!), "Old words.\n");
    }),
);

const TYPES: Record<string, BrowserType> = { chromium, firefox, webkit };

e2eTest(
  `edit-paragraph.feature: Unsaved text survives a backend restart (${BROWSER})`,
  async () => {
    const f = await createFixture();
    await Deno.writeTextFile(`${f.clone}/index.adoc`, INDEX);
    await commit(f);
    // REQ-042: without --port the backend listens on the same port, so the browser origin stays.
    // REQ-046: the new editor URL in the same tab starts the page again.
    const args = ["serve", "--project", f.clone, "--doc", "index.adoc"];
    let b = await startBackend(args);
    const browser = await TYPES[BROWSER].launch();
    try {
      const page = await (await browser.newContext()).newPage();
      await openPage(page, b.url);
      await page.waitForSelector("body[data-state=document]");
      await typeMore(page);
      const first = b;
      await first.stop();
      b = await startBackend(args);
      assertEquals(b.port, first.port);
      assert(b.token !== first.token);
      // The new URL differs only in its fragment: the page must start again by itself.
      await page.evaluate(() => (document.body.dataset.stale = "true"));
      await openPage(page, b.url);
      await page.waitForSelector("body[data-state=document]:not([data-stale])");
      await assertDraftOffered(page);
    } finally {
      await browser.close();
      await b.stop();
      await f.cleanup();
    }
  },
);
