// UC-09, add-image.feature (#76: C-13, REQ-103, REQ-104, REQ-108, REQ-127, T-020): pictures in a
// real browser, loaded through the image request of a real backend and a real Git remote.
import { assert, assertEquals } from "@std/assert";
import type { Page, Request, Response } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import type { Backend } from "./backend-process.ts";
import { BROWSER, e2eTest, withEditorPage } from "./editor-page.ts";

const DOC = "= Guide\n:imagesdir: images\n\nIntro.\n\n.Our logo\nimage::logo.png[Logo,200]\n\n" +
  "Text with image:logo.png[small logo] inside.\n";

/** A 2 by 1 pixel PNG. */
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

/** An SVG that would change the page title if any of its scripts ran (T-020). */
const EVIL_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" ' +
  "onload=\"top.document.title='pwned'\">" +
  "<script>top.document.title='pwned';</script>" +
  '<rect width="20" height="20" fill="red"/></svg>';

/** Records the `blob:` addresses the page creates and revokes (REQ-103). */
const RECORD_BLOBS = () => {
  const w = globalThis as unknown as { created: string[]; revoked: string[] };
  w.created = [];
  w.revoked = [];
  const create = URL.createObjectURL.bind(URL);
  const revoke = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = (o: Blob | MediaSource) => {
    const url = create(o);
    w.created.push(url);
    return url;
  };
  URL.revokeObjectURL = (url: string) => {
    w.revoked.push(url);
    revoke(url);
  };
};

interface Opened {
  page: Page;
  f: Fixture;
  b: Backend;
  requests: Request[];
  responses: Response[];
  problems: string[];
}

function withPictures(
  doc: string,
  fn: (o: Opened) => Promise<void>,
  images: Record<string, Uint8Array | string> = { "docs/images/logo.png": PNG },
  prepare: (page: Page) => Promise<unknown> = () => Promise.resolve(),
) {
  return withEditorPage(
    {},
    ["--doc", "docs/index.adoc"],
    async ({ f, b, page, problems }) => {
      const requests: Request[] = [];
      const responses: Response[] = [];
      page.on("request", (r) => requests.push(r));
      page.on("response", (r) => responses.push(r));
      await page.addInitScript(RECORD_BLOBS);
      await prepare(page);
      await page.goto(b.url);
      await page.waitForSelector("body[data-state=document]");
      await fn({ page, f, b, requests, responses, problems });
    },
    async (f) => {
      await Deno.mkdir(`${f.clone}/docs/images`, { recursive: true });
      await Deno.writeTextFile(`${f.clone}/docs/index.adoc`, doc);
      for (const [path, bytes] of Object.entries(images)) {
        if (typeof bytes === "string") await Deno.writeTextFile(`${f.clone}/${path}`, bytes);
        else await Deno.writeFile(`${f.clone}/${path}`, bytes);
      }
      f.git(f.clone, "add", ".");
      f.git(f.clone, "commit", "-q", "-m", "docs");
      f.git(f.clone, "push", "-q");
    },
  );
}

const saved = (f: Fixture) => f.git(f.remote, "show", "main:docs/index.adoc") + "\n";

async function save(page: Page) {
  await page.keyboard.press("ControlOrMeta+s");
  await page.waitForFunction(() => document.getElementById("status")!.textContent === "Saved");
}

/** Waits until every picture on the page is drawn or a placeholder with a reason. */
async function pictures(page: Page) {
  await page.waitForFunction(() =>
    [...document.querySelectorAll(".picture-frame, .inline-picture")].every((e) =>
      e.querySelector("img") !== null || e.querySelector(".picture-reason")?.textContent !== ""
    )
  );
}

/** Double-clicks the block picture, sets the dialog's fields and confirms it. */
async function describe(page: Page, fields: { description?: string; title?: string }) {
  await page.dblclick("figure.picture");
  await page.waitForSelector("#picture-dialog[open]");
  if (fields.description !== undefined) await page.fill("#picture-description", fields.description);
  if (fields.title !== undefined) await page.fill("#picture-title", fields.title);
  await page.click('#picture-form button[type="submit"]');
}

e2eTest(
  `add-image.feature: Images show as pictures (${BROWSER})`,
  () =>
    withPictures(DOC, async ({ page, requests, problems }) => {
      await pictures(page);
      const block = page.locator("figure.picture");
      assertEquals(await block.locator("img").getAttribute("alt"), "Logo");
      assertEquals(await block.locator("figcaption").textContent(), "Our logo");
      assertEquals(await block.locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth), 2);
      const inline = page.locator(".editable .inline-picture img");
      assertEquals(await inline.getAttribute("alt"), "small logo");
      // The picture is fetched once, through the image request.
      const fetched = requests.filter((r) => r.url().includes("/api/v1/image?"));
      assertEquals(fetched.map((r) => new URL(r.url()).searchParams.get("path")), [
        "docs/images/logo.png",
      ]);
      assertEquals(requests.filter((r) => /logo\.png/.test(r.url())).length, 1);
      assertEquals(problems, []);
    }),
);

e2eTest(
  `add-image.feature: Changing the description keeps the other attributes (${BROWSER})`,
  () =>
    withPictures(DOC, async ({ page, f }) => {
      await describe(page, { description: "Company logo, blue" });
      await save(page);
      assertEquals(
        saved(f),
        DOC.replace("image::logo.png[Logo,200]", 'image::logo.png["Company logo, blue",200]'),
      );
    }),
);

e2eTest(
  `add-image.feature: Changing the title rewrites only the title line (${BROWSER})`,
  () =>
    withPictures(DOC, async ({ page, f }) => {
      await describe(page, { title: "The logo" });
      await pictures(page);
      assertEquals(await page.locator("figure.picture figcaption").textContent(), "The logo");
      await save(page);
      assertEquals(saved(f), DOC.replace(".Our logo\n", ".The logo\n"));
    }),
);

e2eTest(
  `add-image.feature: An empty description gives a hint but is accepted (${BROWSER})`,
  () =>
    withPictures(DOC, async ({ page }) => {
      await describe(page, { description: "" });
      assertEquals(await page.getAttribute("#hint", "data-message"), "M-26");
      assertEquals(await page.textContent("#status"), "Unsaved changes");
      assertEquals(await page.locator("#picture-dialog[open]").count(), 0);
    }),
);

e2eTest(
  `REQ-104: Enter on a selected picture opens the dialog; M-33 keeps it open (${BROWSER})`,
  () =>
    withPictures(DOC, async ({ page }) => {
      await page.click("figure.picture");
      await page.keyboard.press("Enter");
      await page.waitForSelector("#picture-dialog[open]");
      assertEquals(await page.inputValue("#picture-description"), "Logo");
      assertEquals(await page.inputValue("#picture-title"), "Our logo");
      await page.fill("#picture-description", "a {b}");
      await page.click('#picture-form button[type="submit"]');
      assertEquals(await page.getAttribute("#picture-error", "data-message"), "M-33");
      await page.click("#picture-cancel");
      assert(await page.textContent("#status") !== "Unsaved changes");
    }),
);

e2eTest(
  `REQ-107: a selected picture is deleted as a whole (${BROWSER})`,
  () =>
    withPictures(DOC, async ({ page, f }) => {
      await page.click("figure.picture");
      await page.keyboard.press("Delete");
      assertEquals(await page.locator("figure.picture").count(), 0);
      await save(page);
      assertEquals(saved(f), DOC.replace(".Our logo\nimage::logo.png[Logo,200]\n\n", ""));
    }),
);

for (
  const [macro, text] of [
    ["image::missing.png[x]", "Picture not found"],
    ["image::https://example.com/a.png[x]", "Picture from the web"],
    ["image::{diagrams}/a.png[x]", "Picture not found"],
  ]
) {
  e2eTest(
    `add-image.feature: Images that cannot be shown get a placeholder (${macro}, ${BROWSER})`,
    () =>
      withPictures(`= Guide\n\n${macro}\n`, async ({ page, requests }) => {
        await pictures(page);
        assertEquals(await page.textContent("figure.picture .picture-reason"), text);
        // Only a file reference is requested, and only through the image request.
        const pictureRequests = requests.filter((r) => /a\.png|missing/.test(r.url()));
        assertEquals(
          pictureRequests.map((r) => new URL(r.url()).searchParams.get("path")),
          macro.includes("missing") ? ["docs/missing.png"] : [],
        );
      }),
  );
}

e2eTest(
  `add-image.feature: No request carries the token in its address (${BROWSER})`,
  () =>
    withPictures(DOC, async ({ page, b, requests }) => {
      await pictures(page);
      for (const r of requests) assert(!r.url().includes(b.token), r.url());
      const blobs = await page.evaluate(() => {
        const w = globalThis as unknown as { created: string[]; revoked: string[] };
        return { created: w.created, revoked: w.revoked };
      });
      assert(blobs.created.length > 0);
      assertEquals(blobs.created.filter((u) => !blobs.revoked.includes(u)), []);
      for (
        const src of await page.locator(".editor img").evaluateAll((l) =>
          l.map((i) => i.getAttribute("src"))
        )
      ) {
        assert(src !== null && src.startsWith("blob:"), String(src));
      }
    }),
);

/**
 * T-020, REQ-127: no script of the SVG ran, also when its address is framed, embedded or opened.
 * The picture's own address is revoked by then; a fresh `blob:` address of the same SVG checks
 * that the page policy alone keeps it from running in the page's origin.
 */
async function noScriptRan(page: Page) {
  await page.evaluate(async (svg) => {
    const w = globalThis as unknown as { created: string[] };
    const fresh = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    for (const url of [...w.created, fresh]) {
      const frame = document.createElement("iframe");
      frame.src = url;
      document.body.append(frame);
      const embed = document.createElement("object");
      embed.data = url;
      document.body.append(embed);
      open(url)?.close();
    }
    await new Promise((r) => setTimeout(r, 500));
  }, EVIL_SVG);
  assertEquals(await page.title(), "AsciiDoc Editor");
}

e2eTest(
  `add-image.feature: Scripts in an SVG file never run (${BROWSER})`,
  () =>
    withPictures(
      "= Guide\n\nimage::evil.svg[x]\n",
      async ({ page, responses }) => {
        await pictures(page);
        const response = responses.find((r) => r.url().includes("evil.svg"))!;
        assertEquals(await page.locator("figure.picture img").getAttribute("alt"), "x");
        assertEquals(await page.title(), "AsciiDoc Editor");
        const policy = response.headers()["content-security-policy"];
        assert(policy?.includes("default-src 'none'"), policy);
        await noScriptRan(page);
      },
      { "docs/images/evil.svg": EVIL_SVG },
    ),
);

e2eTest(
  `REQ-127: an SVG without its own policy runs no script either (${BROWSER})`,
  () =>
    withPictures(
      "= Guide\n\nimage::evil.svg[x]\n",
      async ({ page }) => {
        await pictures(page);
        assertEquals(await page.locator("figure.picture img").count(), 1);
        await noScriptRan(page);
      },
      { "docs/images/evil.svg": EVIL_SVG },
      (page) =>
        page.route("**/api/v1/image?*", async (route) => {
          const response = await route.fetch();
          const headers = { ...response.headers() };
          delete headers["content-security-policy"];
          await route.fulfill({ response, headers });
        }),
    ),
);
