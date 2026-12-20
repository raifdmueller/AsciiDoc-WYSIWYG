// UC-01 steps 6 to 9, SM-01, REQ-014 to REQ-017: save-wiki-mode.feature in a real browser against a real Git remote.
import { assert, assertEquals } from "@std/assert";
import type { Page } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import { BROWSER, e2eTest, openPage, withEditorPage } from "./editor-page.ts";
import { waitForUnsavedChanges } from "./browser-unsaved-changes.ts";

const GUIDE = "= Guide\n\nFirst paragraph.\n";

/** Opens guide.adoc, committed and pushed, in the editor. `before` runs after the backend started. */
function withGuide(
  fn: (page: Page, f: Fixture) => Promise<void>,
  before?: (f: Fixture) => Promise<void>,
) {
  return withEditorPage(
    { "guide.adoc": GUIDE },
    ["--doc", "guide.adoc"],
    async ({ f, b, page, problems }) => {
      await before?.(f);
      await openPage(page, b.url);
      await page.waitForSelector("body[data-state=document]");
      await fn(page, f);
      // A failed save answers with an error status, which the browser reports on the console.
      assertEquals(problems.filter((p) => !/status of (409|502|503)/.test(p)), []);
    },
    (f) => {
      f.git(f.clone, "add", "guide.adoc");
      f.git(f.clone, "commit", "-q", "-m", "guide");
      f.git(f.clone, "push", "-q");
      return Promise.resolve();
    },
  );
}

async function typeAtEnd(page: Page, text: string) {
  await page.click("p.editable");
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(text);
}

const remoteSubjects = (f: Fixture) => f.git(f.remote, "log", "--format=%s", "main").split("\n");

e2eTest(
  `REQ-016: Save shows "Saved" and the remote branch has the change (${BROWSER})`,
  () =>
    withGuide(async (page, f) => {
      await typeAtEnd(page, " More.");
      await page.click("#save");
      await page.waitForFunction(() => document.getElementById("status")!.textContent === "Saved");
      assertEquals(remoteSubjects(f)[0], "Update guide.adoc");
      assertEquals(f.git(f.remote, "show", "main:guide.adoc"), "= Guide\n\nFirst paragraph. More.");
      assert(await page.isDisabled("#save"));
      // Editing after a save starts from the saved text.
      await typeAtEnd(page, " Again.");
      assertEquals(await page.textContent("#status"), "Unsaved changes");
    }),
);

e2eTest(
  `save-wiki-mode.feature: Keyboard shortcut saves (${BROWSER})`,
  () =>
    withGuide(async (page, f) => {
      await page.evaluate(() => {
        addEventListener("keydown", (e) => {
          if (e.key.toLowerCase() === "s") {
            document.body.dataset.saveDefaultPrevented = String(e.defaultPrevented);
          }
        });
      });
      await typeAtEnd(page, " Shortcut.");
      await page.keyboard.press("ControlOrMeta+s");
      await page.waitForFunction(() => document.getElementById("status")!.textContent === "Saved");
      assertEquals(await page.getAttribute("body", "data-save-default-prevented"), "true");
      assertEquals(remoteSubjects(f)[0], "Update guide.adoc");
    }),
);

e2eTest(
  `save-wiki-mode.feature: Text is read-only while saving (${BROWSER})`,
  () =>
    withGuide(async (page) => {
      await typeAtEnd(page, " Slow.");
      await page.click("#save");
      assertEquals(await page.textContent("#status"), "Saving…");
      assertEquals(await page.getAttribute(".ProseMirror", "contenteditable"), "false");
      await page.waitForFunction(
        () => document.getElementById("status")!.textContent === "Saved",
        null,
        {
          timeout: 15_000,
        },
      );
      assertEquals(await page.getAttribute(".ProseMirror", "contenteditable"), "true");
    }, async (f) => {
      const hook = `${f.remote}/hooks/pre-receive`;
      await Deno.writeTextFile(hook, "#!/bin/sh\nsleep 2\n");
      await Deno.chmod(hook, 0o755);
    }),
);

/**
 * A developer pushes another text; the writer's save then stops. Since R2 the writer first gets the
 * choice per block (SUC-08); cancelling it leads to M-07 as in R0 (REQ-119).
 */
async function causeConflict(page: Page, f: Fixture) {
  const dev = `${f.dir}/developer`;
  f.git(f.dir, "clone", "-q", f.remote, dev);
  await Deno.writeTextFile(`${dev}/guide.adoc`, "= Guide\n\nDeveloper text.\n");
  f.git(dev, "commit", "-q", "-am", "developer");
  f.git(dev, "push", "-q");
  await typeAtEnd(page, " Mine.");
  await page.click("#save");
  await page.waitForSelector("#choose-dialog[open]");
  await page.click("#choose-cancel");
  await page.waitForSelector("#message[data-message=M-07]");
}

e2eTest(
  `save-wiki-mode.feature: Remote changes to the same document stop the save (${BROWSER})`,
  () =>
    withGuide(async (page, f) => {
      const head = f.git(f.clone, "rev-parse", "HEAD");
      await causeConflict(page, f);
      assertEquals(await page.textContent("p.editable"), "First paragraph. Mine.");
      assertEquals(await page.getAttribute(".ProseMirror", "contenteditable"), "false");
      assert(await page.isDisabled("#save"));
      // The working copy holds the developer's version and no commit of the writer (REQ-019).
      assert(f.git(f.clone, "rev-parse", "HEAD") !== head);
      assertEquals(f.git(f.clone, "rev-parse", "HEAD"), f.git(f.remote, "rev-parse", "main"));
      assertEquals(
        await Deno.readTextFile(`${f.clone}/guide.adoc`),
        "= Guide\n\nDeveloper text.\n",
      );
    }),
);

e2eTest(
  `save-wiki-mode.feature: The writer keeps a copy after a conflict (${BROWSER})`,
  () =>
    withGuide(async (page, f) => {
      await causeConflict(page, f);
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.click("[data-action=keep-copy]"),
      ]);
      assertEquals(download.suggestedFilename(), "guide.adoc");
      assertEquals(
        await Deno.readTextFile((await download.path())!),
        "= Guide\n\nFirst paragraph. Mine.\n",
      );
      assertEquals(await page.getAttribute("#message", "data-message"), "M-07");
    }),
);

e2eTest(
  `save-wiki-mode.feature: The writer loads the latest version after a conflict (${BROWSER})`,
  () =>
    withGuide(async (page, f) => {
      await causeConflict(page, f);
      const dialogs: string[] = [];
      page.on("dialog", (d) => (dialogs.push(d.message()), void d.accept()));
      await page.click("[data-action=load-latest]");
      await page.waitForFunction(() =>
        document.querySelector("p.editable")?.textContent === "Developer text."
      );
      assertEquals(dialogs, ["Your changes will be lost. Load the latest version?"]);
      assertEquals(await page.textContent("#status"), "");
      assert(await page.isDisabled("#save"));
      assert(await page.isHidden("#message"));
      assertEquals(await page.getAttribute(".ProseMirror", "contenteditable"), "true");
      await page.reload();
      await page.waitForSelector("body[data-state=document]");
      assert(await page.isHidden("#message")); // REQ-024: no draft is offered
    }),
);

e2eTest(
  `save-wiki-mode.feature: A successful save deletes the draft (${BROWSER})`,
  () =>
    withGuide(async (page) => {
      await typeAtEnd(page, " Saved.");
      await waitForUnsavedChanges(page, (drafts) => drafts.length === 1);
      await page.click("#save");
      await page.waitForFunction(() => document.getElementById("status")!.textContent === "Saved");
      await waitForUnsavedChanges(page, (drafts) => drafts.length === 0);
      await page.reload();
      await page.waitForSelector("body[data-state=document]");
      assert(await page.isHidden("#message"));
    }),
);

e2eTest(
  `save-wiki-mode.feature: The remote is not reachable (${BROWSER})`,
  () =>
    withGuide(async (page, f) => {
      f.git(f.clone, "remote", "set-url", "origin", `${f.dir}/gone.git`);
      await typeAtEnd(page, " Offline.");
      await page.click("#save");
      await page.waitForSelector("#message[data-message=M-08]");
      assertEquals(await page.textContent("p.editable"), "First paragraph. Offline.");
      assertEquals(await page.getAttribute(".ProseMirror", "contenteditable"), "true");
      assertEquals(await page.textContent("#status"), "Unsaved changes");
      assert(!(await page.isDisabled("#save")));
      assertEquals(await Deno.readTextFile(`${f.clone}/guide.adoc`), GUIDE);
    }),
);
