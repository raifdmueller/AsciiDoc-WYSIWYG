// SUC-08, SM-02 Merging, REQ-072, REQ-073: auto-merge.feature in a real browser against a real Git
// remote, where a developer pushes while the writer edits.
import { assert, assertEquals } from "@std/assert";
import type { Page } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import { BROWSER, e2eTest, withEditorPage } from "./editor-page.ts";

const DOC = "Alpha.\n\nBeta.\n\nGamma.\n";

function withDoc(fn: (page: Page, f: Fixture) => Promise<void>) {
  return withEditorPage(
    { "guide.adoc": DOC },
    ["--doc", "guide.adoc"],
    async ({ f, b, page, problems }) => {
      await page.goto(b.url);
      await page.waitForSelector("body[data-state=document]");
      await fn(page, f);
      // The conflict answer is a 409, which the browser reports on the console.
      assertEquals(problems.filter((p) => !/status of 409/.test(p)), []);
    },
    (f) => {
      f.git(f.clone, "add", "guide.adoc");
      f.git(f.clone, "commit", "-q", "-m", "guide");
      f.git(f.clone, "push", "-q");
      return Promise.resolve();
    },
  );
}

/** A developer pushes `content` as the new guide.adoc, or deletes it. */
async function developerPushes(f: Fixture, content: string | null) {
  const dev = `${f.dir}/developer`;
  f.git(f.dir, "clone", "-q", f.remote, dev);
  if (content === null) f.git(dev, "rm", "-q", "guide.adoc");
  else await Deno.writeTextFile(`${dev}/guide.adoc`, content);
  f.git(dev, "commit", "-q", "-am", "developer");
  f.git(dev, "push", "-q");
}

async function typeAtEnd(page: Page, paragraph: number, text: string) {
  await page.locator("p.editable").nth(paragraph).click();
  await page.keyboard.press("End");
  await page.keyboard.type(text);
}

const paragraphs = (page: Page) => page.locator("p.editable").allTextContents();
const remoteSubjects = (f: Fixture) => f.git(f.remote, "log", "--format=%s", "main").split("\n");

e2eTest(
  `auto-merge.feature: Changes in different blocks are merged and shown before saving (${BROWSER})`,
  () =>
    withDoc(async (page, f) => {
      await developerPushes(f, "Alpha.\n\nBeta.\n\nGamma changed.\n");
      await typeAtEnd(page, 0, " Changed.");
      await page.click("#save");
      await page.waitForSelector("#message[data-message=M-14]");
      assertEquals(await paragraphs(page), ["Alpha. Changed.", "Beta.", "Gamma changed."]);
      assertEquals(await page.textContent("#status"), "Unsaved changes");
      assertEquals(await page.getAttribute(".ProseMirror", "contenteditable"), "true");
      assertEquals(remoteSubjects(f)[0], "developer"); // nothing saved without the writer
      await page.click("#save");
      await page.waitForFunction(() => document.getElementById("status")!.textContent === "Saved");
      assertEquals(
        f.git(f.remote, "show", "main:guide.adoc"),
        "Alpha. Changed.\n\nBeta.\n\nGamma changed.",
      );
      assertEquals(remoteSubjects(f).slice(0, 2), ["Update guide.adoc", "developer"]);
    }),
);

e2eTest(
  `auto-merge.feature: A merge starts an empty undo history (${BROWSER})`,
  () =>
    withDoc(async (page, f) => {
      await developerPushes(f, "Alpha.\n\nBeta.\n\nGamma changed.\n");
      await typeAtEnd(page, 0, " Changed.");
      assert(!(await page.isDisabled("[data-control=undo]")));
      await page.click("#save");
      await page.waitForSelector("#message[data-message=M-14]");
      assert(await page.isDisabled("[data-control=undo]"));
    }),
);

e2eTest(
  `auto-merge.feature: Changes to the same block are a conflict (${BROWSER})`,
  () =>
    withDoc(async (page, f) => {
      await developerPushes(f, "Alpha.\n\nBeta from dev.\n\nGamma.\n");
      await typeAtEnd(page, 1, " From writer.");
      await page.click("#save");
      await page.waitForSelector("#message[data-message=M-07]");
      assertEquals(await paragraphs(page), ["Alpha.", "Beta. From writer.", "Gamma."]);
      assertEquals(await page.getAttribute(".ProseMirror", "contenteditable"), "false");
      assertEquals(
        f.git(f.remote, "show", "main:guide.adoc"),
        "Alpha.\n\nBeta from dev.\n\nGamma.",
      );
    }),
);

e2eTest(
  `auto-merge.feature: Identical changes are taken once (${BROWSER})`,
  () =>
    withDoc(async (page, f) => {
      await developerPushes(f, "Alpha.\n\nBeta. Same.\n\nGamma.\n");
      await typeAtEnd(page, 1, " Same.");
      await page.click("#save");
      await page.waitForSelector("#message[data-message=M-14]");
      assertEquals(await page.textContent("#status"), "");
      assert(await page.isDisabled("#save"));
      assertEquals(remoteSubjects(f)[0], "developer");
    }),
);

e2eTest(
  `auto-merge.feature: A deleted document cannot be merged (${BROWSER})`,
  () =>
    withDoc(async (page, f) => {
      await developerPushes(f, null);
      await typeAtEnd(page, 0, " Changed.");
      await page.click("#save");
      await page.waitForSelector("#message[data-message=M-07]");
      assertEquals(await paragraphs(page), ["Alpha. Changed.", "Beta.", "Gamma."]);
    }),
);
