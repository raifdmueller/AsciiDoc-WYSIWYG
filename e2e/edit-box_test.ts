// UC-07, edit-box.feature (C-11, C-15, REQ-090 to REQ-095): boxes and admonition paragraphs in a real
// browser with real keys and a real Git remote.
import { assert, assertEquals } from "@std/assert";
import type { Page } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import { BROWSER, e2eTest, openPage, select, withEditorPage } from "./editor-page.ts";

const INDEX = "Intro.\n\nNOTE: Short note.\n";
const styleSelect = '[data-control="style"]';

function withDoc(content: string, fn: (page: Page, f: Fixture) => Promise<void>) {
  return withEditorPage(
    { "index.adoc": content },
    ["--doc", "index.adoc"],
    async ({ f, b, page, problems }) => {
      await openPage(page, b.url);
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

/** REQ-094: the Insert menu offers box kinds; code it may offer anyway (REQ-115). */
const boxOffered = async (page: Page) => {
  await page.waitForTimeout(50);
  return await page.$eval(
    '[data-control="insert"]',
    (s) =>
      !(s as HTMLSelectElement).disabled &&
      !s.querySelector<HTMLOptionElement>('option[value="sidebar"]')!.disabled,
  );
};

const saved = (f: Fixture) => f.git(f.remote, "show", "main:index.adoc") + "\n";

async function save(page: Page) {
  await page.keyboard.press("ControlOrMeta+s");
  await page.waitForFunction(() => document.getElementById("status")!.textContent === "Saved");
}

e2eTest(
  `edit-box.feature: An admonition paragraph shows as a box and its text is editable (${BROWSER})`,
  () =>
    withDoc(INDEX, async (page, f) => {
      const box = page.locator('p.admonition[role="note"]');
      assertEquals(await box.getAttribute("aria-label"), "Note");
      assertEquals(await box.textContent(), "Short note.");
      await select(page, ["Short note.", 10]);
      await page.keyboard.type(" here");
      await save(page);
      assertEquals(saved(f), INDEX.replace("Short note.", "Short note here."));
    }),
);

e2eTest(
  `edit-box.feature: An admonition paragraph changes its label (${BROWSER})`,
  () =>
    withDoc(INDEX, async (page, f) => {
      await select(page, ["Short note.", 3]);
      assertEquals(await page.inputValue(styleSelect), "NOTE");
      await page.selectOption(styleSelect, "IMPORTANT");
      // The caret stays in the box: typing goes on there.
      await page.keyboard.type("!");
      await save(page);
      assertEquals(saved(f), "Intro.\n\nIMPORTANT: Sho!rt note.\n");
    }),
);

e2eTest(
  `edit-box.feature: A paragraph becomes a note and back (${BROWSER})`,
  () =>
    withDoc(INDEX, async (page) => {
      await select(page, ["Intro.", 2]);
      await page.selectOption(styleSelect, "NOTE");
      assertEquals(await page.locator("p.admonition").count(), 2);
      assert(!(await page.isDisabled("#save")));
      await page.selectOption(styleSelect, "normal");
      assertEquals(await page.locator("p.admonition").count(), 1);
      assert(await page.isDisabled("#save"));
    }),
);

e2eTest(
  `edit-box.feature: Enter after an admonition paragraph starts a normal paragraph (${BROWSER})`,
  () =>
    withDoc(INDEX, async (page, f) => {
      await select(page, ["Short note.", 11]);
      await page.keyboard.press("Enter");
      await page.keyboard.type("Next.");
      assertEquals(await page.locator("p.admonition").count(), 1);
      await save(page);
      assertEquals(saved(f), INDEX + "\nNext.\n");
    }),
);

e2eTest(
  `edit-box.feature: Enter inside an admonition paragraph keeps the first part a note (${BROWSER})`,
  () =>
    withDoc(INDEX, async (page, f) => {
      await select(page, ["Short note.", 5]);
      await page.keyboard.press("Enter");
      await save(page);
      assertEquals(saved(f), "Intro.\n\nNOTE: Short\n\nnote.\n");
    }),
);

// C-11: sidebars, examples and admonition blocks (#69).
const BOXES = "Intro.\n\n[WARNING]\n.Careful\n====\nBack up first.\n\n* one\n* two\n====\n\n" +
  "****\nSide note.\n****\n\nNOTE: Short note.\n";

e2eTest(
  `edit-box.feature: Boxes show their kind, title and content (${BROWSER})`,
  () =>
    withDoc(BOXES, async (page) => {
      const groups = await page.evaluate(() =>
        [...document.querySelectorAll('#editor [role="group"]')].map((g) => ({
          name: g.getAttribute("aria-label"),
          owned: g.getAttribute("aria-owns")!.split(" ").map((id) =>
            document.getElementById(id)?.textContent ?? null
          ),
        }))
      );
      assertEquals(groups, [
        { name: "Warning: Careful", owned: ["Back up first.", ""] },
        { name: "Sidebar", owned: ["Side note."] },
      ]);
      // The list in the warning is owned as a list; its items by the list.
      const list = page.locator('[role="group"][aria-label="Warning: Careful"]');
      const listId = (await list.getAttribute("aria-owns"))!.split(" ")[1];
      assertEquals(await page.getAttribute(`#${listId}`, "role"), "list");
      // REQ-090: a sidebar shows no label.
      assertEquals(await page.locator(".fence-open .fence-label").allTextContents(), ["Warning"]);
      assertEquals(await page.locator(".fence-open").count(), 2);
      assertEquals(await page.locator(".fence-open .fence-title").first().textContent(), "Careful");
      assertEquals(await page.locator(".readonly").count(), 0);
    }),
);

e2eTest(
  `edit-box.feature: Editing a paragraph in a box changes only its line (${BROWSER})`,
  () =>
    withDoc(BOXES, async (page, f) => {
      await select(page, ["Back up first", 13]);
      await page.keyboard.type(" today");
      await save(page);
      assertEquals(saved(f), BOXES.replace("Back up first.", "Back up first today."));
    }),
);

e2eTest(
  `edit-box.feature: Lists inside a box behave as outside (${BROWSER})`,
  () =>
    withDoc(BOXES, async (page, f) => {
      await select(page, ["two", 3]);
      await page.keyboard.press("Enter");
      await page.keyboard.type("three");
      await save(page);
      assert(saved(f).includes("* one\n* two\n* three\n====\n"), saved(f));
    }),
);

e2eTest(
  `edit-box.feature: Backspace at the start of a box does not remove its border (${BROWSER})`,
  () =>
    withDoc(BOXES, async (page) => {
      await select(page, ["Back up first.", 0]);
      await page.keyboard.press("Backspace");
      await select(page, ["Side note.", 10]);
      await page.keyboard.press("Delete");
      assert(await page.isDisabled("#save"));
      assertEquals(await page.locator(".fence").count(), 4);
    }),
);

e2eTest(
  `edit-box.feature: An edit across a box's border is refused (${BROWSER})`,
  () =>
    withDoc(BOXES, async (page) => {
      await select(page, ["Intro", 0], ["Back up", 7]);
      await page.keyboard.type("x");
      assertEquals(await page.textContent("#hint"), "This part cannot be edited yet.");
      assert(await page.isDisabled("#save"));
      assertEquals(await page.locator(".fence").count(), 4);
    }),
);

e2eTest(
  `edit-box.feature: Enter in an empty last paragraph leaves the box (${BROWSER})`,
  () =>
    withDoc(BOXES, async (page, f) => {
      await select(page, ["Side note.", 10]);
      await page.keyboard.press("Enter");
      await page.keyboard.press("Enter");
      await page.keyboard.type("After the box.");
      await save(page);
      assert(saved(f).includes("****\nSide note.\n****\n\nAfter the box.\n"), saved(f));
    }),
);

e2eTest(
  `edit-box.feature: An emptied box is not saved (${BROWSER})`,
  () =>
    withDoc(BOXES, async (page, f) => {
      await select(page, ["Side note.", 0], ["Side note.", 10]);
      await page.keyboard.press("Delete");
      assertEquals(
        await page.getAttribute("p.empty", "data-placeholder"),
        "Empty boxes are not saved.",
      );
      await save(page);
      assertEquals(saved(f).split("\n").includes("****"), false);
      // TD-08: the editor keeps the empty box; typed text saves it as a new box.
      assertEquals(await page.locator(".fence").count(), 4);
      await page.keyboard.type("Again.");
      await save(page);
      assert(saved(f).includes("\n****\nAgain.\n****\n"), saved(f));
    }),
);

e2eTest(
  `edit-box.feature: An emptied box with a title keeps title and fences (${BROWSER})`,
  () =>
    withDoc(BOXES, async (page, f) => {
      await select(page, ["Back up first.", 0], ["two", 3]);
      await page.keyboard.press("Delete");
      assertEquals(await page.getAttribute("p.empty", "data-placeholder"), "Empty box");
      await save(page);
      assert(saved(f).includes("[WARNING]\n.Careful\n====\n====\n"), saved(f));
    }),
);

// UC-07 steps 3 to 5: Insert, the box menu and Remove box (#70).
const insertSelect = '[data-control="insert"]';
const boxSelect = '[data-control="box"]';

e2eTest(
  `edit-box.feature: Insert a note around a paragraph (${BROWSER})`,
  () =>
    withDoc(BOXES, async (page, f) => {
      await select(page, ["Intro.", 2]);
      await page.selectOption(insertSelect, "TIP");
      assertEquals(await page.inputValue(insertSelect), "");
      assertEquals(await page.locator(".fence-open .fence-label").first().textContent(), "Tip");
      // The caret stays in the paragraph, now inside the box.
      await page.keyboard.type("!");
      await save(page);
      assert(saved(f).startsWith("[TIP]\n====\nIn!tro.\n====\n\n[WARNING]\n"), saved(f));
    }),
);

e2eTest(
  `edit-box.feature: The insert menu offers no box for a selection that reaches into a box (${BROWSER})`,
  () =>
    withDoc(BOXES, async (page) => {
      await select(page, ["Intro", 0], ["Back up first", 13]);
      assertEquals(await boxOffered(page), false);
      await select(page, ["Intro.", 2]);
      assertEquals(await boxOffered(page), true);
    }),
);

e2eTest(
  `edit-box.feature: The insert menu offers no third box level (${BROWSER})`,
  () =>
    withDoc("====\n****\nDeep.\n****\n====\n", async (page) => {
      await select(page, ["Deep.", 2]);
      assertEquals(await boxOffered(page), false);
    }),
);

e2eTest(
  `edit-box.feature: Changing a box's kind rewrites only its style line (${BROWSER})`,
  () =>
    withDoc(BOXES, async (page, f) => {
      await select(page, ["Back up first.", 3]);
      assertEquals(await page.inputValue(boxSelect), "WARNING");
      await page.selectOption(boxSelect, "CAUTION");
      assertEquals(await page.inputValue(boxSelect), "CAUTION");
      await save(page);
      assertEquals(saved(f), BOXES.replace("[WARNING]", "[CAUTION]"));
    }),
);

e2eTest(
  `edit-box.feature: Removing a box keeps its content (${BROWSER})`,
  () =>
    withDoc(BOXES, async (page, f) => {
      await select(page, ["Side note.", 3]);
      await page.selectOption(boxSelect, "remove");
      assert(await page.isDisabled(boxSelect));
      await save(page);
      assertEquals(saved(f), BOXES.replace("****\nSide note.\n****", "Side note."));
    }),
);

e2eTest(
  `edit-box.feature: Removing a box with a title asks first (${BROWSER})`,
  () =>
    withDoc(BOXES, async (page) => {
      await select(page, ["Back up first.", 3]);
      await page.selectOption(boxSelect, "remove");
      const dialog = page.locator("#confirm-dialog");
      await dialog.waitFor({ state: "visible" });
      assertEquals(
        await page.textContent("#confirm-text"),
        "This box has a title or a link target that will be lost. Remove the box anyway?",
      );
      await page.click("#confirm-dialog >> text=Cancel");
      await dialog.waitFor({ state: "hidden" });
      await page.waitForTimeout(50);
      assertEquals(await page.locator(".fence").count(), 4);
      assertEquals(await page.inputValue(boxSelect), "WARNING");
      await page.selectOption(boxSelect, "remove");
      await page.click("#confirm-ok");
      // The dialog's close event arrives after the click.
      await page.waitForFunction(() => document.querySelectorAll(".fence").length === 2);
      assertEquals(await page.locator(".fence-title").count(), 0);
    }),
);

e2eTest(
  `edit-box.feature: A box inserted around a box gets its own delimiter length (${BROWSER})`,
  () =>
    withDoc("Intro.\n\n====\nInner.\n====\n", async (page, f) => {
      await select(page, ["Intro", 0], ["Inner", 5]);
      await page.selectOption(insertSelect, "example");
      await save(page);
      assertEquals(saved(f), "=====\nIntro.\n\n====\nInner.\n====\n=====\n");
    }),
);

e2eTest(
  `edit-box.feature: Undo of an inserted box is one step (${BROWSER})`,
  () =>
    withDoc(BOXES, async (page) => {
      await select(page, ["Intro.", 2]);
      await page.selectOption(insertSelect, "TIP");
      assertEquals(await page.locator(".fence").count(), 6);
      await page.keyboard.press("ControlOrMeta+z");
      assertEquals(await page.locator(".fence").count(), 4);
      assert(await page.isDisabled("#save"));
    }),
);
