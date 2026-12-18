// Pictures in a real browser against a real backend and Git remote: the page, its requests and the
// steps the picture tests share (add-image.feature).
import type { Page, Request, Response } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import type { Backend } from "./backend-process.ts";
import { openPage, withEditorPage } from "./editor-page.ts";

/** A 2 by 1 pixel PNG. */
export const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

/** An SVG that would change the page title if any of its scripts ran (T-020). */
export const EVIL_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" ' +
  "onload=\"top.document.title='pwned'\">" +
  "<script>top.document.title='pwned';</script>" +
  '<rect width="20" height="20" fill="red"/></svg>';

/** Records the `blob:` addresses the page creates and revokes (REQ-103). */
export const RECORD_BLOBS = () => {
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

export interface Opened {
  page: Page;
  f: Fixture;
  b: Backend;
  requests: Request[];
  responses: Response[];
  problems: string[];
}

export function withPictures(
  doc: string,
  fn: (o: Opened) => Promise<void>,
  images: Record<string, Uint8Array | string> = { "docs/images/logo.png": PNG },
  prepare: (page: Page) => Promise<unknown> = () => Promise.resolve(),
  /** More files of the project, committed with the document. */
  project: (f: Fixture) => Promise<void> = () => Promise.resolve(),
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
      await openPage(page, b.url);
      await page.waitForSelector("body[data-state=document]");
      await fn({ page, f, b, requests, responses, problems });
    },
    async (f) => {
      await Deno.mkdir(`${f.clone}/docs/images`, { recursive: true });
      await Deno.writeTextFile(`${f.clone}/docs/index.adoc`, doc);
      for (const [path, bytes] of Object.entries(images)) {
        await Deno.mkdir(`${f.clone}/${path.slice(0, path.lastIndexOf("/"))}`, { recursive: true });
        if (typeof bytes === "string") await Deno.writeTextFile(`${f.clone}/${path}`, bytes);
        else await Deno.writeFile(`${f.clone}/${path}`, bytes);
      }
      await project(f);
      f.git(f.clone, "add", ".");
      f.git(f.clone, "commit", "-q", "-m", "docs");
      f.git(f.clone, "push", "-q");
    },
  );
}

export const saved = (f: Fixture) => f.git(f.remote, "show", "main:docs/index.adoc") + "\n";

export async function save(page: Page) {
  await page.keyboard.press("ControlOrMeta+s");
  await page.waitForFunction(() => document.getElementById("status")!.textContent === "Saved");
}

/** Waits until every picture on the page is drawn or a placeholder with a reason. */
export async function pictures(page: Page) {
  await page.waitForFunction(() =>
    [...document.querySelectorAll(".picture-frame, .inline-picture")].every((e) =>
      e.querySelector("img") !== null || e.querySelector(".picture-reason")?.textContent !== ""
    )
  );
}

/** Double-clicks the block picture, sets the dialog's fields and confirms it. */
export async function describe(page: Page, fields: { description?: string; title?: string }) {
  await page.dblclick("figure.picture");
  await page.waitForSelector("#picture-dialog[open]");
  if (fields.description !== undefined) await page.fill("#picture-description", fields.description);
  if (fields.title !== undefined) await page.fill("#picture-title", fields.title);
  await page.click('#picture-form button[type="submit"]');
}
