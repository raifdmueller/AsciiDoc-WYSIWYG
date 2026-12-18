// REQ-139, context-menu.feature (#98): the context menu of a block in a real browser with real keys
// and a real Git remote.
import { assert, assertEquals } from "@std/assert";
import type { Page } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import { BROWSER, e2eTest, openPage, select, withEditorPage } from "./editor-page.ts";
import { PNG } from "./pictures-page.ts";

const DOC = "Intro.\n\n++++\nraw\n++++\n\nMiddle.\n\n[NOTE]\n====\nInside.\n====\n\n" +
  '[cols="2,1"]\n|===\n|Item |Price\n\n|Apple |1\n|Pear |2\n|===\n\n' +
  "image::logo.png[Logo]\n";

function withDoc(fn: (page: Page, f: Fixture) => Promise<void>) {
  return withEditorPage(
    { "index.adoc": DOC },
    ["--doc", "index.adoc"],
    async ({ f, b, page, problems }) => {
      await openPage(page, b.url);
      await page.waitForSelector("body[data-state=document]");
      await fn(page, f);
      assertEquals(problems, []);
    },
    async (f) => {
      await Deno.writeFile(`${f.clone}/logo.png`, PNG);
      f.git(f.clone, "add", ".");
      f.git(f.clone, "commit", "-q", "-m", "docs");
      f.git(f.clone, "push", "-q");
    },
  );
}

const saved = (f: Fixture) => f.git(f.remote, "show", "main:index.adoc") + "\n";

async function save(page: Page) {
  await page.keyboard.press("ControlOrMeta+s");
  await page.waitForFunction(() => document.getElementById("status")!.textContent === "Saved");
}

const menu = "#block-menu";
/** The items of the open menu, a checked one with a leading "✓ ". */
const items = (page: Page) =>
  page.$$eval(
    `${menu} button`,
    (bs) => bs.map((b) => (b.getAttribute("aria-checked") === "true" ? "✓ " : "") + b.textContent),
  );
/** Whether the page kept the browser's own menu from the next contextmenu event. */
const nextMenuPrevented = (page: Page) =>
  page.evaluate(() =>
    new Promise<boolean>((done) =>
      addEventListener("contextmenu", (e) => setTimeout(() => done(e.defaultPrevented)), {
        once: true,
      })
    )
  );
const focused = (page: Page) => page.evaluate(() => document.activeElement?.textContent ?? null);

e2eTest(
  `context-menu.feature: The context menu of a table cell offers row and column commands (${BROWSER})`,
  () =>
    withDoc(async (page, f) => {
      const prevented = nextMenuPrevented(page);
      await page.click(".table-block td >> text=Apple", { button: "right" });
      assertEquals(await prevented, true);
      assert(await page.isVisible(menu));
      assertEquals(await items(page), [
        "Insert row above",
        "Insert row below",
        "Delete row",
        "Insert column left",
        "Insert column right",
        "Delete column",
        "Delete table",
      ]);
      await page.click(`${menu} >> text=Insert row below`);
      assert(await page.isHidden(menu));
      await save(page);
      assertEquals(saved(f), DOC.replace("|Apple |1\n", "|Apple |1\n| |\n"));
    }),
);

e2eTest(
  `context-menu.feature: The context menu opens from the keyboard (${BROWSER})`,
  () =>
    withDoc(async (page) => {
      await select(page, ["Pear", 2]);
      await page.keyboard.press("Shift+F10");
      assert(await page.isVisible(menu));
      assertEquals(await focused(page), "Insert row above");
      // Some browsers send their contextmenu event after the key, at the corner of the window.
      await page.dispatchEvent(".ProseMirror", "contextmenu", { clientX: 0, clientY: 0 });
      assert(await page.isVisible(menu));
      await page.keyboard.press("ArrowDown");
      assertEquals(await focused(page), "Insert row below");
      await page.keyboard.press("End");
      assertEquals(await focused(page), "Delete table");
      await page.keyboard.press("ArrowDown");
      assertEquals(await focused(page), "Insert row above");
      // Escape closes the menu; the cursor is still where it was.
      await page.keyboard.press("Escape");
      assert(await page.isHidden(menu));
      await page.keyboard.type("!");
      assertEquals(await page.locator(".table-block td >> text=Pe!ar").count(), 1);
      // The ContextMenu key opens it too; Enter runs the focused item.
      const before = await page.locator(".table-block tr").count();
      await page.keyboard.press("ContextMenu");
      assertEquals(await focused(page), "Insert row above");
      await page.keyboard.press("Enter");
      assert(await page.isHidden(menu));
      assertEquals(await page.locator(".table-block tr").count(), before + 1);
    }),
);

e2eTest(
  `context-menu.feature: A box's menu offers the block's styles and the box's kinds (${BROWSER})`,
  () =>
    withDoc(async (page, f) => {
      await page.click("text=Inside.", { button: "right" });
      const offered = await items(page);
      // No heading inside a box: the style section starts with the admonition kinds.
      assertEquals(offered.slice(0, 2), ["✓ Normal text", "Note"]);
      assertEquals(offered.slice(-8), [
        "Sidebar",
        "Example",
        "✓ Note",
        "Tip",
        "Important",
        "Caution",
        "Warning",
        "Remove box",
      ]);
      // Style and box both offer Tip: each under its own heading.
      const groups = await page.$$eval(`${menu} [role=group]`, (gs) =>
        gs.map((g) => g.getAttribute("aria-label")));
      assertEquals(groups, ["Style", "Box"]);
      await page.click(`${menu} [role=group][aria-label=Box] >> text=Tip`);
      await save(page);
      assertEquals(saved(f), DOC.replace("[NOTE]", "[TIP]"));
    }),
);

e2eTest(
  `context-menu.feature: A picture's menu edits and removes the picture (${BROWSER})`,
  () =>
    withDoc(async (page, f) => {
      await page.click("figure.picture", { button: "right" });
      assertEquals(await items(page), ["Edit picture…", "Remove picture"]);
      await page.click(`${menu} >> text=Edit picture…`);
      await page.waitForSelector("#picture-dialog[open]");
      await page.click("#picture-cancel");
      await page.click("figure.picture", { button: "right" });
      await page.click(`${menu} >> text=Remove picture`);
      await save(page);
      assertEquals(saved(f), DOC.replace("\n\nimage::logo.png[Logo]", ""));
    }),
);

e2eTest(
  `REQ-139: a read-only block keeps the browser's own menu (${BROWSER})`,
  () =>
    withDoc(async (page) => {
      const prevented = nextMenuPrevented(page);
      await page.click(".readonly", { button: "right" });
      assertEquals(await prevented, false);
      assert(await page.isHidden(menu));
      await page.keyboard.press("Escape");
    }),
);
