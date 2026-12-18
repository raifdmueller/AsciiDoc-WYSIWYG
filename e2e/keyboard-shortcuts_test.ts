// REQ-136: keyboard-shortcuts.feature in a real browser.
import { assert, assertEquals } from "@std/assert";
import type { Page } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import { BROWSER, e2eTest, openPage, select, withEditorPage } from "./editor-page.ts";
import { SHORTCUTS } from "../web/src/shortcuts.ts";

const DOC = "Intro.\n\nMore.\n";

function withDoc(fn: (page: Page, f: Fixture) => Promise<void>, mac = false) {
  return withEditorPage(
    { "index.adoc": DOC },
    ["--doc", "index.adoc"],
    async ({ f, b, page, problems }) => {
      if (mac) {
        await page.addInitScript(() =>
          Object.defineProperty(Navigator.prototype, "platform", { get: () => "MacIntel" })
        );
      }
      await openPage(page, b.url);
      await page.waitForSelector("body[data-state=document]");
      await fn(page, f);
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

const isOpen = (page: Page) =>
  page.locator("#shortcuts-dialog").evaluate((d) => (d as HTMLDialogElement).open);

e2eTest(
  `keyboard-shortcuts.feature: The shortcut dialog lists every shortcut (${BROWSER})`,
  () =>
    withDoc(async (page) => {
      await select(page, ["Intro.", 2]);
      await page.keyboard.press("Control+/");
      await page.waitForSelector("#shortcuts-dialog[open]");
      assertEquals(
        await page.locator("#shortcuts-dialog h3").allTextContents(),
        ["Text", "Structure", "Document"],
      );
      assertEquals(await page.locator("#shortcuts-dialog tr").count(), SHORTCUTS.length);
      const keys = await page.locator("#shortcuts-dialog kbd").allTextContents();
      for (const k of ["Ctrl+B", "Ctrl+Shift+M", "Shift+Tab", "Ctrl+/", "Esc"]) {
        assert(keys.includes(k), k);
      }
      const rows = await page.locator("#shortcuts-dialog tr").allTextContents();
      assert(rows.includes("Ctrl+Y, Ctrl+Shift+ZRedo"), rows.join(" | "));
    }),
);

e2eTest(
  `keyboard-shortcuts.feature: The shortcut dialog shows Cmd on macOS (${BROWSER})`,
  () =>
    withDoc(async (page) => {
      await select(page, ["Intro.", 2]);
      await page.keyboard.press("Meta+/");
      await page.waitForSelector("#shortcuts-dialog[open]");
      const keys = await page.locator("#shortcuts-dialog kbd").allTextContents();
      assert(keys.includes("Cmd+B"));
      assert(!keys.some((k) => k.includes("Ctrl")));
      assertEquals(await page.getAttribute("[data-control=bold]", "title"), "Bold (Cmd+B)");
    }, true),
);

e2eTest(
  `keyboard-shortcuts.feature: Escape closes the shortcut dialog and keeps the cursor (${BROWSER})`,
  () =>
    withDoc(async (page) => {
      await select(page, ["Intro.", 2]);
      await page.keyboard.press("Control+/");
      await page.waitForSelector("#shortcuts-dialog[open]");
      await page.keyboard.press("Escape");
      await page.waitForFunction(() =>
        !(document.getElementById("shortcuts-dialog") as HTMLDialogElement).open
      );
      await page.keyboard.type("X");
      assertEquals(await page.locator("p.editable").first().textContent(), "InXtro.");
    }),
);

e2eTest(
  `keyboard-shortcuts.feature: The shortcut dialog opens while the text is read-only (${BROWSER})`,
  () =>
    withDoc(async (page, f) => {
      // A conflict whose choice the writer cancels leaves the text read-only (M-07).
      const dev = `${f.dir}/developer`;
      f.git(f.dir, "clone", "-q", f.remote, dev);
      await Deno.writeTextFile(`${dev}/index.adoc`, "Intro dev.\n\nMore.\n");
      f.git(dev, "commit", "-q", "-am", "developer");
      f.git(dev, "push", "-q");
      await select(page, ["Intro.", 5]);
      await page.keyboard.type(" mine");
      await page.click("#save");
      await page.waitForSelector("#choose-dialog[open]");
      await page.click("#choose-cancel");
      await page.waitForSelector("#message[data-message=M-07]");
      assertEquals(await page.getAttribute("#editor .ProseMirror", "contenteditable"), "false");
      await page.click("#shortcuts");
      await page.waitForSelector("#shortcuts-dialog[open]");
      assertEquals(await page.locator("#shortcuts-dialog tr").count(), SHORTCUTS.length);
      await page.click("#shortcuts-close");
      assert(!(await isOpen(page)));
      // The focus goes back to the button that opened the dialog.
      assertEquals(await page.evaluate(() => document.activeElement?.id), "shortcuts");
    }),
);
