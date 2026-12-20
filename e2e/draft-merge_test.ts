// fixes-r3.feature, UC-01-R3 1b, BR-53, BR-79, BR-127, BR-128 (#83): unsaved changes kept in
// IndexedDB with their base text, merged on restore, in a real browser against a real Git remote.
import { assert, assertEquals } from "@std/assert";
import type { Page } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import {
  refuseStoring,
  seedLegacyUnsavedChanges,
  storedUnsavedChanges,
  waitForUnsavedChanges,
} from "./browser-unsaved-changes.ts";
import { BROWSER, e2eTest, openPage, withEditorPage } from "./editor-page.ts";

/** Opens index.adoc with `content`, committed and pushed. */
function withIndex(content: string, fn: (page: Page, f: Fixture, url: string) => Promise<void>) {
  return withEditorPage(
    { "index.adoc": content },
    ["--doc", "index.adoc"],
    async ({ f, b, page, problems }) => {
      await openPage(page, b.url);
      await page.waitForSelector("body[data-state=document]");
      await fn(page, f, b.url);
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

async function typeAtEnd(page: Page, nth: number, text: string) {
  await page.click(`p.editable >> nth=${nth}`);
  await page.keyboard.press("End");
  await page.keyboard.type(text);
}

const paragraphs = (page: Page) => page.locator("#editor p.editable").allTextContents();

e2eTest(
  `fixes-r3.feature: Unsaved changes of an older version are merged (${BROWSER})`,
  () =>
    withIndex("Alpha.\n\nBeta.\n", async (page, f, url) => {
      await typeAtEnd(page, 1, " mine");
      await waitForUnsavedChanges(page, (drafts) =>
        drafts.some((d) => d.content.includes("Beta. mine")));
      const context = page.context();
      await page.close();
      // A developer changes another paragraph and pushes it while the writer is away.
      await Deno.writeTextFile(`${f.clone}/index.adoc`, "Alpha dev.\n\nBeta.\n");
      f.git(f.clone, "commit", "-q", "-am", "developer");
      f.git(f.clone, "push", "-q");
      const again = await context.newPage();
      await openPage(again, url);
      await again.waitForSelector("#message[data-message=M-13]");
      await again.click("[data-action=restore]");
      await again.waitForSelector("#message[data-message=M-14]");
      assertEquals(await paragraphs(again), ["Alpha dev.", "Beta. mine"]);
      assertEquals(await again.textContent("#status"), "Unsaved changes");
      assertEquals(await again.getAttribute(".ProseMirror", "contenteditable"), "true");
      // BR-53: the draft now starts from the loaded version.
      const [draft] = await waitForUnsavedChanges(again, (d) =>
        d[0]?.baseText === "Alpha dev.\n\nBeta.\n");
      assertEquals(draft.content, "Alpha dev.\n\nBeta. mine\n");
    }),
);

e2eTest(
  `BR-53, UC-11: unsaved changes that touch a paragraph changed meanwhile let the writer choose (${BROWSER})`,
  () =>
    withIndex("Alpha.\n\nBeta.\n", async (page, f, url) => {
      await typeAtEnd(page, 0, " mine");
      await waitForUnsavedChanges(page, (drafts) =>
        drafts.some((d) => d.content.includes("Alpha. mine")));
      const context = page.context();
      await page.close();
      await Deno.writeTextFile(`${f.clone}/index.adoc`, "Alpha dev.\n\nBeta.\n");
      f.git(f.clone, "commit", "-q", "-am", "developer");
      f.git(f.clone, "push", "-q");
      const again = await context.newPage();
      await openPage(again, url);
      await again.waitForSelector("#message[data-message=M-13]");
      await again.click("[data-action=restore]");
      await again.waitForSelector("#choose-dialog[open]");
      // The writer sees their own text behind the choice.
      assertEquals(await paragraphs(again), ["Alpha. mine", "Beta."]);
      await again.click("#choose-all-mine");
      await again.click("#choose-use");
      await again.waitForSelector("#message[data-message=M-14]");
      assertEquals(await paragraphs(again), ["Alpha. mine", "Beta."]);
    }),
);

e2eTest(
  `fixes-r3.feature: Unsaved changes kept before R3 are refused as before (${BROWSER})`,
  () =>
    withIndex("Alpha.\n\nBeta.\n", async (page) => {
      await seedLegacyUnsavedChanges(page, "index.adoc", {
        baseRevision: "sha256:" + "9".repeat(64),
        content: "Alpha.\n\nOld words.\n",
      });
      await page.reload();
      await page.waitForSelector("#message[data-message=M-13]");
      // The draft moved into IndexedDB, without a base text, and left localStorage.
      const drafts = Object.values(await storedUnsavedChanges(page));
      assertEquals(drafts.map((d) => [d.content, d.baseText]), [[
        "Alpha.\n\nOld words.\n",
        undefined,
      ]]);
      assertEquals(await page.evaluate(() => localStorage.length), 0);
      await page.click("[data-action=restore]");
      await page.waitForSelector("#message[data-message=M-07]");
      assertEquals(await paragraphs(page), ["Alpha.", "Beta."]);
    }),
);

e2eTest(
  `fixes-r3.feature: A browser that refuses to store unsaved changes says so (${BROWSER})`,
  () =>
    withIndex("Alpha.\n\nBeta.\n", async (page) => {
      await refuseStoring(page);
      await typeAtEnd(page, 0, " mine");
      await page.waitForSelector("#message[data-message=M-20]", { timeout: 2_000 });
      assertEquals(await paragraphs(page), ["Alpha. mine", "Beta."]);
    }),
);

e2eTest(
  `BR-79: unsaved changes of a document larger than localStorage holds survive a reload (${BROWSER})`,
  () => {
    // 3 MiB of text: the draft with its base text takes 6 MiB, more than localStorage keeps (5 MiB).
    const line = "x".repeat(99) + "\n";
    const big = "Alpha.\n\n....\n" + line.repeat(3 * 1024 * 1024 / 100) + "....\n";
    return withIndex(big, async (page) => {
      await typeAtEnd(page, 0, " mine");
      // The last keystroke must be stored, not only the first: a reload drops a write still queued.
      await waitForUnsavedChanges(
        page,
        (drafts) => drafts.length === 1 && drafts[0].content.startsWith("Alpha. mine\n"),
        10_000,
      );
      assert(await page.isHidden("#message"));
      await page.reload();
      await page.waitForSelector("#message[data-message=M-13]", { timeout: 30_000 });
      await page.click("[data-action=restore]");
      await page.waitForFunction(
        () => document.querySelector("p.editable")?.textContent === "Alpha. mine",
      );
    });
  },
);
