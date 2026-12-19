// UC-13, SUC-13, SUC-03-R3: git-mode-drafts.feature (#130) in a real browser against a Git-mode
// backend. The steps on the draft list and the tree dot follow with #131, the publish dialog with
// #132.
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { Buffer } from "node:buffer";
import type { Page } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import { gitText } from "../web/src/git-messages.ts";
import { type Backend, startBackend } from "./backend-process.ts";
import { BROWSER, e2eTest, openPage, select, withEditorPage } from "./editor-page.ts";
import { PNG } from "./pictures-page.ts";

const GUIDE = "= Guide\n:imagesdir: images\n\nFirst paragraph.\n\nSecond paragraph.\n";
const INTRO = "= Intro\n\nHello.\n";
const NOTES = "notes of the developer\n";

interface Opened {
  page: Page;
  f: Fixture;
  b: Backend;
}

/** Opens guide.adoc in Git mode; guide.adoc, intro.adoc and notes.txt are committed and pushed. */
function withGit(
  fn: (o: Opened) => Promise<void>,
  prepare: (f: Fixture) => Promise<void> = () => Promise.resolve(),
) {
  return withEditorPage(
    { "guide.adoc": GUIDE, "intro.adoc": INTRO, "notes.txt": NOTES },
    ["--doc", "guide.adoc", "--mode", "git"],
    async ({ f, b, page, problems }) => {
      await openPage(page, b.url);
      await page.waitForSelector("body[data-state=document]");
      await fn({ page, f, b });
      // A refused save answers 409, which the browser reports on the console.
      assertEquals(problems.filter((p) => !/status of 409/.test(p)), []);
    },
    async (f) => {
      f.git(f.clone, "add", ".");
      f.git(f.clone, "commit", "-q", "-m", "docs");
      f.git(f.clone, "push", "-q");
      await prepare(f);
    },
  );
}

async function typeAtEnd(page: Page, text: string) {
  await page.locator("p.editable").first().click();
  await page.keyboard.press("End");
  await page.keyboard.type(text);
}

/** Saves with the keyboard and waits for M-36 and "Draft saved" (BR-61). */
async function saveDraft(page: Page) {
  await page.keyboard.press("ControlOrMeta+s");
  await page.waitForSelector("#message[data-message=M-36]");
  await page.waitForFunction(
    (text) => document.getElementById("status")!.textContent === text,
    gitText("draft-saved"),
  );
}

/** Opens the backend's address in a new browser context: no unsaved changes, no state. */
async function openElsewhere(page: Page, b: Backend): Promise<Page> {
  const other = await (await page.context().browser()!.newContext()).newPage();
  await openPage(other, b.url);
  await other.waitForSelector("body[data-state=document]");
  return other;
}

const recordPath = (f: Fixture) =>
  `${f.clone}/${f.git(f.clone, "rev-parse", "--git-path", "asciidoc-wysiwyg/drafts.json")}`;

/** The paths the draft record names; none when there is no record. */
async function recorded(f: Fixture): Promise<string[]> {
  try {
    const record = JSON.parse(await Deno.readTextFile(recordPath(f)));
    return record.entries.map((e: { path: string }) => e.path);
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) return [];
    throw e;
  }
}

const read = (f: Fixture, path: string) => Deno.readTextFile(`${f.clone}/${path}`);
const paragraphs = (page: Page) => page.locator("p.editable").allTextContents();
const status = (page: Page) => page.textContent("#status");

e2eTest(
  `git-mode-drafts.feature: Save writes a draft and commits nothing (${BROWSER})`,
  () =>
    withGit(async ({ page, f }) => {
      const head = f.git(f.clone, "rev-parse", "HEAD");
      const index = f.git(f.clone, "ls-files", "-s");
      await typeAtEnd(page, " More.");
      await saveDraft(page);
      assertEquals(await page.textContent("#message"), gitText("M-36"));
      assertEquals(await read(f, "guide.adoc"), GUIDE.replace("First paragraph.", "$& More."));
      assertEquals(f.git(f.clone, "rev-parse", "HEAD"), head);
      assertEquals(f.git(f.clone, "ls-files", "-s"), index);
      assertEquals(f.git(f.remote, "rev-parse", "main"), head);
      assertEquals(await page.isDisabled("#save"), true); // no unsaved changes
      // BR-63: the record lies under the Git directory; the working tree shows only the draft.
      assertEquals(await recorded(f), ["guide.adoc"]);
      assert(recordPath(f).startsWith(`${f.clone}/.git/`), recordPath(f));
      assertEquals(
        f.git(f.clone, "status", "--porcelain", "--untracked-files=all"),
        "M guide.adoc",
      );
    }),
);

e2eTest(
  `git-mode-drafts.feature: The developer's own changes stay untouched (${BROWSER})`,
  () =>
    withGit(async ({ page, f }) => {
      const staged = f.git(f.clone, "diff", "--cached");
      await typeAtEnd(page, " More.");
      await saveDraft(page);
      assertEquals(f.git(f.clone, "diff", "--cached"), staged);
      assertEquals(f.git(f.clone, "diff", "--cached", "--name-only"), "intro.adoc");
      assertEquals(await read(f, "notes.txt"), "the developer's bytes\n");
    }, async (f) => {
      await Deno.writeTextFile(`${f.clone}/intro.adoc`, INTRO + "\nStaged.\n");
      f.git(f.clone, "add", "intro.adoc");
      await Deno.writeTextFile(`${f.clone}/notes.txt`, "the developer's bytes\n");
    }),
);

Deno.test({
  name:
    `git-mode-drafts.feature: A file with the developer's uncommitted change cannot become a draft (${BROWSER})`,
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async (t) => {
    const changed = GUIDE + "\nThe developer's paragraph.\n";
    const changes: [string, (f: Fixture) => void][] = [
      ["changed without staging", () => {}],
      ["staged a change to", (f) => f.git(f.clone, "add", "guide.adoc")],
    ];
    for (const [change, stage] of changes) {
      await t.step(change, () =>
        withGit(async ({ page, f }) => {
          await typeAtEnd(page, " More.");
          await page.keyboard.press("ControlOrMeta+s");
          await page.waitForSelector("#message[data-message=M-47]");
          assertEquals(await page.textContent("#message"), gitText("M-47", { path: "guide.adoc" }));
          assertEquals(await status(page), "Unsaved changes");
          assertEquals((await paragraphs(page))[0], "First paragraph. More.");
          assertEquals(await read(f, "guide.adoc"), changed);
          assertEquals(await recorded(f), []);
        }, async (f) => {
          await Deno.writeTextFile(`${f.clone}/guide.adoc`, changed);
          stage(f);
        }));
    }
  },
});

e2eTest(
  `git-mode-drafts.feature: A draft shows when the document is opened again (${BROWSER})`,
  () =>
    withGit(async ({ page, b }) => {
      assertEquals(await page.isVisible("#draft-label"), false);
      await typeAtEnd(page, " More.");
      await saveDraft(page);
      assertEquals(await page.textContent("#draft-label"), gitText("draft-label"));
      const other = await openElsewhere(page, b);
      assertEquals((await paragraphs(other))[0], "First paragraph. More.");
      assertEquals(await other.isVisible("#draft-label"), true);
      assertEquals(await other.textContent("#draft-label"), "Draft");
    }),
);

/** The writer saved a draft; then the developer changed guide.adoc in the project folder. */
async function changedOutside(page: Page, f: Fixture): Promise<string> {
  await typeAtEnd(page, " More.");
  await saveDraft(page);
  const developers = (await read(f, "guide.adoc")).replace("Second", "The developer's second");
  await Deno.writeTextFile(`${f.clone}/guide.adoc`, developers);
  return developers;
}

e2eTest(
  `git-mode-drafts.feature: A draft changed outside the editor is never overwritten (${BROWSER})`,
  () =>
    withGit(async ({ page, f, b }) => {
      const developers = await changedOutside(page, f);
      const other = await openElsewhere(page, b);
      assertEquals(await paragraphs(other), [
        "First paragraph. More.",
        "The developer's second paragraph.",
      ]);
      await other.waitForSelector("#message[data-message=M-37]");
      assertEquals(await other.textContent("#message"), gitText("M-37"));
      assertEquals(await other.isVisible("#draft-label"), false);
      assertEquals(await read(f, "guide.adoc"), developers);
      assertEquals(await recorded(f), ["guide.adoc"]);
    }),
);

e2eTest(
  `git-mode-drafts.feature: Saving a draft changed outside the editor makes it a draft again (${BROWSER})`,
  () =>
    withGit(async ({ page, f, b }) => {
      const developers = await changedOutside(page, f);
      const other = await openElsewhere(page, b);
      await other.waitForSelector("#message[data-message=M-37]");
      // M-37: "Save to make it your draft again": Save works without a change.
      assertEquals(await other.isDisabled("#save"), false);
      assertEquals(await status(other), "");
      await other.click("#save");
      await other.waitForSelector("#message[data-message=M-36]");
      assertEquals(await other.isVisible("#draft-label"), true);
      assertEquals(await other.isDisabled("#save"), true);
      assertEquals(await read(f, "guide.adoc"), developers);
      const third = await openElsewhere(page, b);
      assertEquals(await third.isVisible("#draft-label"), true);
      assertEquals(await third.locator("#message[data-message=M-37]").count(), 0);
    }),
);

e2eTest(
  `git-mode-drafts.feature: A change on disk during editing leads to a merge (${BROWSER})`,
  () =>
    withGit(async ({ page, f }) => {
      const developers = GUIDE.replace("Second", "The developer's second");
      await Deno.writeTextFile(`${f.clone}/guide.adoc`, developers);
      f.git(f.clone, "commit", "-q", "-am", "developer"); // a clean file, changed on disk
      await typeAtEnd(page, " More.");
      await page.keyboard.press("ControlOrMeta+s");
      await page.waitForSelector("#message[data-message=M-14]");
      assertEquals(await paragraphs(page), [
        "First paragraph. More.",
        "The developer's second paragraph.",
      ]);
      assertEquals(await status(page), "Unsaved changes");
      assertEquals(await read(f, "guide.adoc"), developers); // nothing was written
      assertEquals(await recorded(f), []);
      await saveDraft(page);
      assertEquals(
        await read(f, "guide.adoc"),
        developers.replace("First paragraph.", "$& More."),
      );
    }),
);

e2eTest(
  `git-mode-drafts.feature: A picture that cannot be stored writes nothing (${BROWSER})`,
  () =>
    withGit(async ({ page, f }) => {
      await select(page, ["First paragraph.", 16]);
      await page.selectOption('[data-control="insert"]', "picture");
      await page.waitForSelector("#chooser-dialog[open]");
      await page.setInputFiles("#chooser-file", {
        name: "new.png",
        mimeType: "application/octet-stream",
        buffer: Buffer.from(PNG),
      });
      await page.waitForSelector("#picture-dialog[open]");
      await page.fill("#picture-description", "New");
      await page.click('#picture-form button[type="submit"]');
      await page.waitForFunction(() =>
        !(document.getElementById("picture-dialog") as HTMLDialogElement).open
      );
      // Someone adds a file of that name to the project folder.
      await Deno.mkdir(`${f.clone}/images`, { recursive: true });
      await Deno.writeTextFile(`${f.clone}/images/new.png`, "someone's file");
      await page.keyboard.press("ControlOrMeta+s");
      await page.waitForSelector("#message[data-message=M-27]");
      assertStringIncludes((await page.textContent("#message"))!, '"new-2.png"');
      assertEquals(await status(page), "Unsaved changes");
      assertEquals(await page.locator("figure.picture").count(), 1);
      assertEquals(await read(f, "guide.adoc"), GUIDE);
      assertEquals(await read(f, "images/new.png"), "someone's file");
      assertEquals(await recorded(f), []);
    }),
);

e2eTest(
  `git-mode-drafts.feature: A draft record behind a link is never followed (${BROWSER})`,
  () =>
    withGit(async ({ page, f, b }) => {
      assertStringIncludes(b.stderr(), "draft record: is a link; not read");
      await typeAtEnd(page, " More.");
      await page.keyboard.press("ControlOrMeta+s");
      await page.waitForSelector("#message[data-message=M-10]");
      assertEquals(await status(page), "Unsaved changes");
      assertEquals(await read(f, "notes.txt"), NOTES);
      assertEquals(await read(f, "guide.adoc"), GUIDE);
    }, async (f) => {
      const record = recordPath(f);
      await Deno.mkdir(record.slice(0, record.lastIndexOf("/")), { recursive: true });
      await Deno.symlink(`${f.clone}/notes.txt`, record);
    }),
);

e2eTest(
  `git-mode.feature: Drafts of a Git-mode run are uncommitted changes in Wiki mode (${BROWSER})`,
  () =>
    withGit(async ({ page, f, b }) => {
      await typeAtEnd(page, " More.");
      await saveDraft(page);
      await b.stop();
      const wiki = await startBackend(["serve", "--project", f.clone, "--doc", "guide.adoc"]);
      try {
        assertStringIncludes(wiki.stderr(), "Found 1 draft entry: guide.adoc");
        const other = await openElsewhere(page, wiki);
        assertEquals((await paragraphs(other))[0], "First paragraph. More.");
        await typeAtEnd(other, " Again.");
        await other.keyboard.press("ControlOrMeta+s");
        await other.waitForSelector("#message[data-message=M-10]");
        assertEquals(await read(f, "guide.adoc"), GUIDE.replace("First paragraph.", "$& More."));
      } finally {
        await wiki.stop();
      }
    }),
);
