// UC-10, edit-code.feature (C-14, REQ-114 to REQ-116): code blocks in a real browser with real keys
// and a real Git remote.
import { assert, assertEquals } from "@std/assert";
import type { Page } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import { BROWSER, e2eTest, openPage, select, withEditorPage } from "./editor-page.ts";

const DOC = 'Intro.\n\n[source,bash]\n----\n./gradlew build\necho  "two  spaces"\n----\n';
const END = ["./gradlew build", "./gradlew build".length] as [string, number];
const codeSelect = '[data-control="code"]';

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

const saved = (f: Fixture) => f.git(f.remote, "show", "main:index.adoc") + "\n";
const codeText = (page: Page) => page.locator(".code pre").first().textContent();

async function save(page: Page) {
  await page.keyboard.press("ControlOrMeta+s");
  await page.waitForFunction(() => document.getElementById("status")!.textContent === "Saved");
}

e2eTest(
  `edit-code.feature: A code block shows in monospace with its language (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page) => {
      const code = page.locator(".code");
      assertEquals(await code.getAttribute("data-label"), "bash");
      assertEquals(await code.getAttribute("aria-label"), "Code: bash");
      assertEquals(await codeText(page), './gradlew build\necho  "two  spaces"');
      const font = await page.$eval(".code pre", (e) => getComputedStyle(e).fontFamily);
      assert(/mono|Menlo|Consolas/i.test(font), font);
      // The label is no text of the block.
      assertEquals(await page.locator(".code").textContent(), await codeText(page));
      assertEquals(await page.locator(".readonly").count(), 0);
    }),
);

e2eTest(
  `edit-code.feature: Code is written exactly as typed (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page, f) => {
      await select(page, END);
      await page.keyboard.type(" --info *.adoc");
      await save(page);
      assertEquals(saved(f), DOC.replace("./gradlew build", "./gradlew build --info *.adoc"));
    }),
);

e2eTest(
  `edit-code.feature: Enter and Tab insert a line and spaces (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page, f) => {
      await select(page, END);
      await page.keyboard.press("Enter");
      await page.keyboard.press("Tab");
      await page.keyboard.type("--offline");
      await save(page);
      assert(
        saved(f).includes('./gradlew build\n    --offline\necho  "two  spaces"\n'),
        saved(f),
      );
    }),
);

e2eTest(
  `UC-10 2b: Esc and then Tab leave a code block (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page) => {
      await page.evaluate(() => {
        const after = document.createElement("button");
        after.id = "after-editor";
        document.body.append(after);
      });
      await select(page, END);
      await page.keyboard.press("Escape");
      await page.keyboard.press("Tab");
      assertEquals(await page.evaluate(() => document.activeElement?.id), "after-editor");
      assertEquals(await codeText(page), './gradlew build\necho  "two  spaces"');
    }),
);

e2eTest(
  `edit-code.feature: Formatting is not offered in code (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page) => {
      await select(page, ["gradlew", 2]);
      await page.waitForFunction(() =>
        (document.querySelector('[data-control="code"]') as HTMLSelectElement).disabled === false
      );
      for (const id of ["bold", "italic", "monospace", "link"]) {
        assert(await page.isDisabled(`[data-control="${id}"]`), id);
      }
    }),
);

e2eTest(
  `edit-code.feature: Changing the language rewrites only the style line (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page, f) => {
      await select(page, ["gradlew", 2]);
      await page.waitForFunction(() =>
        (document.querySelector('[data-control="code"]') as HTMLSelectElement).value ===
          "lang:bash"
      );
      await page.selectOption(codeSelect, { label: "PowerShell" });
      assertEquals(await page.locator(".code").getAttribute("data-label"), "powershell");
      await save(page);
      assertEquals(saved(f), DOC.replace("[source,bash]", "[source,powershell]"));
    }),
);

e2eTest(
  `edit-code.feature: Insert a code block (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page, f) => {
      await select(page, ["Intro.", 3]);
      await page.selectOption('[data-control="insert"]', "code");
      await page.keyboard.type("make");
      await save(page);
      assert(saved(f).startsWith("Intro.\n\n----\nmake\n----\n"), saved(f));
    }),
);

e2eTest(
  `edit-code.feature: A line that would end the block is refused (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page) => {
      await select(page, END);
      await page.keyboard.press("Enter");
      await page.keyboard.type("----");
      assertEquals(await page.getAttribute("#hint", "data-message"), "M-23");
      assertEquals(await codeText(page), './gradlew build\n---\necho  "two  spaces"');
    }),
);

e2eTest(
  `REQ-115, UC-10 2c: Delete code block removes it with its metadata (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": DOC }, async (page, f) => {
      await select(page, ["gradlew", 2]);
      await page.waitForFunction(() =>
        (document.querySelector('[data-control="code"]') as HTMLSelectElement).disabled === false
      );
      await page.selectOption(codeSelect, "delete");
      assertEquals(await page.locator(".code").count(), 0);
      await save(page);
      assertEquals(saved(f), "Intro.\n");
    }),
);

const READ_ONLY: Record<string, string> = {
  'with the attribute subs="attributes+"': '[source,bash,subs="attributes+"]\n----\nx\n----\n',
  "with an include directive": "----\ninclude::other.adoc[]\n----\n",
  "larger than 64 KiB": `----\n${`${"x".repeat(80)}\n`.repeat(820)}----\n`,
};

for (const [feature, content] of Object.entries(READ_ONLY)) {
  e2eTest(
    `edit-code.feature: Code that Asciidoctor would change stays read-only (${BROWSER}, ${feature})`,
    () =>
      withDoc({ "index.adoc": "Intro.\n", "c.adoc": content }, async (page) => {
        assertEquals(await page.locator(".code").count(), 0);
        assertEquals(await page.locator(".readonly .readonly-label").allTextContents(), [
          "not editable yet",
        ]);
      }, "c.adoc"),
  );
}

e2eTest(
  `edit-code.feature: A literal block offers no language (${BROWSER})`,
  () =>
    withDoc({ "index.adoc": "Intro.\n", "lit.adoc": "....\nplain text\n....\n" }, async (page) => {
      await select(page, ["plain text", 2]);
      await page.waitForFunction(() =>
        (document.querySelector('[data-control="code"]') as HTMLSelectElement).disabled === false
      );
      const shown = await page.$$eval(
        '[data-control="code"] option',
        (options) =>
          options.filter((o) => !(o as HTMLOptionElement).hidden).map((o) => o.textContent),
      );
      assertEquals(shown, ["Code", "Delete code block"]);
    }, "lit.adoc"),
);
