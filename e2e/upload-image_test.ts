// UC-09 5 to 10, add-image.feature (#77: REQ-105, REQ-106, REQ-109 to REQ-113, REQ-129, SUC-11,
// SUC-12, SM-03, BR-38, BR-42): inserting and uploading pictures in a real browser, saved through a
// real backend into a real Git remote.
import { assert, assertEquals } from "@std/assert";
import { Buffer } from "node:buffer";
import type { Page } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import { BROWSER, e2eTest, openPage, select } from "./editor-page.ts";
import { PNG, save, saved, withPictures } from "./pictures-page.ts";
import { waitForUnsavedChanges } from "./browser-unsaved-changes.ts";

const DOC = "= Guide\n:imagesdir: images\n\nIntro.\n\n.Our logo\nimage::logo.png[Logo,200]\n";

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const u16 = (n: number) => [n >> 8, n & 255];

/** A PNG whose header declares `width` by `height` pixels; the data are not decodable. */
function pngHeader(width: number, height: number): Uint8Array {
  const u32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  return new Uint8Array([
    ...PNG.slice(0, 8),
    ...u32(13),
    ...ascii("IHDR"),
    ...u32(width),
    ...u32(height),
    8,
    2,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
  ]);
}

/** A JPEG header with an EXIF GPS latitude and a 1 by 1 frame (REQ-129). */
function jpegWithLocation(): Uint8Array {
  // Little-endian TIFF: IFD0 with the GPS pointer, the GPS IFD with GPSLatitude (tag 2).
  const tiff = [
    ...ascii("II"),
    42,
    0,
    8,
    0,
    0,
    0,
    1,
    0,
    0x25,
    0x88,
    4,
    0,
    1,
    0,
    0,
    0,
    26,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    1,
    0,
    2,
    0,
    5,
    0,
    3,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
  ];
  const app1 = [0xff, 0xe1, ...u16(2 + 6 + tiff.length), ...ascii("Exif\0\0"), ...tiff];
  const sof = [0xff, 0xc0, ...u16(11), 8, ...u16(1), ...u16(1), 1, 1, 0x11, 0];
  return new Uint8Array([0xff, 0xd8, ...app1, ...sof, 0xff, 0xd9]);
}

const GIF = new Uint8Array([...ascii("GIF89a"), 1, 0, 1, 0, 0, 0, 0, 0x3b]);

/** The cursor goes into "Intro." and Insert > Picture opens the chooser. */
async function choosePicture(page: Page) {
  // A click, as the writer would: it also ends the selection of a picture.
  await page.click("p.editable >> text=Intro.");
  await select(page, ["Intro.", 6]);
  await page.selectOption('[data-control="insert"]', "picture");
  await page.waitForSelector("#chooser-dialog[open]");
}

/**
 * "The writer uploads <file>": Insert > Picture > Upload from this computer, then the file. Ends
 * when the picture dialog opens or the chooser shows a message.
 */
async function upload(page: Page, name: string, bytes: Uint8Array) {
  await choosePicture(page);
  await page.setInputFiles("#chooser-file", {
    name,
    mimeType: "application/octet-stream",
    buffer: Buffer.from(bytes),
  });
  await page.waitForSelector("#picture-dialog[open], #chooser-message:not([hidden])");
}

/** Confirms the open picture dialog with `description`. */
async function confirmPicture(page: Page, description: string) {
  await page.fill("#picture-description", description);
  await page.click('#picture-form button[type="submit"]');
  await page.waitForFunction(() =>
    !(document.getElementById("picture-dialog") as HTMLDialogElement).open
  );
}

/** The paths the newest commit of the remote adds or changes. */
function lastCommit(f: Fixture): { added: string[]; changed: string[] } {
  const lines = f.git(f.remote, "show", "--name-status", "--format=", "main").split("\n");
  const of = (status: string) =>
    lines.filter((l) => l.startsWith(`${status}\t`)).map((l) => l.slice(2)).sort();
  return { added: of("A"), changed: of("M") };
}

const commits = (f: Fixture) => Number(f.git(f.remote, "rev-list", "--count", "main"));

e2eTest(
  `add-image.feature: Insert an image of the project (${BROWSER})`,
  () =>
    withPictures(DOC, async ({ page, f, problems }) => {
      await choosePicture(page);
      const listed = await page.locator("#chooser-list button").evaluateAll((buttons) =>
        buttons.map((b) => (b as HTMLElement).dataset.path)
      );
      assertEquals(listed, ["docs/images/diagram.png", "docs/images/logo.png"]);
      // REQ-105: the search narrows the list; each entry has a preview.
      await page.fill("#chooser-search", "LOGO");
      assertEquals(await page.locator("#chooser-list button").count(), 1);
      await page.waitForFunction(() =>
        (document.querySelector("#chooser-list img") as HTMLImageElement)?.naturalWidth === 2
      );
      await page.click('#chooser-list button[data-path="docs/images/logo.png"]');
      await page.waitForSelector("#picture-dialog[open]");
      assert(await page.isHidden("#picture-file"));
      await confirmPicture(page, "Logo again");
      await save(page);
      assertEquals(
        saved(f),
        DOC.replace("Intro.\n", "Intro.\n\nimage::logo.png[Logo again]\n"),
      );
      assertEquals(problems, []);
    }, { "docs/images/logo.png": PNG, "docs/images/diagram.png": PNG }),
);

e2eTest(
  `add-image.feature: Upload a new image and save it with the document in one commit (${BROWSER})`,
  () =>
    withPictures(DOC, async ({ page, f, problems }) => {
      const before = commits(f);
      await upload(page, "Screen Shot 1.png", PNG);
      // The picture shows at once, from the bytes in the browser.
      await page.waitForFunction(() =>
        [...document.querySelectorAll("figure.picture img")].length === 2
      );
      await confirmPicture(page, "Settings page");
      await save(page);
      assertEquals(commits(f), before + 1);
      assertEquals(lastCommit(f), {
        added: ["docs/images/screen-shot-1.png"],
        changed: ["docs/index.adoc"],
      });
      assert(saved(f).includes("image::screen-shot-1.png[Settings page]"));
      const stored = new Deno.Command("git", {
        args: ["-C", f.remote, "cat-file", "blob", "main:docs/images/screen-shot-1.png"],
        stdout: "piped",
      }).outputSync().stdout;
      assertEquals(stored, PNG);
      assertEquals(problems, []);
    }),
);

e2eTest(
  `add-image.feature: An existing name gets a number, nothing is overwritten (${BROWSER})`,
  () =>
    withPictures(DOC, async ({ page, f }) => {
      const logo = f.git(f.remote, "rev-parse", "main:docs/images/logo.png");
      await upload(page, "Logo.PNG", PNG);
      assert((await page.textContent("#picture-file"))!.includes("logo-2.png"));
      await confirmPicture(page, "Second logo");
      await save(page);
      assertEquals(lastCommit(f).added, ["docs/images/logo-2.png"]);
      assertEquals(f.git(f.remote, "rev-parse", "main:docs/images/logo.png"), logo);
    }),
);

e2eTest(
  `add-image.feature: A new picture goes where the document's pictures are (${BROWSER})`,
  () =>
    withPictures("= Guide\n\nIntro.\n\nimage::shots/old.png[Old]\n", async ({ page }) => {
      await upload(page, "new.png", PNG);
      assert((await page.textContent("#picture-file"))!.includes("the folder docs/shots"));
    }, { "docs/shots/old.png": PNG, "images/top.png": PNG }),
);

e2eTest(
  `add-image.feature: The upload asks the backend whether the name is free (${BROWSER})`,
  () =>
    withPictures(DOC, async ({ page, f }) => {
      await Deno.writeFile(`${f.clone}/docs/images/new.png`, PNG);
      await upload(page, "new.png", PNG);
      const text = (await page.textContent("#picture-file"))!;
      assert(text.includes("new-2.png") && text.includes("taken"), text);
    }),
);

e2eTest(
  `add-image.feature: New file names are made safe (${BROWSER})`,
  () =>
    withPictures(DOC, async ({ page }) => {
      const names: [string, string][] = [
        ["Screen Shot 1.PNG", "screen-shot-1.png"],
        ["Übersicht.png", "ubersicht.png"],
        ["Straße.png", "strasse.png"],
        [".hidden.png", "hidden.png"],
        ["con.png", "image-con.png"],
        ["日本.png", "image.png"],
      ];
      for (const [picked, stored] of names) {
        await upload(page, picked, PNG);
        const text = (await page.textContent("#picture-file"))!;
        assert(text.includes(`stored as ${stored} `), `${picked}: ${text}`);
        await page.click("#picture-cancel");
      }
    }),
);

for (
  const [what, name, bytes] of [
    ["the PDF file manual.pdf", "manual.pdf", new TextEncoder().encode("%PDF-1.4\n")],
    ["an HTML file named trick.png", "trick.png", new TextEncoder().encode("<html></html>")],
    ["a PNG file named photo.jpg", "photo.jpg", PNG],
  ] as const
) {
  e2eTest(
    `add-image.feature: Files that are not pictures are refused (${what}, ${BROWSER})`,
    () =>
      withPictures(DOC, async ({ page }) => {
        await upload(page, name, bytes);
        assertEquals(await page.getAttribute("#chooser-message", "data-message"), "M-25");
        await page.click("#chooser-cancel");
        assertEquals(await page.textContent("#status"), "");
        assertEquals(await page.locator("figure.picture").count(), 1);
      }),
  );
}

e2eTest(
  `add-image.feature: Files over the limit are refused (${BROWSER})`,
  () =>
    withPictures(DOC, async ({ page }) => {
      const big = new Uint8Array(11 * 1024 * 1024);
      big.set(PNG);
      await upload(page, "big.png", big);
      assertEquals(await page.getAttribute("#chooser-message", "data-message"), "M-25");
      assert((await page.textContent("#chooser-message"))!.includes("10 MiB"));
    }),
);

e2eTest(
  `add-image.feature: A picture with too many pixels is refused (${BROWSER})`,
  () =>
    withPictures(DOC, async ({ page }) => {
      await upload(page, "huge.png", pngHeader(10_000, 5_000));
      assertEquals(await page.getAttribute("#chooser-message", "data-message"), "M-25");
    }),
);

e2eTest(
  `add-image.feature: A photo with a location gives a hint (${BROWSER})`,
  () =>
    withPictures(DOC, async ({ page }) => {
      await upload(page, "photo.jpg", jpegWithLocation());
      assertEquals(await page.getAttribute("#hint", "data-message"), "M-30");
      assertEquals(await page.locator("figure.picture").count(), 2);
    }),
);

e2eTest(
  `add-image.feature: Projects with Git LFS refuse uploads (${BROWSER})`,
  () =>
    withPictures(
      DOC,
      async ({ page }) => {
        await upload(page, "new.png", PNG);
        assertEquals(await page.getAttribute("#chooser-message", "data-message"), "M-28");
        // Inserting pictures of the project stays possible.
        await page.click('#chooser-list button[data-path="docs/images/logo.png"]');
        await page.waitForSelector("#picture-dialog[open]");
      },
      undefined,
      undefined,
      async (f) => {
        await Deno.writeTextFile(
          `${f.clone}/.gitattributes`,
          "*.png filter=lfs diff=lfs merge=lfs -text\n",
        );
      },
    ),
);

e2eTest(
  `add-image.feature: Git attributes that would change a picture refuse the upload (${BROWSER})`,
  () =>
    withPictures(
      DOC,
      async ({ page }) => {
        await upload(page, "anim.gif", GIF);
        assertEquals(await page.getAttribute("#chooser-message", "data-message"), "M-31");
      },
      undefined,
      undefined,
      async (f) => {
        await Deno.writeTextFile(`${f.clone}/.gitattributes`, "*.gif text eol=crlf\n");
      },
    ),
);

e2eTest(
  `add-image.feature: A name taken meanwhile is renamed by the editor, not the backend (${BROWSER})`,
  () =>
    withPictures(DOC, async ({ page, f }) => {
      await upload(page, "new.png", PNG);
      await confirmPicture(page, "New");
      // A developer pushes a file of the same name.
      const dev = `${f.dir}/developer`;
      f.git(f.dir, "clone", "-q", f.remote, dev);
      await Deno.writeFile(`${dev}/docs/images/new.png`, new Uint8Array([...PNG, 1]));
      f.git(dev, "add", ".");
      f.git(dev, "commit", "-q", "-m", "developer picture");
      f.git(dev, "push", "-q");
      const head = f.git(f.remote, "rev-parse", "main");
      await page.keyboard.press("ControlOrMeta+s");
      await page.waitForSelector("#message[data-message=M-27]");
      assert((await page.textContent("#message"))!.includes('"new-2.png"'));
      assertEquals(f.git(f.remote, "rev-parse", "main"), head);
      assertEquals(await page.textContent("#status"), "Unsaved changes");
      await save(page);
      assertEquals(lastCommit(f).added, ["docs/images/new-2.png"]);
      assert(saved(f).includes("image::new-2.png[New]"));
    }),
);

e2eTest(
  `add-image.feature: An image added and removed again is not saved (${BROWSER})`,
  () =>
    withPictures(DOC, async ({ page, f }) => {
      await upload(page, "new.png", PNG);
      await page.click("#picture-cancel");
      await page.click("figure.picture >> nth=0");
      await page.keyboard.press("Delete");
      assertEquals(await page.locator("figure.picture").count(), 1);
      await select(page, ["Intro.", 6]);
      await page.keyboard.type("x");
      await save(page);
      assertEquals(lastCommit(f), { added: [], changed: ["docs/index.adoc"] });
    }),
);

e2eTest(
  `add-image.feature: A failed save leaves no image behind (${BROWSER})`,
  () =>
    withPictures(
      DOC,
      async ({ page, f }) => {
        const head = f.git(f.clone, "rev-parse", "HEAD");
        // The remote refuses pushes from now on.
        const hook = `${f.remote}/hooks/pre-receive`;
        await Deno.writeTextFile(hook, "#!/bin/sh\nexit 1\n");
        await Deno.chmod(hook, 0o755);
        await upload(page, "new.png", PNG);
        await confirmPicture(page, "New");
        await page.keyboard.press("ControlOrMeta+s");
        await page.waitForSelector("#message[data-message=M-09]");
        await assertMissing(`${f.clone}/docs/images/new.png`);
        assertEquals(f.git(f.clone, "rev-parse", "HEAD"), head);
        assertEquals(f.git(f.clone, "status", "--porcelain"), "");
      },
    ),
);

e2eTest(
  `add-image.feature: A save whose working copy cannot take it over still counts as saved (${BROWSER})`,
  () =>
    withPictures(DOC, async ({ page, f }) => {
      // After the checks of the save, while the push runs, a local process creates the file.
      const hook = `${f.remote}/hooks/pre-receive`;
      await Deno.writeTextFile(
        hook,
        `#!/bin/sh\nprintf mine > '${f.clone}/docs/images/new.png'\nexit 0\n`,
      );
      await Deno.chmod(hook, 0o755);
      await upload(page, "new.png", PNG);
      await confirmPicture(page, "New");
      await save(page);
      assertEquals(lastCommit(f).added, ["docs/images/new.png"]);
      assertEquals(await Deno.readTextFile(`${f.clone}/docs/images/new.png`), "mine");
    }),
);

e2eTest(
  `add-image.feature: An uploaded image survives a closed tab (${BROWSER})`,
  () =>
    withPictures(DOC, async ({ page, f, b }) => {
      await upload(page, "new.png", PNG);
      await confirmPicture(page, "New");
      // The draft with the file is stored before the tab closes (REQ-021, REQ-112).
      await waitForUnsavedChanges(
        page,
        (drafts) => drafts.some((d) => d.content.includes("image::new.png[New]")),
        5_000,
      );
      const context = page.context();
      await page.close();
      const again = await context.newPage();
      await openPage(again, b.url);
      await again.waitForSelector("#message[data-message=M-13]");
      await again.click("[data-action=restore]");
      await again.waitForFunction(() =>
        [...document.querySelectorAll("figure.picture img")].length === 2
      );
      await save(again);
      assertEquals(lastCommit(f).added, ["docs/images/new.png"]);
    }),
);

e2eTest(
  `fixes-r3.feature: Unsaved changes keep their new pictures (${BROWSER})`,
  () =>
    withPictures(DOC, async ({ page, f, b }) => {
      await upload(page, "new.png", PNG);
      await confirmPicture(page, "New");
      await waitForUnsavedChanges(
        page,
        (drafts) => drafts.some((d) => d.content.includes("image::new.png[New]")),
        5_000,
      );
      const context = page.context();
      await page.close();
      // Meanwhile a developer adds a paragraph away from the new picture (BR-53, BR-79).
      const file = `${f.clone}/docs/index.adoc`;
      await Deno.writeTextFile(file, DOC + "\nAdded by a developer.\n");
      f.git(f.clone, "commit", "-q", "-am", "developer");
      f.git(f.clone, "push", "-q");
      const again = await context.newPage();
      await openPage(again, b.url);
      await again.waitForSelector("#message[data-message=M-13]");
      await again.click("[data-action=restore]");
      await again.waitForSelector("#message[data-message=M-14]");
      await again.waitForFunction(() =>
        [...document.querySelectorAll("figure.picture img")].length === 2
      );
      assertEquals(await again.textContent("p.editable >> nth=-1"), "Added by a developer.");
      await save(again);
      assertEquals(lastCommit(f).added, ["docs/images/new.png"]);
    }),
);

async function assertMissing(path: string) {
  const exists = await Deno.lstat(path).then(() => true, () => false);
  assertEquals(exists, false, path);
}
