// fixes-r2.feature: fixes from the R1 backlog, in a real browser against a real Git remote.
import { assertEquals } from "@std/assert";
import type { Page } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import { BROWSER, e2eTest, openPage, select, withEditorPage } from "./editor-page.ts";

/** Opens `name` with `content`, committed and pushed. */
function withDoc(
  name: string,
  content: string,
  fn: (page: Page, f: Fixture) => Promise<void>,
  prepare: (f: Fixture) => Promise<void> = () => Promise.resolve(),
) {
  return withEditorPage(
    { [name]: content },
    ["--doc", name],
    async ({ f, b, page, problems }) => {
      await openPage(page, b.url);
      await page.waitForSelector("body[data-state=document]");
      await fn(page, f);
      assertEquals(problems.filter((p) => !/status of 409/.test(p)), []);
    },
    (f) => {
      f.git(f.clone, "add", name);
      f.git(f.clone, "commit", "-q", "-m", name);
      f.git(f.clone, "push", "-q");
      return prepare(f);
    },
  );
}

e2eTest(
  `fixes-r2.feature: A Markdown-style quote stays read-only (${BROWSER})`,
  () =>
    withDoc("q.adoc", "> quoted text\n", async (page) => {
      const block = page.locator(".readonly");
      assertEquals(await block.count(), 1);
      assertEquals(await block.locator("pre").textContent(), "> quoted text");
      assertEquals(await page.locator("p.editable", { hasText: "quoted text" }).count(), 0);
    }),
);

e2eTest(
  `fixes-r2.feature: No paragraph can be typed between blocks of one list (${BROWSER})`,
  () =>
    withDoc("steps.adoc", ". Step one\n+\n--\ninside\n--\n\n. Step two\n", async (page) => {
      // Into the gap from the read-only item "Step two": the arrow key goes to the place before it.
      await page.getByText("Step two").click();
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.type("X");
      assertEquals(await page.locator(".ProseMirror > p").count(), 0);
    }),
);

e2eTest(
  `fixes-r2.feature: A plus sign between words keeps a list editable (${BROWSER})`,
  () =>
    withDoc("index.adoc", "* Press Shift+Tab.\n* Done.\n", async (page) => {
      assertEquals(await page.locator(".readonly").count(), 0);
      assertEquals(await page.locator(".item").allTextContents(), ["Press Shift+Tab.", "Done."]);
    }),
);

e2eTest(
  `fixes-r2.feature: Input while saving does not reach the screen (${BROWSER})`,
  () =>
    withDoc("index.adoc", "Some text.\n", async (page) => {
      const text = page.locator("p.editable");
      await text.click();
      await page.keyboard.press("End");
      await page.keyboard.type(" Mine.");
      await page.click("#save");
      assertEquals(await page.textContent("#status"), "Saving…");
      // Input reaches the editor anyway, as a stale contenteditable or an IME may let it.
      await page.$eval(".ProseMirror", (e) => e.setAttribute("contenteditable", "true"));
      await text.click();
      await page.keyboard.press("End");
      await page.keyboard.type("X");
      // ProseMirror reads a DOM change on its next frame.
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50))));
      assertEquals(await text.textContent(), "Some text. Mine.");
      await page.waitForFunction(() => document.getElementById("status")!.textContent === "Saved");
      assertEquals(await text.textContent(), "Some text. Mine.");
    }, async (f) => {
      const hook = `${f.remote}/hooks/pre-receive`;
      await Deno.writeTextFile(hook, "#!/bin/sh\nsleep 2\n");
      await Deno.chmod(hook, 0o755);
    }),
);

/** a.adoc and b.adoc, with a.adoc open; the draft store fails once `fillDrafts` ran. */
function withTwoDocs(fn: (page: Page) => Promise<void>) {
  return withEditorPage(
    { "a.adoc": "Text a.\n", "b.adoc": "Text b.\n" },
    ["--doc", "a.adoc"],
    async ({ b, page, problems }) => {
      await openPage(page, b.url);
      await page.waitForSelector("body[data-state=document]");
      await fn(page);
      assertEquals(problems.filter((p) => !/status of 409/.test(p)), []);
    },
    (f) => {
      f.git(f.clone, "add", "a.adoc", "b.adoc");
      f.git(f.clone, "commit", "-q", "-m", "a and b");
      f.git(f.clone, "push", "-q");
      return Promise.resolve();
    },
  );
}

const fillDrafts = (page: Page) =>
  page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
  });

const pathIs = (page: Page, path: string) =>
  page.waitForFunction((p) => document.getElementById("path")?.textContent === p, path);

async function saveNow(page: Page) {
  await page.click("#save");
  await page.waitForFunction(() => document.getElementById("status")!.textContent === "Saved");
}

e2eTest(
  `fixes-r2.feature: A refused Back keeps the browser history (${BROWSER})`,
  () =>
    withTwoDocs(async (page) => {
      await page.keyboard.press("Control+O");
      await page.locator("#tree [role=treeitem]", { hasText: "b.adoc" }).click();
      await pathIs(page, "b.adoc");
      // The draft store is full, and b.adoc has unsaved changes.
      await fillDrafts(page);
      await page.locator("p.editable").click();
      await page.keyboard.type("x");
      await page.goBack();
      await page.waitForSelector("#message[data-message=M-20]");
      assertEquals(await page.textContent("#path"), "b.adoc");
      assertEquals(await page.evaluate(() => location.hash), "#doc=b.adoc");
      // The entry of a.adoc is still there: once saved, Back opens it.
      await saveNow(page);
      await page.goBack();
      await pathIs(page, "a.adoc");
      assertEquals(await page.evaluate(() => location.hash), "#doc=a.adoc");
      // A refused Forward keeps it too, now that the editor shows a.adoc.
      await page.locator("p.editable").click();
      await page.keyboard.type("y");
      await page.goForward();
      await page.waitForSelector("#message[data-message=M-20]");
      assertEquals(await page.textContent("#path"), "a.adoc");
      await saveNow(page);
      await page.goForward();
      await pathIs(page, "b.adoc");
    }),
);

e2eTest(
  `REQ-122: a refused typed address keeps the browser history (${BROWSER})`,
  () =>
    withTwoDocs(async (page) => {
      await fillDrafts(page);
      await page.locator("p.editable").click();
      await page.keyboard.type("x");
      // The writer types another document's address: a new entry without the editor's position.
      await page.evaluate(() => location.hash = "#doc=b.adoc");
      await page.waitForSelector("#message[data-message=M-20]");
      await page.waitForFunction(() => location.hash === "#doc=a.adoc");
      assertEquals(await page.textContent("#path"), "a.adoc");
      // The typed entry is still ahead: once saved, Forward opens it.
      await saveNow(page);
      await page.goForward();
      await pathIs(page, "b.adoc");
    }),
);

e2eTest(
  `fixes-r2.feature: A draft that cannot be stored after a merge gives a warning (${BROWSER})`,
  () =>
    withDoc("index.adoc", "Alpha.\n\nBeta.\n", async (page, f) => {
      const dev = `${f.dir}/developer`;
      f.git(f.dir, "clone", "-q", f.remote, dev);
      await Deno.writeTextFile(`${dev}/index.adoc`, "Alpha.\n\nBeta changed.\n");
      f.git(dev, "commit", "-q", "-am", "developer");
      f.git(dev, "push", "-q");
      await page.locator("p.editable").first().click();
      await page.keyboard.press("End");
      await page.keyboard.type(" Mine.");
      // The typed text is stored as a draft; then the draft store is full.
      await page.waitForFunction(() =>
        Object.keys(localStorage).some((k) => k.startsWith("asciidoc-wysiwyg.draft"))
      );
      await page.evaluate(() => {
        Storage.prototype.setItem = () => {
          throw new DOMException("full", "QuotaExceededError");
        };
      });
      await page.click("#save");
      await page.waitForSelector("#message[data-message=M-20]");
      assertEquals(await page.textContent('[data-action="keep-copy"]'), "Keep a copy of my text");
      assertEquals(await page.locator("p.editable").allTextContents(), [
        "Alpha. Mine.",
        "Beta changed.",
      ]);
    }),
);

e2eTest(
  `fixes-r2.feature: A link with an unusual target is marked (${BROWSER})`,
  () =>
    withDoc(
      "index.adoc",
      "See link:javascript:alert(1)[this] and https://example.com[that].\n",
      async (page) => {
        const unusual = page.locator(".link", { hasText: "this" });
        assertEquals(await unusual.getAttribute("class"), "link link-unusual");
        assertEquals(
          await unusual.getAttribute("title"),
          "javascript:alert(1)",
        );
        // The warning icon comes after the link text.
        const icon = await unusual.evaluate((e) => getComputedStyle(e, "::after").content);
        assertEquals(icon, '"⚠"');
        const usual = page.locator(".link", { hasText: "that" });
        assertEquals(await usual.getAttribute("class"), "link");
        assertEquals(await usual.getAttribute("title"), "https://example.com");
      },
    ),
);

e2eTest(
  `REQ-124: the link dialog warns about a user name or password and still accepts it (${BROWSER})`,
  () =>
    withDoc("index.adoc", "Some words.\n", async (page) => {
      await select(page, ["words", 0], ["words", 5]);
      await page.keyboard.press("ControlOrMeta+k");
      await page.waitForSelector("#link-dialog[open]");
      await page.keyboard.type("https://user:pw@example.com/");
      await page.waitForSelector("#link-hint[data-message=M-29]");
      await page.keyboard.press("Backspace");
      assertEquals(await page.isVisible("#link-hint"), true);
      await page.keyboard.press("Enter");
      await page.waitForSelector("#link-dialog:not([open])", { state: "attached" });
      assertEquals(
        await page.locator(".link").getAttribute("title"),
        "https://user:pw@example.com",
      );
      // Editing that link shows the warning at once; without the user name, it goes.
      await page.keyboard.press("ControlOrMeta+k");
      await page.waitForSelector("#link-hint[data-message=M-29]");
      await page.fill("#link-address", "https://example.com");
      assertEquals(await page.isVisible("#link-hint"), false);
      // A dialog cancelled with the warning leaves none behind for the next link.
      await page.fill("#link-address", "https://user@example.com");
      await page.click("#link-cancel");
      await page.locator("p.editable").click({ position: { x: 2, y: 5 } });
      await page.keyboard.press("Home");
      for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+ArrowRight");
      await page.keyboard.press("ControlOrMeta+k");
      await page.waitForSelector("#link-dialog[open]");
      assertEquals(await page.inputValue("#link-address"), "");
      assertEquals(await page.isVisible("#link-hint"), false);
    }),
);
