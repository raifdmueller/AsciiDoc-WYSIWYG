// UC-15, SUC-17: hand-over.feature in a real browser against a real Git remote, where a developer
// pushes while the writer edits (#135).
import { assert, assertEquals } from "@std/assert";
import type { Page } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import { handoverBranchName } from "../shared/branch-name.ts";
import { M46 } from "../web/src/developer-note.ts";
import { gitText } from "../web/src/git-messages.ts";
import { MESSAGES } from "../web/src/messages.ts";
import { GIT_WORDS } from "../web/test/wiki-texts.ts";
import { BROWSER, e2eTest, openPage, withEditorPage } from "./editor-page.ts";

const BRANCH = () => handoverBranchName("index.adoc", new Date());
/** The answers the browser reports on its console: a save conflict, a failed hand-over. */
const EXPECTED = /status of (409|503)/;

interface Run {
  page: Page;
  f: Fixture;
  /** The commit the writer started from. */
  start: string;
}

/**
 * The background of hand-over.feature: index.adoc holds "Alpha.", the writer opened it, a
 * developer pushed "Alpha dev." (in Git mode: after the writer's draft), the writer wrote
 * "Alpha mine.". `prepare` runs before the backend starts.
 */
function withHandover(
  fn: (r: Run) => Promise<void>,
  options: { mode?: "wiki" | "git"; prepare?: (f: Fixture) => Promise<void> } = {},
) {
  let start = "";
  return withEditorPage(
    { "index.adoc": "Alpha.\n" },
    ["--doc", "index.adoc", ...(options.mode === "git" ? ["--mode", "git"] : [])],
    async ({ f, b, page, problems }) => {
      await openPage(page, b.url);
      await page.waitForSelector("body[data-state=document]");
      await fn({ page, f, start });
      assertEquals(problems.filter((p) => !EXPECTED.test(p)), []);
    },
    async (f) => {
      f.git(f.clone, "add", "index.adoc");
      f.git(f.clone, "commit", "-q", "-m", "index");
      f.git(f.clone, "push", "-q");
      start = f.git(f.clone, "rev-parse", "HEAD");
      await options.prepare?.(f);
    },
  );
}

/** A developer pushes `content` as index.adoc, `times` commits in a row. */
async function developerPushes(f: Fixture, content: string, times = 1) {
  const dev = `${f.dir}/developer`;
  try {
    await Deno.stat(dev);
    f.git(dev, "pull", "-q");
  } catch {
    f.git(f.dir, "clone", "-q", f.remote, dev);
  }
  for (let i = times; i > 0; i--) {
    await Deno.writeTextFile(`${dev}/index.adoc`, i === 1 ? content : `${content}${i}\n`);
    f.git(dev, "-c", "user.name=Dev", "-c", "user.email=d@x", "commit", "-q", "-am", "dev");
  }
  f.git(dev, "push", "-q");
}

/** The writer changes "Alpha." to "Alpha mine.". */
async function writeMine(page: Page) {
  await page.locator("p.editable").first().click();
  await page.keyboard.press("End");
  await page.keyboard.press("Backspace");
  await page.keyboard.type(" mine.");
}

/** Wiki mode: the writer saves into the developer's change and reaches M-24. */
async function saveIntoConflict(page: Page) {
  await writeMine(page);
  await page.click("#save");
  await page.waitForSelector("#choose-dialog[open]");
}

/** The writer chooses *Hand over to a developer* in M-24 and waits for the note. */
async function handOver(page: Page) {
  assertEquals(await page.textContent("#choose-handover"), MESSAGES["hand-over"]);
  await page.click("#choose-handover");
  await page.waitForSelector("#note-dialog[open]");
}

const note = (page: Page) => page.inputValue("#developer-note");
const paragraphs = (page: Page) => page.locator("#editor p.editable").allTextContents();

async function closeNote(page: Page) {
  await page.click("#note-close");
  await page.waitForSelector("#note-dialog:not([open])", { state: "attached" });
}

e2eTest(
  `hand-over.feature: In Wiki mode the writer hands the version over (${BROWSER})`,
  () =>
    withHandover(async ({ page, f, start }) => {
      await developerPushes(f, "Alpha dev.\n");
      await saveIntoConflict(page);
      await handOver(page);
      const branch = BRANCH();
      assertEquals(f.git(f.remote, "show", `${branch}:index.adoc`), "Alpha mine.");
      // BR-51: the commit's parent is the commit the writer started from.
      assertEquals(f.git(f.remote, "rev-parse", `${branch}~1`), start);
      const commit = f.git(f.remote, "rev-parse", branch);
      // BR-77: M-45 and the note in its hand-over variant, in a read-only box with Copy.
      assertEquals(await page.textContent("#note-message"), MESSAGES["M-45"]);
      assertEquals(
        await note(page),
        "Hello, I could not decide between my version and a newer one of index.adoc.\n" +
          `My version is on branch ${branch} of a local folder, commit ${commit.slice(0, 7)}.\n` +
          "Please merge this branch or tell me which version to keep.\n",
      );
      assert(
        await page.locator("#developer-note").evaluate((t) => (t as HTMLTextAreaElement).readOnly),
      );
      assertEquals(await page.textContent("#note-copy"), MESSAGES.copy);
      // BR-44: no text outside the note carries a word of BR-06 (a textarea's value is no text).
      const visible = await page.evaluate(() => document.body.innerText);
      assertEquals(visible.match(GIT_WORDS), null, visible);
    }),
);

e2eTest(
  `hand-over.feature: After the hand-over the editor shows the latest version (${BROWSER})`,
  () =>
    withHandover(async ({ page, f }) => {
      await developerPushes(f, "Alpha dev.\n");
      await saveIntoConflict(page);
      await handOver(page);
      await closeNote(page);
      await page.waitForFunction(() =>
        document.querySelector("#editor p.editable")?.textContent === "Alpha dev."
      );
      // BR-125: no unsaved changes, the text editable again, no draft offered on reload.
      assertEquals(await page.textContent("#status"), "");
      assertEquals(await page.getAttribute("#editor .ProseMirror", "contenteditable"), "true");
      await page.reload();
      await page.waitForSelector("body[data-state=document]");
      assertEquals(await paragraphs(page), ["Alpha dev."]);
      assert(await page.isHidden("#actions"));
    }),
);

e2eTest(
  `hand-over.feature: The current branch and the working copy stay unchanged (${BROWSER})`,
  () =>
    withHandover(async ({ page, f }) => {
      await developerPushes(f, "Alpha dev.\n");
      const main = f.git(f.remote, "rev-parse", "main");
      await saveIntoConflict(page);
      const before = [f.git(f.clone, "rev-parse", "HEAD"), f.git(f.clone, "write-tree")];
      await handOver(page);
      assertEquals(f.git(f.remote, "rev-parse", "main"), main);
      assertEquals([f.git(f.clone, "rev-parse", "HEAD"), f.git(f.clone, "write-tree")], before);
      assertEquals(f.git(f.clone, "status", "--porcelain"), "");
      assertEquals(
        f.git(f.clone, "for-each-ref", "--format=%(refname)", "refs/heads"),
        "refs/heads/main",
      );
    }),
);

e2eTest(
  `hand-over.feature: In Git mode the hand-over starts from the draft's base and discards the draft (${BROWSER})`,
  () =>
    withHandover(async ({ page, f, start }) => {
      await writeMine(page);
      await page.keyboard.press("ControlOrMeta+s");
      await page.waitForSelector("#message[data-message=M-36]");
      await developerPushes(f, "Alpha dev.\n");
      await page.click("#publish");
      await page.waitForSelector("#publish-dialog[open]");
      await page.fill("#publish-message", "Explain");
      await page.click("#publish-ok");
      await page.waitForSelector("#choose-dialog[open]");
      await handOver(page);
      const branch = BRANCH();
      assertEquals(f.git(f.remote, "rev-parse", `${branch}~1`), start);
      assertEquals(f.git(f.remote, "show", `${branch}:index.adoc`), "Alpha mine.");
      assertEquals(
        await page.textContent("#note-message"),
        gitText("M-45-git", { branch }),
      );
      // BR-123: the draft is gone; index.adoc has the bytes of the clone's branch again.
      assertEquals(await Deno.readTextFile(`${f.clone}/index.adoc`), "Alpha.\n");
      await closeNote(page);
      await page.waitForFunction(() =>
        document.querySelector("#editor p.editable")?.textContent === "Alpha."
      );
      await page.waitForFunction(
        (text) => document.getElementById("publish")!.textContent === text,
        gitText("publish", { count: "0" }),
      );
    }, { mode: "git" }),
);

e2eTest(
  `hand-over.feature: The note names everything a developer needs and no credentials (${BROWSER})`,
  () => {
    const config = Deno.makeTempDirSync({ prefix: "aw-xdg-" });
    const previous = Deno.env.get("XDG_CONFIG_HOME");
    return withHandover(async ({ page, f }) => {
      // The backend took the configuration at its start.
      if (previous === undefined) Deno.env.delete("XDG_CONFIG_HOME");
      else Deno.env.set("XDG_CONFIG_HOME", previous);
      await developerPushes(f, "Alpha dev.\n");
      await saveIntoConflict(page);
      await handOver(page);
      const branch = BRANCH();
      const commit = f.git(f.remote, "rev-parse", branch);
      const text = await note(page);
      for (const part of ["git.example.invalid/team/docs.git", branch, "index.adoc"]) {
        assert(text.includes(part), part);
      }
      assert(text.includes(commit.slice(0, 7)));
      assert(!text.includes("pa55word") && !text.includes("ghp_TOKEN123"), text);
      await Deno.remove(config, { recursive: true });
    }, {
      prepare: async (f) => {
        // The remote's address carries a password; a global insteadOf rule swaps in a token.
        const secret = "https://writer:pa55word@git.example.invalid/team/docs.git";
        await Deno.symlink(f.remote, `${f.dir}/ghp_TOKEN123.git`);
        f.git(f.clone, "remote", "set-url", "origin", secret);
        await Deno.mkdir(`${config}/git`);
        await Deno.writeTextFile(
          `${config}/git/config`,
          `[url "file://${f.dir}/ghp_TOKEN123.git"]\n\tinsteadOf = ${secret}\n`,
        );
        Deno.env.set("XDG_CONFIG_HOME", config);
      },
    });
  },
);

e2eTest(
  `hand-over.feature: Without the starting version the note says the whole document shows as changed (${BROWSER})`,
  () =>
    withHandover(async ({ page, f }) => {
      // 201 commits of index.adoc lie between the writer's start and the tip.
      await developerPushes(f, "Alpha dev.\n", 201);
      await saveIntoConflict(page);
      await handOver(page);
      assert((await note(page)).endsWith(`${M46}\n`));
      assertEquals(
        f.git(f.remote, "rev-parse", `${BRANCH()}~1`),
        f.git(f.remote, "rev-parse", "main"),
      );
    }),
);

e2eTest(
  `hand-over.feature: A failed hand-over keeps the text (${BROWSER})`,
  () =>
    withHandover(async ({ page, f }) => {
      await developerPushes(f, "Alpha dev.\n");
      await saveIntoConflict(page);
      await Deno.rename(f.remote, `${f.remote}.gone`);
      await page.click("#choose-handover");
      await page.waitForSelector("#message[data-message=M-08]");
      assertEquals(await page.textContent("#message"), MESSAGES["M-08"]);
      const actions = await page.locator("#actions button").allTextContents();
      assert(actions.includes("Keep a copy of my text"), actions.join());
      assert(!actions.includes(gitText("new-branch")));
      assertEquals(await paragraphs(page), ["Alpha mine."]);
      await Deno.rename(`${f.remote}.gone`, f.remote);
    }),
);

e2eTest(
  `hand-over.feature: Without a clipboard, Copy selects the note (${BROWSER})`,
  () =>
    withHandover(async ({ page, f }) => {
      await developerPushes(f, "Alpha dev.\n");
      await saveIntoConflict(page);
      await handOver(page);
      await page.evaluate(() =>
        Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true })
      );
      await page.click("#note-copy");
      assert(
        await page.evaluate(() => {
          const note = document.getElementById("developer-note") as HTMLTextAreaElement;
          return note.selectionStart === 0 && note.selectionEnd === note.value.length;
        }),
      );
    }),
);

e2eTest(
  `UC-15: the text is read-only while a hand-over from M-07 at a publish runs (${BROWSER})`,
  () =>
    withHandover(async ({ page, f }) => {
      await writeMine(page);
      await page.keyboard.press("ControlOrMeta+s");
      await page.waitForSelector("#message[data-message=M-36]");
      await developerPushes(f, "Alpha dev.\n");
      await page.click("#publish");
      await page.waitForSelector("#publish-dialog[open]");
      await page.fill("#publish-message", "Explain");
      await page.click("#publish-ok");
      await page.waitForSelector("#choose-dialog[open]");
      await page.click("#choose-cancel");
      await page.waitForSelector("#message[data-message=M-07]");
      assertEquals(await page.getAttribute("#editor .ProseMirror", "contenteditable"), "true");
      let release = () => {};
      const held = new Promise<void>((resolve) => release = resolve);
      await page.route("**/api/v1/handover", async (route) => {
        await held;
        await route.continue();
      });
      await page.locator("#actions button", { hasText: MESSAGES["hand-over"] }).click();
      await page.waitForFunction(() =>
        document.querySelector("#editor .ProseMirror")?.getAttribute("contenteditable") === "false"
      );
      release();
      await page.waitForSelector("#note-dialog[open]");
    }, { mode: "git" }),
);
