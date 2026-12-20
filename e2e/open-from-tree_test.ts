// UC-06, SM-02, REQ-068 to REQ-071, REQ-087, BR-30: open-from-tree.feature in a real browser against
// a real Git remote. The list itself (tracked files, hidden paths, the token) is tested at the
// backend (backend/test/document-list_test.ts).
import { assert, assertEquals } from "@std/assert";
import type { Page } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import { BROWSER, e2eTest, openPage, select, withEditorPage } from "./editor-page.ts";
import { refuseStoring, seedUnsavedChanges } from "./browser-unsaved-changes.ts";

const FILES: Record<string, string> = {
  "README.adoc": "Read me first.\n",
  "docs/guide.adoc": "The guide.\n",
  "docs/notes.txt": "Notes.\n",
  ".github/hidden.adoc": "Hidden.\n",
};

/** The Background: tracked files, an untracked one, and README.adoc open in the editor. */
function withProject(
  fn: (page: Page, f: Fixture) => Promise<void>,
  extra: Record<string, string | Uint8Array> = {},
) {
  return withEditorPage(
    {},
    ["--doc", "README.adoc"],
    async ({ f, b, page, problems }) => {
      await openPage(page, b.url);
      await page.waitForSelector("body[data-state=document]");
      await fn(page, f);
      assertEquals(problems.filter((p) => !p.includes("Failed to load resource")), []);
    },
    async (f) => {
      for (const [path, content] of Object.entries({ ...FILES, ...extra })) {
        const file = `${f.clone}/${path}`;
        await Deno.mkdir(file.slice(0, file.lastIndexOf("/")), { recursive: true });
        if (typeof content === "string") await Deno.writeTextFile(file, content);
        else await Deno.writeFile(file, content);
      }
      f.git(f.clone, "rm", "-q", "index.adoc"); // the fixture's own document
      f.git(f.clone, "add", "--all");
      f.git(f.clone, "commit", "-q", "-m", "project");
      f.git(f.clone, "push", "-q");
      await Deno.writeTextFile(`${f.clone}/docs/draft.adoc`, "Untracked.\n");
    },
  );
}

/** The tree rows as indented names, folders with "+" (collapsed) or "-" (open). */
const treeRows = (page: Page) =>
  page.$$eval("#tree [role=treeitem]", (items) =>
    items.map((item) => {
      const depth = Number(item.getAttribute("aria-level")) - 1;
      const expanded = item.getAttribute("aria-expanded");
      const sign = expanded === null ? "" : expanded === "true" ? "- " : "+ ";
      const mark = item.querySelector(".draft-mark")?.textContent;
      return "  ".repeat(depth) + sign + item.querySelector(".name")!.textContent +
        (mark ? ` (${mark})` : "");
    }));

async function openTree(page: Page) {
  await page.keyboard.press("Control+O");
  await page.waitForSelector("#tree-dialog[open]");
}

/** Clicks the row with this name in the tree. */
const row = (page: Page, name: string) =>
  page.locator("#tree [role=treeitem]", { has: page.locator(".name", { hasText: name }) })
    .first();

const paragraphs = (page: Page) =>
  page.$$eval(".ProseMirror p", (ps) => ps.map((p) => p.textContent));
const fragment = (page: Page) => page.evaluate(() => location.hash);
const message = (page: Page) => page.getAttribute("#message", "data-message");

async function openGuide(page: Page) {
  await openTree(page);
  await row(page, "docs").click();
  await row(page, "guide.adoc").click();
}

e2eTest(
  `open-from-tree.feature: The tree opens with folders collapsed (${BROWSER})`,
  () =>
    withProject(async (page) => {
      await openTree(page);
      assertEquals(await treeRows(page), ["+ docs", "README.adoc"]);
      // REQ-068: the keyboard alone opens the folder.
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowRight");
      assertEquals(await treeRows(page), ["- docs", "  guide.adoc", "README.adoc"]);
      await page.keyboard.press("Escape");
      assertEquals(await page.$("#tree-dialog[open]"), null);
    }),
);

e2eTest(
  `open-from-tree.feature: Filtering by name opens the matching folders (${BROWSER})`,
  () =>
    withProject(async (page) => {
      await openTree(page);
      await page.getByLabel("Find a document").fill("GUI");
      assertEquals(await treeRows(page), ["- docs", "  guide.adoc"]);
    }),
);

e2eTest(
  `open-from-tree.feature: Switching documents keeps unsaved text as a draft (${BROWSER})`,
  () =>
    withProject(async (page) => {
      await select(page, ["Read me first.", 14]);
      await page.keyboard.type("x");
      await openGuide(page);
      await page.waitForFunction(() =>
        document.getElementById("path")!.textContent === "docs/guide.adoc"
      );
      assertEquals(await paragraphs(page), ["The guide."]);
      assertEquals(await fragment(page), "#doc=docs%2Fguide.adoc");
      await page.goBack();
      await page.waitForFunction(() =>
        document.getElementById("path")!.textContent === "README.adoc"
      );
      assertEquals(
        await page.textContent('[data-action="restore"]'),
        "Restore unsaved changes",
      );
    }),
);

e2eTest(
  `open-from-tree.feature: The editor stays when the draft cannot be stored (${BROWSER})`,
  () =>
    withProject(async (page) => {
      await refuseStoring(page);
      await select(page, ["Read me first.", 14]);
      await page.keyboard.type("x");
      await openGuide(page);
      await page.waitForSelector("#message[data-message=M-20]");
      assertEquals(await paragraphs(page), ["Read me first.x"]);
      assertEquals(await fragment(page), "#doc=README.adoc");
      assertEquals(await page.textContent('[data-action="keep-copy"]'), "Keep a copy of my text");
    }),
);

e2eTest(
  `open-from-tree.feature: A document that cannot be loaded keeps the current one open (${BROWSER})`,
  () =>
    withProject(async (page) => {
      await openGuide(page);
      await page.waitForSelector("#message[data-message=M-11]");
      assertEquals(await paragraphs(page), ["Read me first."]);
      assertEquals(await fragment(page), "#doc=README.adoc");
    }, { "docs/guide.adoc": new Uint8Array([0x54, 0xff, 0xfe, 0x0a]) }),
);

e2eTest(
  `open-from-tree.feature: A save that ends in a conflict keeps the writer on the document (${BROWSER})`,
  () =>
    withProject(async (page, f) => {
      // Someone else changes README.adoc on the remote.
      f.git(f.clone, "fetch", "-q");
      const other = `${f.dir}/other`;
      f.git(f.dir, "clone", "-q", f.remote, other);
      f.git(other, "config", "user.name", "Other");
      f.git(other, "config", "user.email", "other@example.invalid");
      await Deno.writeTextFile(`${other}/README.adoc`, "Read me later.\n");
      f.git(other, "commit", "-q", "-am", "other");
      f.git(other, "push", "-q");
      // The save is held until the writer has chosen another document.
      let release = () => {};
      const held = new Promise<void>((resolve) => release = resolve);
      await page.route("**/api/v1/document?**", async (route) => {
        if (route.request().method() === "PUT") await held;
        await route.continue();
      });
      await select(page, ["Read me first.", 14]);
      await page.keyboard.type("x");
      await page.click("#save");
      await openGuide(page);
      release();
      // R2: the writer may choose per block (SUC-08); cancelling leads to M-07 (REQ-119).
      await page.waitForSelector("#choose-dialog[open]");
      await page.click("#choose-cancel");
      await page.waitForSelector("#message[data-message=M-07]");
      assertEquals(await page.textContent("#path"), "README.adoc");
      assertEquals(await paragraphs(page), ["Read me first.x"]);
      assertEquals(await fragment(page), "#doc=README.adoc");
    }),
);

e2eTest(
  `open-from-tree.feature: Documents with drafts are marked (${BROWSER})`,
  () =>
    withProject(async (page) => {
      await seedUnsavedChanges(page, "docs/guide.adoc", {
        baseRevision: "sha256:" + "0".repeat(64),
        content: "Changed.\n",
      });
      // BR-79: the editor reads the drafts of the project when the page loads.
      await page.reload();
      await page.waitForSelector("body[data-state=document]");
      await openTree(page);
      await row(page, "docs").click();
      assertEquals(await treeRows(page), [
        "- docs",
        "  guide.adoc (Unsaved changes)",
        "README.adoc",
      ]);
    }),
);

e2eTest(
  `open-from-tree.feature: Large projects list the first 10,000 documents (${BROWSER})`,
  () =>
    withProject(async (page) => {
      // The backend's limit is tested in backend/test/document-list_test.ts; here the editor's part.
      await page.route("**/api/v1/documents", (route) =>
        route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({ documents: [{ path: "README.adoc" }], truncated: true }),
        }));
      await openTree(page);
      assertEquals(await page.getAttribute("#tree-message", "data-message"), "M-18");
      assertEquals(await treeRows(page), ["README.adoc"]);
    }),
);

e2eTest(
  `open-from-tree.feature: Paths are encoded in the address (${BROWSER})`,
  () =>
    withProject(async (page) => {
      await page.evaluate(() => (globalThis as { marker?: boolean }).marker = true);
      await openTree(page);
      await row(page, "a&token=x#b%+.adoc").click();
      await page.waitForFunction(() =>
        document.getElementById("path")!.textContent === "a&token=x#b%+.adoc"
      );
      assertEquals(await fragment(page), "#doc=a%26token%3Dx%23b%25%2B.adoc");
      assert(await page.evaluate(() => (globalThis as { marker?: boolean }).marker === true));
      assertEquals(await paragraphs(page), ["Odd."]);
    }, { "a&token=x#b%+.adoc": "Odd.\n" }),
);

e2eTest(
  `open-from-tree.feature: File names are shown as text (${BROWSER})`,
  () =>
    withProject(async (page) => {
      await openTree(page);
      assertEquals(await treeRows(page), [
        "+ __proto__",
        "+ docs",
        "<img src=x onerror=alert(1)>.adoc",
        "README.adoc",
      ]);
      assertEquals(await page.$$eval("#tree img", (imgs) => imgs.length), 0);
    }, { "<img src=x onerror=alert(1)>.adoc": "Image.\n", "__proto__/x.adoc": "Proto.\n" }),
);

e2eTest(`UC-06: the Open control shows the tree (${BROWSER})`, () =>
  withProject(async (page) => {
    assertEquals(await page.isEnabled('[data-control="open"]'), true);
    await page.click('[data-control="open"]');
    await page.waitForSelector("#tree-dialog[open]");
    await page.click("#tree-close");
    assertEquals(await message(page), null);
  }));
