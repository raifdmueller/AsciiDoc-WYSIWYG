// REQ-076, REQ-077, REQ-088, REQ-062: the toolbar and the keyboard map in a real browser.
import { assert, assertEquals } from "@std/assert";
import type { Page } from "playwright-core";
import { BROWSER, e2eTest, openPage, select, withEditorPage } from "./editor-page.ts";

const INDEX = "Some *bold* words, see <<intro>> and\nhttps://example.com[the site].\n";

function withDoc(content: string, fn: (page: Page) => Promise<void>) {
  return withEditorPage(
    { "index.adoc": content },
    ["--doc", "index.adoc"],
    async ({ b, page, problems }) => {
      await openPage(page, b.url);
      await page.waitForSelector("body[data-state=document]");
      await fn(page);
      assertEquals(problems, []);
    },
  );
}

const control = (page: Page, id: string) => page.locator(`[data-control="${id}"]`);
const disabled = (page: Page, ids: string[]) =>
  Promise.all(ids.map(async (id) => [id, await control(page, id).isDisabled()] as const));

e2eTest(
  `format-text.feature: The toolbar names every control with its shortcut (${BROWSER})`,
  () =>
    withDoc(INDEX, async (page) => {
      const labels = await page.$$eval(
        "#toolbar [data-control]",
        // The style menu shows its current style; a button is named by its label (REQ-137).
        (els) =>
          els.map((e) =>
            e instanceof HTMLSelectElement
              ? e.selectedOptions[0].text
              : e.getAttribute("aria-label")
          ),
      );
      assertEquals(labels, [
        "Open",
        "Save",
        "Undo",
        "Redo",
        "Normal text",
        "Bold",
        "Italic",
        "Monospace",
        "Link",
        "Bulleted list",
        "Numbered list",
        "Insert",
        "Box",
        "Code",
        "Table",
      ]);
      assertEquals(await control(page, "bold").getAttribute("title"), "Bold (Ctrl+B)");
      await select(page, ["bold", 2]);
      await page.waitForFunction(() =>
        document.querySelector('[data-control="bold"]')!.getAttribute("aria-pressed") === "true"
      );
      await select(page, ["words", 2]);
      assertEquals(await control(page, "bold").getAttribute("aria-pressed"), "false");
    }),
);

e2eTest(
  `toolbar-r2.feature: Toolbar buttons show icons with names (${BROWSER})`,
  () =>
    withDoc(INDEX, async (page) => {
      const buttons = await page.$$eval("#toolbar button", (els) =>
        els.map((e) => ({
          name: e.getAttribute("aria-label")!,
          text: e.textContent!.trim(),
          title: e.getAttribute("title")!,
          icon: e.querySelector("svg.icon")?.getBoundingClientRect().width ?? 0,
        })));
      assertEquals(buttons.map((b) => b.name), [
        "Open",
        "Save",
        "Undo",
        "Redo",
        "Bold",
        "Italic",
        "Monospace",
        "Link",
        "Bulleted list",
        "Numbered list",
        "Keyboard shortcuts",
      ]);
      for (const b of buttons) {
        assertEquals(b.text, "", b.name);
        assert(b.icon >= 16, `${b.name}: icon ${b.icon}`);
        assert(b.title.startsWith(b.name), `${b.name}: ${b.title}`);
      }
      assertEquals(await control(page, "bold").getAttribute("title"), "Bold (Ctrl+B)");
      assertEquals(await page.getByRole("button", { name: "Bold", exact: true }).count(), 1);
    }),
);

e2eTest(
  `format-text.feature: Controls are disabled in read-only parts (${BROWSER})`,
  () =>
    withDoc("Intro.\n\n++++\ncode\n++++\n", async (page) => {
      await select(page, ["Intro", 2]);
      assertEquals(await control(page, "bold").isDisabled(), false);
      await page.click(".readonly pre");
      const formatting = ["style", "bold", "italic", "monospace", "link", "bulleted", "numbered"];
      assertEquals(await disabled(page, formatting), formatting.map((id) => [id, true] as const));
    }),
);

e2eTest(
  `format-text.feature: Shortcuts do not trigger the browser's own action (${BROWSER})`,
  () =>
    withDoc(INDEX, async (page) => {
      await page.evaluate(() =>
        addEventListener("keydown", (e) => {
          (globalThis as { prevented?: boolean }).prevented = e.defaultPrevented;
        })
      );
      for (const key of ["k", "o", "s"]) {
        await select(page, ["words", 2]);
        await page.keyboard.press(`ControlOrMeta+${key}`);
        const prevented = await page.evaluate(() =>
          (globalThis as { prevented?: boolean }).prevented
        );
        assertEquals(prevented, true, `Ctrl+${key.toUpperCase()}`);
      }
      assertEquals(await page.evaluate(() => location.pathname), "/");
    }),
);

e2eTest(
  `REQ-088: Esc, then Tab leaves the editor (${BROWSER})`,
  () =>
    withDoc(INDEX, async (page) => {
      // A place after the editor; the page itself has none, and headless Firefox keeps the focus.
      await page.evaluate(() => {
        const after = document.createElement("button");
        after.id = "after-editor";
        document.body.append(after);
      });
      await select(page, ["words", 2]);
      await page.keyboard.press("Escape");
      await page.keyboard.press("Tab");
      assertEquals(await page.evaluate(() => document.activeElement?.id), "after-editor");
      await select(page, ["words", 2]);
      await page.keyboard.press("Escape");
      await page.keyboard.press("Shift+Tab");
      // The last control before the editor: "Keyboard shortcuts" is always enabled (REQ-136).
      assertEquals(await page.evaluate(() => document.activeElement?.id), "shortcuts");
    }),
);

e2eTest(
  `REQ-062, REQ-058: Undo, Redo and Bold work from the toolbar (${BROWSER})`,
  () =>
    withDoc(INDEX, async (page) => {
      assert(await control(page, "undo").isDisabled());
      await select(page, ["words", 0], ["words", 5]);
      await control(page, "bold").click();
      assertEquals(await page.$$eval("p.editable strong", (s) => s.map((e) => e.textContent)), [
        "bold",
        "words",
      ]);
      assertEquals(await page.textContent("#status"), "Unsaved changes");
      await control(page, "undo").click();
      assertEquals(await page.$$eval("p.editable strong", (s) => s.map((e) => e.textContent)), [
        "bold",
      ]);
      assert(await control(page, "undo").isDisabled());
      await control(page, "redo").click();
      assertEquals(await page.$$eval("p.editable strong", (s) => s.length), 2);
    }),
);
