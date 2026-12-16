// UC-01 step 4, REQ-004 to REQ-013, REQ-044, R-01: edit-paragraph.feature in a real browser.
import { assertEquals } from "@std/assert";
import type { Page } from "playwright-core";
import { BROWSER, e2eTest, withEditorPage } from "./editor-page.ts";

const DOC = "First paragraph.\n\n----\ncode\n----\n\nSecond paragraph.\n";

function withDoc(fn: (page: Page) => Promise<void>) {
  return withEditorPage(
    { "index.adoc": DOC },
    ["--doc", "index.adoc"],
    async ({ b, page, problems }) => {
      await page.goto(b.url);
      await page.waitForSelector("body[data-state=document]");
      await fn(page);
      assertEquals(problems, []);
    },
  );
}

const texts = (page: Page) => page.$$eval("p.editable", (ps) => ps.map((p) => p.textContent));
/** Text of every block, without selection classes. */
const snapshot = (page: Page) =>
  page.$$eval(".ProseMirror > *", (els) => els.map((e) => e.textContent).join("\n"));
const status = (page: Page) => page.textContent("#status");
const hint = (page: Page) => page.getAttribute("#hint", "data-message");

/** Puts the caret (or a selection) into the editor via the DOM, as a mouse would. */
async function select(page: Page, from: [string, number], to?: [string, number]) {
  await page.evaluate(([from, to]) => {
    const find = ([text, offset]: [string, number]) => {
      const walker = document.createTreeWalker(
        document.querySelector(".ProseMirror")!,
        NodeFilter.SHOW_TEXT,
      );
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const i = n.textContent!.indexOf(text);
        if (i >= 0) return { node: n, offset: i + offset };
      }
      throw new Error(`text not found: ${text}`);
    };
    const a = find(from);
    const b = to ? find(to) : a;
    (document.querySelector(".ProseMirror") as HTMLElement).focus();
    const range = document.createRange();
    range.setStart(a.node, a.offset);
    range.setEnd(b.node, b.offset);
    const sel = getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
  }, [from, to] as const);
  await page.waitForTimeout(50);
}

/** Real clipboard round trip: copy from a scratch element with Ctrl+C, paste into the selection with Ctrl+V. */
async function paste(
  page: Page,
  html: string,
  target: [[string, number], [string, number]?],
) {
  await page.evaluate((html) => {
    const source = document.createElement("div");
    source.id = "clipboard-source";
    source.contentEditable = "true";
    source.innerHTML = html;
    document.body.append(source);
    source.focus();
    const range = document.createRange();
    range.selectNodeContents(source);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  }, html);
  await page.keyboard.press("ControlOrMeta+c");
  await page.evaluate(() => document.getElementById("clipboard-source")!.remove());
  await select(page, ...target);
  await page.keyboard.press("ControlOrMeta+v");
  await page.waitForTimeout(100);
}

e2eTest(
  `edit-paragraph.feature: Typing inside a paragraph changes its text (${BROWSER})`,
  () =>
    withDoc(async (page) => {
      assertEquals(await page.isDisabled("#save"), true);
      await select(page, ["First paragraph.", 16]);
      await page.keyboard.type(" More.");
      assertEquals(await texts(page), ["First paragraph. More.", "Second paragraph."]);
      assertEquals(await status(page), "Unsaved changes");
      assertEquals(await page.isDisabled("#save"), false);
      // REQ-012: typing the text back makes the document unchanged again.
      for (let i = 0; i < 6; i++) await page.keyboard.press("Backspace");
      assertEquals(await status(page), "");
      assertEquals(await page.isDisabled("#save"), true);
    }),
);

e2eTest(
  `edit-paragraph.feature: Typing into a read-only block is ignored (${BROWSER})`,
  () =>
    withDoc(async (page) => {
      const before = await snapshot(page);
      await page.click(".readonly pre");
      await page.keyboard.type("x");
      assertEquals(await snapshot(page), before);
      assertEquals(await hint(page), "M-05");
    }),
);

e2eTest(
  `edit-paragraph.feature: Changes across several blocks are ignored (${BROWSER})`,
  async () => {
    const across: [[string, number], [string, number]] = [["First", 0], ["Second", 6]];
    const actions: [string, (p: Page) => Promise<void>][] = [
      ['types "x"', (p) => p.keyboard.type("x")],
      ["presses Delete", (p) => p.keyboard.press("Delete")],
      ['pastes "x"', (p) => paste(p, "x", across)],
    ];
    for (const [name, act] of actions) {
      await withDoc(async (page) => {
        const before = await texts(page);
        await select(page, ...across);
        await act(page);
        assertEquals(await texts(page), before, name);
        assertEquals(await hint(page), "M-05", name);
        assertEquals(await status(page), "", name);
      });
    }
  },
);

e2eTest(
  `edit-paragraph.feature: Enter does not split a paragraph (${BROWSER})`,
  () =>
    withDoc(async (page) => {
      const before = await snapshot(page);
      await select(page, ["First", 5]);
      await page.keyboard.press("Enter");
      assertEquals(await snapshot(page), before);
      assertEquals(await hint(page), "M-06");
    }),
);

e2eTest(
  `edit-paragraph.feature: Paragraphs are not merged at their boundaries (${BROWSER})`,
  async () => {
    const cases: [[string, number], string][] = [
      [["Second paragraph.", 0], "Backspace"],
      [["First paragraph.", 16], "Delete"],
    ];
    for (const [where, key] of cases) {
      await withDoc(async (page) => {
        const before = await snapshot(page);
        await select(page, where);
        await page.keyboard.press(key);
        await page.keyboard.press(key);
        assertEquals(await snapshot(page), before, key);
      });
    }
  },
);

e2eTest(
  `edit-paragraph.feature: Pasted text arrives as plain text in one paragraph (${BROWSER})`,
  () =>
    withDoc(async (page) => {
      await paste(page, "<b>Bold line</b><br>Next line", [["First paragraph.", 16]]);
      assertEquals(await texts(page), ["First paragraph.Bold line Next line", "Second paragraph."]);
      assertEquals(await page.$eval("p.editable", (p) => p.children.length), 0);
    }),
);

e2eTest(
  `edit-paragraph.feature: Dropped content is ignored (${BROWSER})`,
  () =>
    withDoc(async (page) => {
      const before = await snapshot(page);
      await page.evaluate(() => {
        const target = document.querySelector("p.editable")!;
        const data = new DataTransfer();
        data.setData("text/plain", "dropped");
        const r = target.getBoundingClientRect();
        target.dispatchEvent(
          new DragEvent("drop", {
            dataTransfer: data,
            bubbles: true,
            cancelable: true,
            clientX: r.left + 5,
            clientY: r.top + 5,
          }),
        );
      });
      assertEquals(await snapshot(page), before);
    }),
);

e2eTest(`R-01: IME composition inserts text into a paragraph (${BROWSER})`, async () => {
  if (BROWSER !== "chromium") return; // CDP exists only in Chromium; other browsers: test charter.
  await withDoc(async (page) => {
    await select(page, ["First paragraph.", 16]);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.imeSetComposition", { text: "にほ", selectionStart: 2, selectionEnd: 2 });
    await cdp.send("Input.imeSetComposition", {
      text: "にほん",
      selectionStart: 3,
      selectionEnd: 3,
    });
    await cdp.send("Input.insertText", { text: "日本" });
    await page.waitForTimeout(100);
    assertEquals((await texts(page))[0], "First paragraph.日本");
    assertEquals(await status(page), "Unsaved changes");
  });
});

e2eTest(
  `save-wiki-mode.feature: Leaving with unsaved changes asks for confirmation (${BROWSER})`,
  () =>
    withDoc(async (page) => {
      // Headless browsers show no beforeunload dialog; the browser contract is the cancelled event.
      const leave = () =>
        page.evaluate(() => {
          const event = new Event("beforeunload", { cancelable: true });
          dispatchEvent(event);
          return event.defaultPrevented;
        });
      assertEquals(await leave(), false);
      await select(page, ["First", 0]);
      await page.keyboard.type("x");
      assertEquals(await leave(), true);
    }),
);
