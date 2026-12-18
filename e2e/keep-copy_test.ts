// REQ-018, UC-01 8a: "Keep a copy of my text" downloads the written-back source in a real browser.
import { assert, assertEquals } from "@std/assert";
import { BROWSER, e2eTest, openPage, withEditorPage } from "./editor-page.ts";

const DOC = "= Guide\r\n\r\nFirst paragraph.\r\nSecond line.\r\n";

e2eTest(
  `REQ-018: Keep a copy of my text downloads the written-back source (${BROWSER})`,
  () =>
    withEditorPage(
      { "guide.adoc": DOC },
      ["--doc", "guide.adoc"],
      async ({ b, page, problems }) => {
        await openPage(page, b.url);
        await page.waitForSelector("body[data-state=document]");
        assert(await page.isHidden("#copy"));
        await page.click("p.editable");
        await page.keyboard.press("ControlOrMeta+End");
        await page.keyboard.type(" Use *stars*.");
        await page.waitForSelector("#copy:not([hidden])");
        const [download] = await Promise.all([page.waitForEvent("download"), page.click("#copy")]);
        assertEquals(download.suggestedFilename(), "guide.adoc");
        const content = await Deno.readTextFile((await download.path())!);
        assertEquals(
          content,
          "= Guide\r\n\r\nFirst paragraph.\r\nSecond line. Use ++*stars*.++\r\n",
        );
        assertEquals(problems, []);
      },
    ),
);
