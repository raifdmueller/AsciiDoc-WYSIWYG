// UC-01 steps 1-3, SUC-01 to SUC-03, SEC-06, REQ-001 to REQ-003, REQ-025, REQ-040: the editor in Chromium.
import { assert, assertEquals } from "@std/assert";
import { type Browser, chromium, type Page } from "playwright-core";
import { createFixture, type Fixture } from "../backend/test/git-fixture.ts";
import { type Backend, startBackend } from "./backend-process.ts";

const DOC = [
  "= User Guide",
  "",
  "== Getting started",
  "",
  "Install the tool first.",
  "Then start it.",
  "",
  "* first item",
  "* second item",
  "",
  "[source,java]",
  "----",
  "class A {}",
  "----",
  "",
].join("\n");

interface Ctx {
  f: Fixture;
  b: Backend;
  page: Page;
  problems: string[];
}

async function withEditor(args: string[], fn: (c: Ctx) => Promise<void>) {
  const f = await createFixture();
  await Deno.writeTextFile(`${f.clone}/index.adoc`, DOC);
  const b = await startBackend(["serve", "--project", f.clone, "--port", "0", ...args]);
  let browser: Browser | null = null;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage();
    const problems: string[] = [];
    page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await fn({ f, b, page, problems });
  } finally {
    await browser?.close();
    await b.stop();
    await f.cleanup();
  }
}

const test = (name: string, fn: () => Promise<void>) =>
  Deno.test({ name, sanitizeResources: false, sanitizeOps: false, fn });

test("open-document.feature: Title, headings and plain paragraphs are shown formatted (browser)", () =>
  withEditor(["--doc", "index.adoc"], async ({ b, page, problems }) => {
    await page.goto(b.url);
    await page.waitForSelector("body[data-state=document]");
    assertEquals(await page.textContent("#project"), "docs");
    assertEquals(await page.textContent("h1.doc-title"), "User Guide");
    assertEquals(await page.textContent(".editor h2"), "Getting started");
    assertEquals(await page.textContent("p.editable"), "Install the tool first. Then start it.");
    // SEC-06: the token left the address bar; the document stays in it for a reload.
    assert(!page.url().includes("token"), page.url());
    assertEquals(new URL(page.url()).hash, "#doc=index.adoc");
    await page.reload();
    await page.waitForSelector("body[data-state=document]");
    // ARCH-18: ProseMirror works under the CSP without violations.
    assertEquals(problems, []);
  }));

test("open-document.feature: Unsupported blocks are shown read-only (browser)", () =>
  withEditor(["--doc", "index.adoc"], async ({ b, page }) => {
    await page.goto(b.url);
    await page.waitForSelector("body[data-state=document]");
    const boxes = await page.$$eval(".readonly", (els) =>
      els.map((e) => ({
        label: e.querySelector(".readonly-label")?.textContent,
        source: e.querySelector("pre")?.textContent,
        font: getComputedStyle(e.querySelector("pre")!).fontFamily,
      })));
    assertEquals(boxes.map((x) => x.label), ["not editable yet", "not editable yet"]);
    assertEquals(boxes.map((x) => x.source), [
      "* first item\n* second item",
      "[source,java]\n----\nclass A {}\n----",
    ]);
    assert(boxes.every((x) => /mono|Menlo|Consolas/i.test(x.font ?? "")), boxes[0].font);
  }));

test("open-document.feature: Without a document in the URL the editor asks for a path (browser)", () =>
  withEditor([], async ({ b, page }) => {
    await page.goto(b.url);
    await page.waitForSelector("body[data-state=ask-path]");
    assertEquals(
      await page.textContent("label[for=open-path]"),
      "Which document do you want to open?",
    );
    await page.fill("#open-path", "index.adoc");
    await page.click("button[type=submit]");
    await page.waitForSelector("body[data-state=document]");
    assertEquals(await page.textContent("#path"), "index.adoc");
  }));

test("open-document.feature: An unknown path in the path field is reported (browser)", () =>
  withEditor([], async ({ b, page }) => {
    await page.goto(b.url);
    await page.waitForSelector("body[data-state=ask-path]");
    await page.fill("#open-path", "missing.adoc");
    await page.click("button[type=submit]");
    await page.waitForSelector("#message[data-message=M-02]");
    assertEquals(await page.textContent("#message"), "This document cannot be found.");
    assert(await page.isVisible("#open-form"));
  }));

test("open-document.feature: The backend stops while the editor is open (browser)", () =>
  withEditor([], async ({ b, page }) => {
    await page.goto(b.url);
    await page.waitForSelector("body[data-state=ask-path]");
    await b.stop();
    await page.fill("#open-path", "index.adoc");
    await page.click("button[type=submit]");
    await page.waitForSelector("#message[data-message=M-01]");
  }));

test("open-document.feature: The access token is wrong (browser)", () =>
  withEditor([], async ({ b, page }) => {
    await page.goto(`http://127.0.0.1:${b.port}/#token=wrong&doc=index.adoc`);
    await page.waitForSelector("#message[data-message=M-03]");
    assertEquals(
      await page.textContent("#message"),
      "This link is no longer valid. Please ask your administrator for a new link.",
    );
  }));
