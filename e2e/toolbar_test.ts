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
      const buttons = await page.$$eval("#toolbar button:not([hidden])", (els) =>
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

/** REQ-138: where each control is: in the row, in the More menu, or cut off. */
function toolbarLayout(page: Page) {
  return page.evaluate(() => {
    const toolbar = document.getElementById("toolbar")!;
    const panel = document.getElementById("toolbar-more-panel")!;
    const box = toolbar.getBoundingClientRect();
    const inRow = [
      ...toolbar.querySelectorAll<HTMLElement>("[data-control], #shortcuts, #toolbar-more"),
    ]
      .filter((e) => !panel.contains(e) && !e.hidden);
    const centers = inRow.map((e) => {
      const r = e.getBoundingClientRect();
      return r.top + r.height / 2;
    });
    return {
      spread: Math.max(...centers) - Math.min(...centers),
      cutOff: inRow.filter((e) => e.getBoundingClientRect().right > box.right)
        .map((e) => e.getAttribute("aria-label") ?? e.dataset.control),
      moved: [...panel.querySelectorAll<HTMLElement>("[data-control], #shortcuts")]
        .map((e) => e.dataset.control ?? e.id),
      more: !document.getElementById("toolbar-more")!.hidden,
    };
  });
}

/** Resizes the window and waits until the toolbar has laid itself out for the new width. */
async function resize(page: Page, width: number) {
  await page.setViewportSize({ width, height: 720 });
  // The ResizeObserver sees the new width in the frame of the resize; the toolbar lays itself
  // out in the frame after.
  await page.evaluate(() =>
    new Promise((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))
    )
  );
}

e2eTest(
  `toolbar-r2.feature: A narrow window keeps the toolbar in one row (${BROWSER})`,
  () =>
    withDoc(INDEX, async (page) => {
      // Every 20 pixels, so that each group meets the edge of the row at least once.
      for (let width = 1280; width >= 360; width -= 20) {
        await resize(page, width);
        const layout = await toolbarLayout(page);
        assert(layout.spread <= 2, `${width}px: rows spread ${layout.spread}px`);
        assertEquals(layout.cutOff, [], `${width}px: cut off`);
        assertEquals(layout.more, layout.moved.length > 0, `${width}px: More`);
        if (width === 1280) assertEquals(layout.moved, []);
      }
      await resize(page, 480);
      const { moved } = await toolbarLayout(page);
      assert(moved.includes("bold") && moved.includes("insert"), moved.join());
      const more = page.locator("#toolbar-more");
      const panel = page.locator("#toolbar-more-panel");

      // A moved button works from the menu and keeps its state.
      await select(page, ["words", 0], ["words", 5]);
      await more.click();
      assertEquals(await more.getAttribute("aria-expanded"), "true");
      for (const id of moved) {
        assert(await control(page, id).or(page.locator(`#${id}`)).isVisible(), id);
      }
      await control(page, "bold").click();
      assert(await panel.isHidden(), "Bold closes the menu");
      assertEquals(await control(page, "bold").getAttribute("aria-pressed"), "true");
      assertEquals(await page.locator(".ProseMirror strong").last().textContent(), "words");

      // A moved menu works from the menu.
      await select(page, ["Some", 2]);
      await more.click();
      await page.selectOption('[data-control="insert"]', "TIP");
      assert(await panel.isHidden(), "Insert closes the menu");
      assertEquals(await page.locator(".fence-open .fence-label").first().textContent(), "Tip");

      // From the keyboard: Enter opens, Tab goes into the menu, Escape goes back to More.
      await more.focus();
      await page.keyboard.press("Enter");
      await page.keyboard.press("Tab");
      assert(
        await page.evaluate(() =>
          document.getElementById("toolbar-more-panel")!.contains(document.activeElement)
        ),
        "Tab reaches the menu",
      );
      await page.keyboard.press("Escape");
      assert(await panel.isHidden(), "Escape closes the menu");
      assertEquals(
        await page.evaluate(() => document.activeElement?.id),
        "toolbar-more",
      );
      assertEquals(await more.getAttribute("aria-expanded"), "false");

      // Wide again: everything is back in the row.
      await resize(page, 1280);
      assertEquals((await toolbarLayout(page)).moved, []);
    }),
);

e2eTest(
  `#141, REQ-138: the toolbar is observed only while it is shown, and lays itself out when it appears (${BROWSER})`,
  () =>
    withEditorPage(
      { "index.adoc": INDEX },
      ["--doc", "index.adoc"],
      async ({ b, page, problems }) => {
        // WebKit reports a ResizeObserver loop error now and then when an observed toolbar goes
        // from hidden to shown. The error depends on timing; the rule that avoids it does not.
        await page.addInitScript(() => {
          const calls: boolean[] = [];
          (globalThis as unknown as { toolbarObserved: boolean[] }).toolbarObserved = calls;
          const observe = ResizeObserver.prototype.observe;
          ResizeObserver.prototype.observe = function (target, options) {
            if ((target as HTMLElement).id === "toolbar") {
              calls.push((target as HTMLElement).hidden !== false);
            }
            return observe.call(this, target, options);
          };
        });
        await page.setViewportSize({ width: 480, height: 720 });
        await openPage(page, b.url);
        await page.waitForSelector("body[data-state=document]");
        await page.waitForFunction(() => !document.getElementById("toolbar-more")!.hidden);
        const hiddenAtObserve = await page.evaluate(() =>
          (globalThis as unknown as { toolbarObserved: boolean[] }).toolbarObserved
        );
        assert(hiddenAtObserve.length > 0, "the toolbar is observed");
        assertEquals(hiddenAtObserve.filter((hidden) => hidden), []);
        const { moved, spread } = await toolbarLayout(page);
        assert(moved.includes("bold"), moved.join());
        assert(spread <= 2, `rows spread ${spread}px`);
        assertEquals(problems, []);
      },
    ),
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
