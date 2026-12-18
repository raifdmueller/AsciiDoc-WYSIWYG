// UC-08, edit-table.feature (C-12, REQ-097 to REQ-099, REQ-131, BR-35 to BR-37): table cells in a
// real browser with real keys and a real Git remote.
import { assert, assertEquals } from "@std/assert";
import type { Page } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import { BROWSER, e2eTest, openPage, paste, select, withEditorPage } from "./editor-page.ts";

const DOC = 'Intro.\n\n.Prices\n[cols="2,1"]\n|===\n|Item |Price\n\n|Apple |1\n|Pear |2\n|===\n';

function withDoc(
  files: Record<string, string>,
  fn: (page: Page, f: Fixture) => Promise<void>,
  doc = "index.adoc",
) {
  return withEditorPage(
    files,
    ["--doc", doc],
    async ({ f, b, page, problems }) => {
      await openPage(page, b.url);
      await page.waitForSelector("body[data-state=document]");
      await fn(page, f);
      assertEquals(problems, []);
    },
    (f) => {
      f.git(f.clone, "add", ".");
      f.git(f.clone, "commit", "-q", "-m", "docs");
      f.git(f.clone, "push", "-q");
      return Promise.resolve();
    },
  );
}

const saved = (f: Fixture, doc = "index.adoc") => f.git(f.remote, "show", `main:${doc}`) + "\n";

async function save(page: Page) {
  await page.keyboard.press("ControlOrMeta+s");
  await page.waitForFunction(() => document.getElementById("status")!.textContent === "Saved");
}

/** The text of every cell, row by row. */
const rows = (page: Page) =>
  page.$$eval(
    ".table-block tr",
    (trs) => trs.map((tr) => [...tr.querySelectorAll("th, td")].map((c) => c.textContent)),
  );

/** Text that only the cursor's cell shows, to tell where the cursor is. */
const cursorCell = (page: Page) =>
  page.evaluate(() => getSelection()!.anchorNode?.parentElement?.closest("th, td")?.textContent);

e2eTest(
  `edit-table.feature: A simple table shows as a table (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page) => {
      assertEquals(await page.locator(".table-block caption").textContent(), "Prices");
      assertEquals(await page.locator(".table-block th").allTextContents(), ["Item", "Price"]);
      assertEquals(await rows(page), [["Item", "Price"], ["Apple", "1"], ["Pear", "2"]]);
      const widths = await page.$$eval(
        ".table-block col",
        (cols) => cols.map((c) => (c as HTMLElement).style.width),
      );
      assertEquals(widths.length, 2);
      assert(parseFloat(widths[0]) > parseFloat(widths[1]), widths.join());
      assertEquals(await page.locator(".readonly").count(), 0);
    }),
);

e2eTest(
  `edit-table.feature: Editing a cell changes only its line (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page, f) => {
      await select(page, ["Apple", 5]);
      await page.keyboard.type("s");
      await save(page);
      assertEquals(saved(f), DOC.replace("|Apple |1", "|Apples |1"));
    }),
);

e2eTest(
  `edit-table.feature: A typed bar stays text (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page, f) => {
      await select(page, ["Pear", 4]);
      await page.keyboard.type(" | ripe");
      assertEquals(await rows(page), [["Item", "Price"], ["Apple", "1"], ["Pear | ripe", "2"]]);
      await save(page);
      assertEquals(saved(f), DOC.replace("|Pear |2", "|Pear \\| ripe |2"));
    }),
);

e2eTest(
  `edit-table.feature: Cell text can be bold (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page, f) => {
      await select(page, ["Pear", 0], ["Pear", 4]);
      await page.keyboard.press("ControlOrMeta+b");
      assertEquals(await page.locator(".table-block td strong").textContent(), "Pear");
      await save(page);
      assertEquals(saved(f), DOC.replace("|Pear |2", "|*Pear* |2"));
    }),
);

e2eTest(
  `edit-table.feature: Enter in a cell changes nothing (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page) => {
      await select(page, ["Pear", 4]);
      await page.keyboard.press("Enter");
      await page.keyboard.press("Shift+Enter");
      assertEquals(await rows(page), [["Item", "Price"], ["Apple", "1"], ["Pear", "2"]]);
      assertEquals(await page.locator(".table-block br").count(), 0);
    }),
);

e2eTest(
  `REQ-097: Tab and Shift+Tab move between cells (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page, f) => {
      await select(page, ["Apple", 2]);
      await page.keyboard.press("Tab");
      assertEquals(await cursorCell(page), "1");
      await page.keyboard.press("Tab");
      assertEquals(await cursorCell(page), "Pear");
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.type("Red ");
      await save(page);
      assertEquals(saved(f), DOC.replace("|Apple |1", "|Red Apple |1"));
    }),
);

e2eTest(
  `edit-table.feature: A cell the editor cannot read is locked, its neighbours are not (${BROWSER})`,
  () =>
    withDoc(
      { "index.adoc": "Intro.\n", "t.adoc": "|===\n|Plain |Build C++ code\n|===\n" },
      async (page, f) => {
        const cells = page.locator(".table-block td");
        assertEquals(await cells.nth(0).getAttribute("class"), "cell");
        assertEquals(await cells.nth(1).getAttribute("class"), "cell locked");
        await select(page, ["Plain", 5]);
        await page.keyboard.press("Tab");
        await page.keyboard.type("x");
        assertEquals(await page.getAttribute("#hint", "data-message"), "M-05");
        assertEquals(await cells.nth(1).textContent(), "Build C++ code");
        const label = await cells.nth(1).evaluate((e) => getComputedStyle(e, "::after").content);
        assertEquals(label, '"not editable yet"');
        await select(page, ["Plain", 5]);
        await page.keyboard.type("er");
        await save(page);
        assertEquals(saved(f, "t.adoc"), "|===\n|Plainer |Build C++ code\n|===\n");
      },
      "t.adoc",
    ),
);

e2eTest(
  `edit-table.feature: A word that looks like a cell specifier gets a space before the bar (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": "Intro.\n", "t.adoc": "|===\n|Apple|1\n|===\n" }, async (page, f) => {
      await select(page, ["Apple", 5]);
      await page.keyboard.type(" b");
      await save(page);
      assertEquals(saved(f, "t.adoc"), "|===\n|Apple b |1\n|===\n");
    }, "t.adoc"),
);

e2eTest(
  `edit-table.feature: A cell over several lines keeps its line breaks (${BROWSER})`,
  () => {
    const t = '[cols="1"]\n|===\n|First line of text\nsecond line of text\n|===\n';
    return withDoc({ "index.adoc": "Intro.\n", "t.adoc": t }, async (page, f) => {
      await select(page, ["second line", 11]);
      await page.keyboard.type(" here");
      await save(page);
      assertEquals(saved(f, "t.adoc"), t.replace("second line of", "second line here of"));
    }, "t.adoc");
  },
);

e2eTest(
  `edit-table.feature: Pasting into a cell never adds rows or cells (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page) => {
      await paste(page, "one\ntwo", ["Pear", 4]);
      assertEquals(await rows(page), [["Item", "Price"], ["Apple", "1"], ["Pearone two", "2"]]);
    }),
);

e2eTest(
  `REQ-131: Typing over cells chosen with Shift+arrow empties them and keeps the shape (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page, f) => {
      await select(page, ["Apple", 0]);
      await page.keyboard.press("Shift+ArrowDown");
      await page.keyboard.press("Shift+ArrowDown");
      assertEquals(await page.locator(".table-block .selectedCell").count(), 2);
      await page.keyboard.type("Fig");
      assertEquals(await rows(page), [["Item", "Price"], ["Fig", "1"], ["", "2"]]);
      await save(page);
      assertEquals(saved(f), DOC.replace("|Apple |1\n|Pear |2", "|Fig |1\n| |2"));
    }),
);

e2eTest(
  `REQ-131: Shift+arrow selects cells only from the first or last line of a cell (${BROWSER})`,
  () => {
    const long = Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ");
    const t = `|===\n|Top |x\n|${long} |y\n|End |z\n|===\n`;
    return withDoc({ "index.adoc": "Intro.\n", "t.adoc": t }, async (page) => {
      const lines = await page.$eval(
        ".table-block tr:nth-child(2) td",
        (td) =>
          Math.round(
            td.getBoundingClientRect().height / parseFloat(getComputedStyle(td).lineHeight),
          ),
      );
      assert(lines >= 2, `the cell wraps: ${lines}`);
      // On the first line, down stays in the cell and up selects cells.
      await select(page, ["word0", 0]);
      await page.keyboard.press("Shift+ArrowDown");
      assertEquals(await page.locator(".table-block .selectedCell").count(), 0);
      await select(page, ["word0", 0]);
      await page.keyboard.press("Shift+ArrowUp");
      assertEquals(await page.locator(".table-block .selectedCell").allTextContents(), [
        "Top",
        long,
      ]);
    }, "t.adoc");
  },
);

const READ_ONLY: Record<string, string> = {
  "in CSV format": '[format="csv"]\n|===\na,b\n|===\n',
  "with a cell spanning two columns": "|===\n|a |b\n2+|c\n|===\n",
  "with a cell in AsciiDoc style": "|===\na|a |b\n|===\n",
  "with a comment line": "|===\n|a |b\n// note\n|===\n",
};

for (const [feature, content] of Object.entries(READ_ONLY)) {
  e2eTest(
    `edit-table.feature: Tables outside the simple subset stay read-only (${BROWSER}, ${feature})`,
    () =>
      withDoc({ "index.adoc": "Intro.\n", "t.adoc": content }, async (page) => {
        assertEquals(await page.locator(".table-block").count(), 0);
        assertEquals(await page.locator(".readonly .readonly-label").allTextContents(), [
          "not editable yet",
        ]);
      }, "t.adoc"),
  );
}

const tableSelect = '[data-control="table"]';

/** The actions the Table menu offers now. */
const offered = (page: Page) =>
  page.$$eval(
    `${tableSelect} option`,
    (options) =>
      (options as HTMLOptionElement[]).filter((o) => o.value !== "" && !o.hidden).map((o) =>
        o.value
      ),
  );

e2eTest(
  `edit-table.feature: Inserting a row keeps the table's layout (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page, f) => {
      await select(page, ["Apple", 2]);
      await page.selectOption(tableSelect, "rowBelow");
      assertEquals(await page.inputValue(tableSelect), "");
      await page.keyboard.type("Kiwi");
      assertEquals(await rows(page), [["Item", "Price"], ["Apple", "1"], ["Kiwi", ""], [
        "Pear",
        "2",
      ]]);
      await save(page);
      assertEquals(saved(f), DOC.replace("|Apple |1\n", "|Apple |1\n|Kiwi |\n"));
    }),
);

e2eTest(
  `edit-table.feature: A row in one-cell-per-line layout gets one line per cell (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": '[cols="2"]\n|===\n|A\n|B\n\n|1\n|2\n|===\n' }, async (page, f) => {
      await select(page, ["1", 1]);
      await page.selectOption(tableSelect, "rowBelow");
      await page.keyboard.type("3");
      await save(page);
      assertEquals(saved(f), '[cols="2"]\n|===\n|A\n|B\n\n|1\n|2\n\n|3\n|\n|===\n');
    }),
);

e2eTest(
  `edit-table.feature: Inserting a column updates every row and the cols attribute (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page, f) => {
      // The context menu of a cell offers what the Table menu offers.
      await page.click(".table-block th >> text=Item", { button: "right" });
      assert(await page.isVisible("#block-menu"));
      await page.click('#block-menu button[data-action="columnRight"]');
      assert(await page.isHidden("#block-menu"));
      await save(page);
      assertEquals(
        saved(f),
        'Intro.\n\n.Prices\n[cols="2,2,1"]\n|===\n|Item | |Price\n\n|Apple | |1\n|Pear | |2\n|===\n',
      );
    }),
);

e2eTest(
  `edit-table.feature: Deleting a column updates every row and the cols attribute (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page, f) => {
      // The caption "Prices" holds "Price" too.
      await page.click(".table-block th >> text=Price");
      await page.selectOption(tableSelect, "deleteColumn");
      assertEquals(await page.locator(".table-block col").count(), 1);
      await save(page);
      assertEquals(
        saved(f),
        'Intro.\n\n.Prices\n[cols="1"]\n|===\n|Item\n\n|Apple\n|Pear\n|===\n',
      );
    }),
);

e2eTest(
  `edit-table.feature: Deleting the first body row keeps the implicit header (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page, f) => {
      await select(page, ["Apple", 2]);
      await page.selectOption(tableSelect, "deleteRow");
      assertEquals(await cursorCell(page), "Pear");
      await save(page);
      assertEquals(saved(f), DOC.replace("|Apple |1\n", ""));
    }),
);

e2eTest(
  `edit-table.feature: The menu protects the last row and the header row (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page) => {
      await select(page, ["Intro.", 1]);
      assert(await page.isDisabled(tableSelect));
      await select(page, ["Apple", 2]);
      await page.selectOption(tableSelect, "deleteRow");
      await select(page, ["Pear", 1]);
      assertEquals((await offered(page)).includes("deleteRow"), false);
      await select(page, ["Item", 1]);
      assertEquals(await offered(page), [
        "rowBelow",
        "columnLeft",
        "columnRight",
        "deleteColumn",
        "deleteTable",
      ]);
      await page.click(".table-block th >> text=Item", { button: "right" });
      const items = await page.$$eval(
        "#block-menu button",
        (bs) => bs.filter((b) => !(b as HTMLButtonElement).hidden).map((b) => b.textContent),
      );
      assertEquals(items, [
        "Insert row below",
        "Insert column left",
        "Insert column right",
        "Delete column",
        "Delete table",
      ]);
      await page.keyboard.press("Escape");
      assert(await page.isHidden("#block-menu"));
    }),
);

e2eTest(
  `edit-table.feature: Tab moves to the next cell and adds a row at the end (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page, f) => {
      await select(page, ["2", 1]);
      await page.keyboard.press("Tab");
      await page.keyboard.type("Plum");
      await page.keyboard.press("Tab");
      await page.keyboard.type("3");
      await save(page);
      assertEquals(saved(f), DOC.replace("|Pear |2\n", "|Pear |2\n|Plum |3\n"));
    }),
);

const BIG = '[cols="10"]\n|===\n' +
  Array.from(
    { length: 20 },
    (_, r) => Array.from({ length: 10 }, (_, c) => `|r${r}c${c}`).join(" ") + "\n",
  ).join("") +
  "|===\n";

e2eTest(
  `edit-table.feature: A table at its limit does not grow (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": BIG }, async (page) => {
      await select(page, ["r19c9", 5]);
      await page.keyboard.press("Tab");
      assertEquals(await page.getAttribute("#hint", "data-message"), "M-34");
      assertEquals(await page.locator(".table-block tr").count(), 20);
      assertEquals(await page.textContent("#status"), "");
    }),
);

e2eTest(
  `edit-table.feature: Undo restores a deleted column (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page) => {
      // The caption "Prices" holds "Price" too.
      await page.click(".table-block th >> text=Price");
      await page.selectOption(tableSelect, "deleteColumn");
      await page.keyboard.press("ControlOrMeta+z");
      assertEquals(await rows(page), [["Item", "Price"], ["Apple", "1"], ["Pear", "2"]]);
      assertEquals(await page.textContent("#status"), "");
    }),
);

e2eTest(
  `edit-table.feature: Insert a new table (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page, f) => {
      await select(page, ["Intro.", 6]);
      await page.selectOption('[data-control="insert"]', "table");
      await page.keyboard.type("Name");
      assertEquals(await page.locator(".table-block").count(), 2);
      await save(page);
      assert(
        saved(f).startsWith("Intro.\n\n[%header]\n|===\n|Name | |\n| | |\n| | |\n|===\n\n.Prices"),
        saved(f),
      );
    }),
);

e2eTest(
  `edit-table.feature: Delete a table with its title (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page, f) => {
      await select(page, ["Apple", 2]);
      await page.selectOption(tableSelect, "deleteTable");
      assertEquals(await page.locator(".table-block").count(), 0);
      await save(page);
      assertEquals(saved(f), "Intro.\n");
    }),
);
