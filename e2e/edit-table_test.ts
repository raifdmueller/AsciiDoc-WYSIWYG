// UC-08, edit-table.feature (C-12, REQ-097 to REQ-099, REQ-131, BR-35 to BR-37): table cells in a
// real browser with real keys and a real Git remote.
import { assert, assertEquals } from "@std/assert";
import type { Page } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import { BROWSER, e2eTest, paste, select, withEditorPage } from "./editor-page.ts";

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
      await page.goto(b.url);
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
