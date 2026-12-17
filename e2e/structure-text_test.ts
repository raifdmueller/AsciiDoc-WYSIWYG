// UC-03, REQ-048 to REQ-053, BR-28: structure-text.feature in a real browser with real keys, a real
// clipboard and a real Git remote.
import Asciidoctor from "@asciidoctor/core";
import { assert, assertEquals } from "@std/assert";
import type { Page } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import { BROWSER, e2eTest, select, withEditorPage } from "./editor-page.ts";

const INDEX =
  "= Title\n\nFirst paragraph\ngoes on here.\n\n++++\ncode\n++++\n\nSecond paragraph.\n";

/** Opens `content` as index.adoc, committed and pushed. */
function withDoc(content: string, fn: (page: Page, f: Fixture) => Promise<void>) {
  return withEditorPage(
    { "index.adoc": content },
    ["--doc", "index.adoc"],
    async ({ f, b, page, problems }) => {
      await page.goto(b.url);
      await page.waitForSelector("body[data-state=document]");
      await fn(page, f);
      assertEquals(problems, []);
    },
    (f) => {
      f.git(f.clone, "add", "index.adoc");
      f.git(f.clone, "commit", "-q", "-m", "index");
      f.git(f.clone, "push", "-q");
      return Promise.resolve();
    },
  );
}

const texts = (page: Page) => page.$$eval("p.editable", (ps) => ps.map((p) => p.textContent));
const snapshot = (page: Page) =>
  page.$$eval(".ProseMirror > *", (els) => els.map((e) => e.textContent).join("\n"));
const hint = (page: Page) => page.getAttribute("#hint", "data-message");
const saved = (f: Fixture) => f.git(f.remote, "show", "main:index.adoc") + "\n";

async function save(page: Page) {
  await page.keyboard.press("ControlOrMeta+s");
  await page.waitForFunction(() => document.getElementById("status")!.textContent === "Saved");
}

/** Real clipboard: copy plain text from a scratch text area, paste into the selection. */
async function paste(page: Page, text: string, at: [string, number], to?: [string, number]) {
  await page.evaluate((text) => {
    const source = document.createElement("textarea");
    source.id = "clipboard-source";
    source.value = text;
    document.body.append(source);
    source.select();
  }, text);
  await page.keyboard.press("ControlOrMeta+c");
  await page.evaluate(() => document.getElementById("clipboard-source")!.remove());
  await select(page, at, to);
  await page.keyboard.press("ControlOrMeta+v");
  await page.waitForTimeout(100);
}

e2eTest(
  `structure-text.feature: Enter splits a paragraph and the diff stays local (${BROWSER})`,
  () =>
    withDoc(INDEX, async (page, f) => {
      await select(page, ["First paragraph", 15]);
      await page.keyboard.press("Enter");
      assertEquals(await texts(page), ["First paragraph", "goes on here.", "Second paragraph."]);
      await save(page);
      assertEquals(
        saved(f),
        "= Title\n\nFirst paragraph\n\ngoes on here.\n\n++++\ncode\n++++\n\nSecond paragraph.\n",
      );
    }),
);

e2eTest(
  `structure-text.feature: Enter at the end of a paragraph creates an empty paragraph (${BROWSER})`,
  () =>
    withDoc(INDEX, async (page) => {
      await select(page, ["Second paragraph.", 17]);
      await page.keyboard.press("Enter");
      assertEquals(await texts(page), ["First paragraph goes on here.", "Second paragraph.", ""]);
      const placeholder = await page.$eval(
        "p.editable.empty",
        (p) => getComputedStyle(p, "::before").content,
      );
      assertEquals(placeholder, '"Empty paragraphs are not saved."');
      assert(await page.isDisabled("#save"));
    }),
);

e2eTest(
  `structure-text.feature: Backspace at the start of a paragraph joins it to the one before (${BROWSER})`,
  () =>
    withDoc(INDEX, async (page) => {
      const before = await snapshot(page);
      await select(page, ["First paragraph", 15]);
      await page.keyboard.press("Enter");
      assert(!(await page.isDisabled("#save")));
      await page.keyboard.press("Backspace");
      assertEquals(await snapshot(page), before);
      assert(await page.isDisabled("#save"));
    }),
);

e2eTest(
  `structure-text.feature: Edits that touch a read-only block are refused (${BROWSER})`,
  async () => {
    const actions: [string, (p: Page) => Promise<void>][] = [
      ['types "x"', (p) => p.keyboard.type("x")],
      ["presses Delete", (p) => p.keyboard.press("Delete")],
      ["presses Enter", (p) => p.keyboard.press("Enter")],
      ['pastes "x"', (p) => paste(p, "x", ["First", 0], ["Second", 0])],
    ];
    for (const [name, act] of actions) {
      await withDoc(INDEX, async (page) => {
        const before = await snapshot(page);
        await select(page, ["First", 0], ["Second", 0]);
        await act(page);
        assertEquals(await snapshot(page), before, name);
        assertEquals(await hint(page), "M-05", name);
      });
    }
  },
);

e2eTest(
  `structure-text.feature: Typing between two read-only blocks creates a paragraph (${BROWSER})`,
  () =>
    withDoc("++++\none\n++++\n\n++++\ntwo\n++++\n", async (page, f) => {
      // The gap: below the first block, above the second.
      const [first, second] = await page.$$eval(
        ".readonly",
        (els) => els.map((e) => e.getBoundingClientRect().toJSON()),
      );
      await page.mouse.click(first.left + 20, (first.bottom + second.top) / 2);
      await page.keyboard.type("Between.");
      assertEquals(await texts(page), ["Between."]);
      await save(page);
      assertEquals(saved(f), "++++\none\n++++\n\nBetween.\n\n++++\ntwo\n++++\n");
    }),
);

e2eTest(
  `structure-text.feature: Pasted lines become paragraphs and stay literal (${BROWSER})`,
  () =>
    withDoc(INDEX, async (page, f) => {
      await paste(page, "\n*one*\n\n== two", ["Second paragraph.", 17]);
      assertEquals((await texts(page)).slice(1), ["Second paragraph.", "*one*", "== two"]);
      await save(page);
      assert(saved(f).endsWith("Second paragraph.\n\n++*one*++\n\n{empty}== two\n"), saved(f));
    }),
);

e2eTest(
  `structure-text.feature: Blocks separated by a hidden comment are not joined (${BROWSER})`,
  () =>
    withDoc("One.\n\n// a note for developers\n\nTwo.\n", async (page) => {
      const before = await snapshot(page);
      await select(page, ["Two.", 0]);
      await page.keyboard.press("Backspace");
      assertEquals(await snapshot(page), before);
      await select(page, ["One", 0], ["Two", 0]);
      await page.keyboard.type("x");
      assertEquals(await snapshot(page), before);
      assertEquals(await hint(page), "M-05");
    }),
);

e2eTest(
  `structure-text.feature: Undo and redo cover structure edits, also after a save (${BROWSER})`,
  () =>
    withDoc(INDEX, async (page, f) => {
      await select(page, ["First paragraph", 15]);
      await page.keyboard.press("Enter");
      await save(page);
      await page.keyboard.press("ControlOrMeta+z");
      assertEquals(await texts(page), ["First paragraph goes on here.", "Second paragraph."]);
      assertEquals(await page.textContent("#status"), "Unsaved changes");
      await page.keyboard.press("ControlOrMeta+y");
      assert(await page.isDisabled("#save"));
      assertEquals(saved(f).split("\n\n").length, 5);
    }),
);

const styleSelect = '[data-control="style"]';
/** The style menu's options: value, and whether each is shown and enabled. */
const styleOptions = (page: Page) =>
  page.$$eval(
    `${styleSelect} option`,
    (os) =>
      (os as HTMLOptionElement[]).map((o) =>
        `${o.value}${o.hidden ? " hidden" : ""}${o.disabled ? " disabled" : ""}`
      ),
  );

e2eTest(
  `structure-text.feature: A paragraph becomes a heading (${BROWSER})`,
  () =>
    withDoc(INDEX, async (page, f) => {
      await select(page, ["Second paragraph.", 3]);
      assertEquals(await styleOptions(page), [
        "normal",
        "1",
        "2 disabled",
        "3 disabled",
        "4 hidden disabled",
        "5 hidden disabled",
        "NOTE",
        "TIP",
        "IMPORTANT",
        "CAUTION",
        "WARNING",
      ]);
      await page.selectOption(styleSelect, "1");
      assertEquals(await page.$eval("h2.editable", (h) => h.textContent), "Second paragraph.");
      // The caret stays in the heading: typing goes on there.
      await page.keyboard.type("!");
      await save(page);
      assert(saved(f).endsWith("\n\n== Sec!ond paragraph.\n"), saved(f));
    }),
);

e2eTest(
  `structure-text.feature: A heading becomes a paragraph again (${BROWSER})`,
  () =>
    withDoc(INDEX, async (page) => {
      await select(page, ["Second paragraph.", 3]);
      await page.selectOption(styleSelect, "1");
      await page.selectOption(styleSelect, "normal");
      assertEquals(await texts(page), ["First paragraph goes on here.", "Second paragraph."]);
      assert(await page.isDisabled("#save"));
    }),
);

e2eTest(
  `structure-text.feature: Changing a heading's text keeps its old ID (${BROWSER})`,
  () =>
    withDoc(
      "= Title\n\n== Getting started\n\nSee <<_getting_started>>.\n",
      async (page, f) => {
        await select(page, ["Getting started", 0], ["Getting started", 15]);
        await page.keyboard.type("First steps");
        await save(page);
        const source = saved(f);
        assertEquals(
          source,
          "= Title\n\n[[_getting_started]]\n== First steps\n\nSee <<_getting_started>>.\n",
        );
        const html = Asciidoctor().convert(source) as string;
        assert(/<h2 id="_getting_started">First steps<\/h2>/.test(html), html);
        assert(html.includes('<a href="#_getting_started">First steps</a>'), html);
      },
    ),
);

e2eTest(
  `structure-text.feature: The document title stays read-only (${BROWSER})`,
  () =>
    withDoc(INDEX, async (page) => {
      await page.click("h1.doc-title");
      assert(await page.isDisabled(styleSelect));
      await page.keyboard.type("x");
      assertEquals(await hint(page), "M-05");
    }),
);

e2eTest(
  `REQ-082, QS-16: the caret stays in place when its block is redrawn, also on undo (${BROWSER})`,
  () =>
    withDoc(INDEX, async (page) => {
      await select(page, ["Second paragraph.", 3]);
      await page.selectOption(styleSelect, "1");
      await page.keyboard.type("1");
      await page.keyboard.press("ControlOrMeta+z");
      await page.keyboard.press("ControlOrMeta+z");
      await page.keyboard.type("2");
      assertEquals(await texts(page), ["First paragraph goes on here.", "Sec2ond paragraph."]);
    }),
);
