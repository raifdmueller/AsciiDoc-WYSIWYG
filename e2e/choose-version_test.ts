// UC-11, SUC-08 in R2, REQ-117 to REQ-119: choose-version.feature in a real browser against a real
// Git remote, where a developer pushes while the writer edits.
import { assert, assertEquals } from "@std/assert";
import type { Page } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import { BROWSER, e2eTest, openPage, withEditorPage } from "./editor-page.ts";

const DOC = "Alpha.\n\nBeta.\n\nGamma.\n";

function withDoc(content: string, fn: (page: Page, f: Fixture) => Promise<void>) {
  return withEditorPage(
    { "index.adoc": content },
    ["--doc", "index.adoc"],
    async ({ f, b, page, problems }) => {
      await openPage(page, b.url);
      await page.waitForSelector("body[data-state=document]");
      await fn(page, f);
      // The conflict answer is a 409, which the browser reports on the console.
      assertEquals(problems.filter((p) => !/status of 409/.test(p)), []);
    },
    (f) => {
      f.git(f.clone, "add", "index.adoc");
      f.git(f.clone, "commit", "-q", "-m", "index");
      f.git(f.clone, "push", "-q");
      return Promise.resolve();
    },
  );
}

/** A developer pushes `content` as the new index.adoc. */
async function developerPushes(f: Fixture, content: string) {
  const dev = `${f.dir}/developer`;
  try {
    await Deno.stat(dev);
    f.git(dev, "pull", "-q");
  } catch {
    f.git(f.dir, "clone", "-q", f.remote, dev);
  }
  await Deno.writeTextFile(`${dev}/index.adoc`, content);
  f.git(dev, "commit", "-q", "-am", "developer");
  f.git(dev, "push", "-q");
}

/** Replaces the last character of paragraph `index` (its full stop) by `text`. */
async function endWith(page: Page, index: number, text: string) {
  await page.locator("p.editable").nth(index).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Backspace");
  await page.keyboard.type(text);
}

const paragraphs = (page: Page) => page.locator("#editor p.editable").allTextContents();
const remote = (f: Fixture) => f.git(f.remote, "show", "main:index.adoc");

/** The background: a developer changed Alpha and Gamma, the writer Alpha and Beta, then saves. */
async function conflict(page: Page, f: Fixture) {
  await developerPushes(f, "Alpha dev.\n\nBeta.\n\nGamma dev.\n");
  await endWith(page, 0, " mine.");
  await endWith(page, 1, " mine.");
  await page.click("#save");
  await page.waitForSelector("#choose-dialog[open]");
}

/** The texts of one side of every conflict in the dialog. */
const side = (page: Page, which: "ours" | "theirs") =>
  page.locator(`#choose-list .choose-${which} .choose-text`).allTextContents();

e2eTest(
  `choose-version.feature: Both versions of an overlapping block show side by side (${BROWSER})`,
  () =>
    withDoc(DOC, async (page, f) => {
      await conflict(page, f);
      assertEquals(await page.getAttribute("#message", "data-message"), "M-24");
      assertEquals(await side(page, "ours"), ["Alpha mine."]);
      assertEquals(await side(page, "theirs"), ["Alpha dev."]);
      assert(await page.isDisabled("#choose-use"));
      // Both versions are shown as the editor shows them, and neither can be edited.
      assertEquals(
        await page.locator("#choose-list .ProseMirror[contenteditable=false]").count(),
        2,
      );
      assertEquals(await page.getAttribute("#editor .ProseMirror", "contenteditable"), "false");
      assertEquals(remote(f), "Alpha dev.\n\nBeta.\n\nGamma dev.");
    }),
);

e2eTest(
  `choose-version.feature: The chosen versions are merged and shown before saving (${BROWSER})`,
  () =>
    withDoc(DOC, async (page, f) => {
      await conflict(page, f);
      await page.check("#choose-list input[value=theirs]");
      await page.click("#choose-use");
      await page.waitForSelector("#message[data-message=M-14]");
      assert(
        !(await page.locator("#choose-dialog").evaluate((d) => (d as HTMLDialogElement).open)),
      );
      assertEquals(await paragraphs(page), ["Alpha dev.", "Beta mine.", "Gamma dev."]);
      assertEquals(await page.textContent("#status"), "Unsaved changes");
      assertEquals(await page.getAttribute("#editor .ProseMirror", "contenteditable"), "true");
      await page.click("#save");
      await page.waitForFunction(() => document.getElementById("status")!.textContent === "Saved");
      assertEquals(remote(f), "Alpha dev.\n\nBeta mine.\n\nGamma dev.");
    }),
);

e2eTest(
  `choose-version.feature: Keep mine for all (${BROWSER})`,
  () =>
    withDoc(DOC, async (page, f) => {
      await conflict(page, f);
      await page.click("#choose-all-mine");
      await page.click("#choose-use");
      await page.waitForSelector("#message[data-message=M-14]");
      assertEquals(await paragraphs(page), ["Alpha mine.", "Beta mine.", "Gamma dev."]);
    }),
);

e2eTest(
  `choose-version.feature: The writer can keep a copy before choosing theirs (${BROWSER})`,
  () =>
    withDoc(DOC, async (page, f) => {
      await conflict(page, f);
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.click("#choose-copy"),
      ]);
      assertEquals(download.suggestedFilename(), "index.adoc");
      assertEquals(
        await Deno.readTextFile((await download.path())!),
        "Alpha mine.\n\nBeta mine.\n\nGamma.\n",
      );
      // The dialog stays open: the writer still chooses.
      await page.waitForSelector("#choose-dialog[open]");
    }),
);

e2eTest(
  `choose-version.feature: A conflict inside a box covers the whole box (${BROWSER})`,
  () =>
    withDoc("****\nOne.\n\nTwo.\n****\n", async (page, f) => {
      await developerPushes(f, "****\nOne dev.\n\nTwo.\n****\n");
      await endWith(page, 1, " mine.");
      await page.click("#save");
      await page.waitForSelector("#message[data-message=M-14]");
      await developerPushes(f, "****\nOne dev.\n\nTwo dev.\n****\n");
      await page.click("#save");
      await page.waitForSelector("#choose-dialog[open]");
      assertEquals(await page.locator("#choose-list .choose-conflict").count(), 1);
      for (const which of ["ours", "theirs"] as const) {
        const text = page.locator(`#choose-list .choose-${which} .choose-text`);
        // The whole box: drawn as a box, with both of its paragraphs.
        assertEquals(await text.locator(".fence-open[data-box=sidebar]").count(), 1);
        assertEquals(await text.locator("[role=group][aria-label=Sidebar]").count(), 1);
        assertEquals(await text.locator("p.editable").count(), 2);
      }
      assertEquals(await side(page, "ours"), ["One dev.Two mine."]);
      assertEquals(await side(page, "theirs"), ["One dev.Two dev."]);
      // REQ-090: the views own their blocks by ids of their own; no id is on the page twice.
      const ids = await page.locator("[id]").evaluateAll((all) => all.map((e) => e.id));
      assertEquals(ids.length, new Set(ids).size);
    }),
);

e2eTest(
  `choose-version.feature: Cancel returns to the conflict message (${BROWSER})`,
  () =>
    withDoc(DOC, async (page, f) => {
      await conflict(page, f);
      await page.click("#choose-cancel");
      await page.waitForSelector("#message[data-message=M-07]");
      assertEquals(
        await page.locator("#actions button").allTextContents(),
        ["Keep a copy of my text", "Load the latest version", "Hand over to a developer"],
      );
      assertEquals(await page.getAttribute("#editor .ProseMirror", "contenteditable"), "false");
      assertEquals(await paragraphs(page), ["Alpha mine.", "Beta mine.", "Gamma."]);
    }),
);

e2eTest(
  `choose-version.feature: Too many conflicts fall back to the conflict message (${BROWSER})`,
  () => {
    const doc = Array.from({ length: 101 }, (_, i) => `P${i + 1}.`).join("\n\n") + "\n";
    return withDoc(doc, async (page, f) => {
      await developerPushes(f, doc.replace(/^P(\d*[13579])\.$/gm, "P$1 dev."));
      for (let i = 0; i < 101; i += 2) await endWith(page, i, " mine.");
      await page.click("#save");
      await page.waitForSelector("#message[data-message=M-07]");
      assert(
        !(await page.locator("#choose-dialog").evaluate((d) => (d as HTMLDialogElement).open)),
      );
    });
  },
);

e2eTest(
  `choose-version.feature: An overlapping table shows as a table on both sides (${BROWSER})`,
  () =>
    withDoc("|===\n|a |b\n\n|c |d\n|===\n", async (page, f) => {
      await developerPushes(f, "|===\n|a |b\n\n|c |d dev\n|===\n");
      await page.locator("#editor td").last().click();
      await page.keyboard.press("End");
      await page.keyboard.type(" mine");
      await page.click("#save");
      await page.waitForSelector("#choose-dialog[open]");
      const cells = (which: string) =>
        page.locator(`#choose-list .choose-${which} table .cell`).allTextContents();
      assertEquals(await cells("ours"), ["a", "b", "c", "d mine"]);
      assertEquals(await cells("theirs"), ["a", "b", "c", "d dev"]);
    }),
);

e2eTest(
  `REQ-119: Escape in the choose dialog cancels the choice (${BROWSER})`,
  () =>
    withDoc(DOC, async (page, f) => {
      await conflict(page, f);
      await page.keyboard.press("Escape");
      await page.waitForSelector("#message[data-message=M-07]");
      assert(
        !(await page.locator("#choose-dialog").evaluate((d) => (d as HTMLDialogElement).open)),
      );
    }),
);
