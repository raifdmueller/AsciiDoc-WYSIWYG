// UC-01 steps 1-2, SUC-01, SUC-02, SEC-06, REQ-040: the editor shell in a real browser.
import { assert, assertEquals } from "@std/assert";
import { chromium } from "playwright-core";
import { createFixture } from "../backend/test/git-fixture.ts";
import { startBackend } from "./backend-process.ts";

Deno.test({
  name: "UC-01: the shell shows the project, removes the token and obeys the CSP",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const f = await createFixture();
    const b = await startBackend([
      "serve",
      "--project",
      f.clone,
      "--port",
      "0",
      "--doc",
      "index.adoc",
    ]);
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const problems: string[] = [];
      page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
      page.on("pageerror", (e) => problems.push(e.message));

      await page.goto(b.url);
      await page.waitForSelector("body[data-state=ready]");
      assertEquals(await page.textContent("#project"), "docs");
      assert(!page.url().includes("token"), page.url());
      assertEquals(new URL(page.url()).hash, "#doc=index.adoc");

      await page.reload();
      await page.waitForSelector("body[data-state=ready]");
      assertEquals(await page.textContent("#project"), "docs");

      assertEquals(problems, []);
    } finally {
      await browser.close();
      await b.stop();
      await f.cleanup();
    }
  },
});

Deno.test({
  name: "M-03: an invalid link shows M-03",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const f = await createFixture();
    const b = await startBackend(["serve", "--project", f.clone, "--port", "0"]);
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(`http://127.0.0.1:${b.port}/#token=wrong`);
      await page.waitForSelector("body[data-state=message]");
      assertEquals(
        await page.textContent("[role=alert]"),
        "This link is no longer valid. Please ask your administrator for a new link.",
      );
    } finally {
      await browser.close();
      await b.stop();
      await f.cleanup();
    }
  },
});
