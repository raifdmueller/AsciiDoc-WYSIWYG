// UC-12, SUC-02-R3: git-mode.feature in a real browser; the editor per mode (BR-56, BR-74, BR-92).
import { assertEquals, assertStringIncludes } from "@std/assert";
import type { Page } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import type { Backend } from "./backend-process.ts";
import { e2eTest, openPage, withEditorPage } from "./editor-page.ts";
import { gitText } from "../web/src/git-messages.ts";
import { MESSAGES } from "../web/src/messages.ts";
import { fixedLabels, GIT_WORDS } from "../web/test/wiki-texts.ts";

const GUIDE = "= Guide\n\nFirst paragraph.\n";

/** Opens guide.adoc, committed and pushed; `prepare` changes the clone before the backend starts. */
function withGuide(
  args: string[],
  fn: (page: Page, b: Backend) => Promise<void>,
  prepare: (f: Fixture) => void = () => {},
) {
  return withEditorPage(
    { "guide.adoc": GUIDE },
    ["--doc", "guide.adoc", ...args],
    async ({ b, page, problems }) => {
      await openPage(page, b.url);
      await page.waitForSelector("body[data-state=document]");
      await fn(page, b);
      assertEquals(problems, []);
    },
    (f) => {
      f.git(f.clone, "add", "guide.adoc");
      f.git(f.clone, "commit", "-q", "-m", "guide");
      f.git(f.clone, "push", "-q");
      prepare(f);
      return Promise.resolve();
    },
  );
}

/** GET /api/v1/status of a running backend. */
async function status(b: Backend) {
  const res = await fetch(`http://127.0.0.1:${b.port}/api/v1/status`, {
    headers: { authorization: `Bearer ${b.token}` },
  });
  return await res.json();
}

e2eTest(
  "git-mode.feature: Git mode shows Save and Publish",
  () =>
    withGuide(["--mode", "git"], async (page, b) => {
      const s = await status(b);
      assertEquals([s.mode, s.git.publish], ["git", "possible"]);
      assertEquals(await page.isVisible("#save"), true);
      assertEquals(await page.isVisible("#publish"), true);
      assertEquals(await page.textContent("#publish"), "Publish (0)");
      assertEquals(await page.locator("[data-message=M-44]").count(), 0);
    }),
);

e2eTest("git-mode.feature: Wiki mode stays as it was", () =>
  withGuide([], async (page, b) => {
    assertEquals((await status(b)).mode, "wiki");
    assertEquals(await page.isVisible("#save"), true);
    assertEquals(await page.locator("#publish").count(), 0);
    assertEquals(await page.locator("[data-message=M-43], [data-message=M-44]").count(), 0);
  }));

Deno.test({
  name: "git-mode.feature: Without a branch to publish to, drafts save but Publish explains why",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async (t) => {
    const checkouts: [string, string, (f: Fixture) => void][] = [
      ["a branch without upstream", "no-upstream", (f) => {
        f.git(f.clone, "switch", "-q", "-c", "local-only");
      }],
      ["a detached HEAD", "no-branch", (f) => {
        f.git(f.clone, "switch", "-q", "--detach");
      }],
    ];
    for (const [checkout, publish, prepare] of checkouts) {
      await t.step(checkout, () =>
        withGuide(["--mode", "git"], async (page, b) => {
          assertEquals((await status(b)).git.publish, publish);
          assertEquals(await page.isDisabled("#publish"), true);
          assertEquals(await page.textContent("#git-M-44"), gitText("M-44"));
          assertEquals(await page.getAttribute("#publish", "aria-describedby"), "git-M-44");
          // BR-93: Save stays available; it becomes enabled with the first change, as in R2.
          await page.click("p.editable");
          await page.keyboard.press("ControlOrMeta+End");
          await page.keyboard.type(" More.");
          await page.waitForSelector("#save:not([disabled])");
        }, prepare));
    }
  },
});

e2eTest(
  "git-mode.feature: Local commits do not stop Git mode",
  () =>
    withGuide(["--mode", "git"], async (page, b) => {
      assertEquals((await status(b)).git.workingCopy, "diverged");
      assertEquals(
        await page.textContent("#git-M-43"),
        gitText("M-43-diverged", { upstream: "origin/main" }),
      );
      assertEquals(await page.locator("[data-message=M-44]").count(), 0);
    }, (f) => {
      f.git(f.clone, "commit", "-q", "--allow-empty", "-m", "local");
    }),
);

e2eTest(
  "git-mode.feature: Wiki-mode texts contain no Git words",
  () =>
    withGuide([], async (page) => {
      // Every text the page shows outside the document, its project name and its path.
      const shown: string[] = await page.evaluate(() => {
        const data = ["#editor", "#project", "#path"].map((s) => document.querySelector(s));
        const texts: string[] = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const element = n as HTMLElement;
          if (data.some((d) => d !== null && d.contains(element))) continue;
          if (element.checkVisibility && !element.checkVisibility()) continue;
          for (const name of ["title", "aria-label", "placeholder"]) {
            const value = element.getAttribute(name);
            if (value) texts.push(value);
          }
          for (const child of element.childNodes) {
            if (child.nodeType === Node.TEXT_NODE) texts.push(child.textContent ?? "");
          }
        }
        return texts.map((t) => t.trim()).filter(Boolean);
      });
      assertEquals(shown.length > 10, true, `too few texts found: ${shown}`);
      const catalogue = new Set([...Object.values(MESSAGES), ...await fixedLabels()]);
      assertEquals(shown.filter((t) => !catalogue.has(t)), []);
      assertEquals(shown.filter((t) => GIT_WORDS.test(t)), []);
      assertStringIncludes(shown.join("\n"), "Save");
    }),
);
