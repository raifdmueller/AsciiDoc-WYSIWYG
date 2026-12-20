// UC-14, SUC-16: the editor's part of publish.feature (#132) in a real browser against a Git-mode
// backend: the publish dialog, the lock while a publish runs, and what the editor says afterwards.
import { assert, assertEquals } from "@std/assert";
import { Buffer } from "node:buffer";
import type { Page } from "playwright-core";
import type { Fixture } from "../backend/test/git-fixture.ts";
import { gitText } from "../web/src/git-messages.ts";
import { MESSAGES } from "../web/src/messages.ts";
import type { Backend } from "./backend-process.ts";
import { BROWSER, e2eTest, openPage, withEditorPage } from "./editor-page.ts";
import { saveDraft, typeAtEnd } from "./git-page.ts";
import { PNG } from "./pictures-page.ts";
import { refusePushes } from "./refusing-remote.ts";
import { proposedBranchName } from "../shared/branch-name.ts";

const GUIDE = "= Guide\n:imagesdir: images\n\nFirst paragraph.\n\nSecond paragraph.\n";
const INTRO = "= Intro\n:imagesdir: images\n\nHello.\n";
const OTHER = "= Other\n\nOther text.\n";
const NOTES = "notes of the developer\n";

interface Opened {
  page: Page;
  f: Fixture;
  b: Backend;
}

/**
 * Opens guide.adoc in Git mode; guide.adoc, intro.adoc, other.adoc and notes.txt are committed and
 * pushed. `drafts` runs once the backend is up and saves drafts through it; the page then loads
 * again, so it shows them.
 */
function withGit(
  fn: (o: Opened) => Promise<void>,
  options: {
    prepare?: (f: Fixture) => Promise<void>;
    drafts?: (b: Backend, f: Fixture) => Promise<void>;
    files?: Record<string, string>;
    /** Console errors the test expects, such as the status of a failed publish. */
    expected?: RegExp;
  } = {},
) {
  const files = options.files ??
    { "guide.adoc": GUIDE, "intro.adoc": INTRO, "other.adoc": OTHER, "notes.txt": NOTES };
  return withEditorPage(
    files,
    ["--doc", "guide.adoc", "--mode", "git"],
    async ({ f, b, page, problems }) => {
      await options.drafts?.(b, f);
      await openPage(page, b.url);
      await page.waitForSelector("body[data-state=document]");
      await fn({ page, f, b });
      const expected = options.expected ?? /^$/;
      assertEquals(problems.filter((p) => !expected.test(p)), []);
    },
    async (f) => {
      f.git(f.clone, "add", ".");
      f.git(f.clone, "commit", "-q", "-m", "docs");
      f.git(f.clone, "push", "-q");
      await options.prepare?.(f);
    },
  );
}

function api(b: Backend, path: string, init: RequestInit = {}) {
  return fetch(`http://127.0.0.1:${b.port}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${b.token}`, ...init.headers },
  });
}

/** SUC-13: saves a draft of `path` through the backend, as the editor does. */
async function draft(
  b: Backend,
  path: string,
  content: string,
  files: { path: string; data: string }[] = [],
) {
  const at = `/api/v1/document?path=${encodeURIComponent(path)}`;
  const { revision } = await (await api(b, at)).json();
  const body = JSON.stringify({ baseRevision: revision, content, files });
  const res = await api(b, at, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body,
  });
  const answer = await res.text();
  assertEquals(res.status, 200, answer);
}

/** Background: the writer saved drafts of guide.adoc and intro.adoc. */
async function bothDrafts(b: Backend) {
  await draft(b, "guide.adoc", GUIDE.replace("First paragraph.", "$& Mine."));
  await draft(b, "intro.adoc", INTRO.replace("Hello.", "Hello there."));
}

/** Waits until *Publish* counts `n` drafts (BR-56). */
async function publishCounts(page: Page, n: number) {
  await page.waitForFunction(
    (text) => document.getElementById("publish")!.textContent === text,
    gitText("publish", { count: String(n) }),
  );
}

/** UC-14 trigger: chooses *Publish* and waits for the dialog. */
async function choosePublish(page: Page) {
  await page.click("#publish");
  await page.waitForSelector("#publish-dialog[open]");
}

/** The documents of the dialog with whether each is chosen. */
function listed(page: Page): Promise<[string, boolean][]> {
  return page.$$eval("#publish-list > li", (items) =>
    items.map((li) => [
      (li as HTMLElement).dataset.path!,
      (li.querySelector("input") as HTMLInputElement).checked,
    ])) as Promise<[string, boolean][]>;
}

const choose = (page: Page, path: string, chosen: boolean) =>
  page.setChecked(`#publish-list > li[data-path="${path}"] input`, chosen);

/** Confirms the dialog and waits for the outcome's message. */
async function confirmPublish(page: Page, message: string) {
  await page.click("#publish-ok");
  await page.waitForSelector(`#message[data-message="${message}"]`);
}

const read = (f: Fixture, path: string) => Deno.readTextFile(`${f.clone}/${path}`);
const remoteLog = (f: Fixture) => f.git(f.remote, "log", "--format=%s", "main");

/** A developer clones the remote, changes `files` and pushes one commit. */
async function developerPushes(f: Fixture, files: Record<string, string>) {
  const dev = `${f.dir}/dev`;
  f.git(f.dir, "clone", "-q", f.remote, dev);
  for (const [path, text] of Object.entries(files)) {
    await Deno.writeTextFile(`${dev}/${path}`, text);
  }
  f.git(
    dev,
    "-c",
    "user.name=Dev",
    "-c",
    "user.email=dev@example.invalid",
    "commit",
    "-qam",
    "dev",
  );
  f.git(dev, "push", "-q");
}

e2eTest(
  `publish.feature: The publish dialog lists the target, the drafts and a prefilled message (${BROWSER})`,
  () =>
    withGit(async ({ page }) => {
      await publishCounts(page, 2);
      await choosePublish(page);
      assertEquals(
        await page.textContent("#publish-heading"),
        gitText("publish-heading", { branch: "main" }),
      );
      assertEquals(await listed(page), [["guide.adoc", true], ["intro.adoc", true]]);
      assertEquals(await page.inputValue("#publish-message"), "Update 2 documents");
      assertEquals(await page.isEnabled("#publish-ok"), true);
      // BR-111: the prefilled message follows the choice until the writer edits it.
      await choose(page, "intro.adoc", false);
      assertEquals(await page.inputValue("#publish-message"), "Update guide.adoc");
      assertEquals(await page.isVisible("#publish-note"), false);
    }, { drafts: bothDrafts }),
);

e2eTest(
  `publish.feature: The chosen drafts become one commit on the branch (${BROWSER})`,
  () =>
    withGit(async ({ page, f }) => {
      await publishCounts(page, 2);
      await choosePublish(page);
      await choose(page, "intro.adoc", false);
      await page.fill("#publish-message", "Explain the setup");
      await confirmPublish(page, "M-40");
      const commit = f.git(f.remote, "rev-parse", "--short=7", "main");
      assertEquals(
        await page.textContent("#message"),
        gitText("M-40", { branch: "main", "short commit": commit }),
      );
      assertEquals(remoteLog(f).split("\n")[0], "Explain the setup");
      assertEquals(f.git(f.remote, "diff", "--name-only", "main~1", "main"), "guide.adoc");
      assertEquals(f.git(f.clone, "diff", "--cached", "--name-only"), "notes.txt");
      assertEquals(f.git(f.clone, "rev-parse", "HEAD"), f.git(f.remote, "rev-parse", "main"));
      // BR-117: the list and the open document load again; guide.adoc is no draft any more.
      await publishCounts(page, 1);
      assertEquals(await page.isVisible("#draft-label"), false);
      assertEquals(await page.textContent("p.editable"), "First paragraph. Mine.");
    }, {
      drafts: bothDrafts,
      prepare: async (f) => {
        await Deno.writeTextFile(`${f.clone}/notes.txt`, NOTES + "staged\n");
        f.git(f.clone, "add", "notes.txt");
      },
    }),
);

e2eTest(
  `publish.feature: A publish brings along the pictures the chosen documents refer to (${BROWSER})`,
  () =>
    withGit(async ({ page, f }) => {
      await publishCounts(page, 2);
      await choosePublish(page);
      await choose(page, "intro.adoc", false);
      const pictures = (path: string) =>
        page.$$eval(
          `#publish-list > li[data-path="${path}"] .publish-pictures:not([hidden]) li`,
          (items) => items.map((li) => li.textContent),
        );
      assertEquals(await pictures("guide.adoc"), ["images/a.png"]);
      assertEquals(await pictures("intro.adoc"), []);
      await confirmPublish(page, "M-40");
      assertEquals(
        f.git(f.remote, "diff", "--name-only", "main~1", "main").split("\n"),
        ["guide.adoc", "images/a.png"],
      );
      assert(await Deno.stat(`${f.clone}/images/b.png`));
    }, {
      drafts: async (b) => {
        const png = Buffer.from(PNG).toString("base64");
        await draft(b, "guide.adoc", GUIDE + "\nimage::a.png[A]\n", [
          { path: "images/a.png", data: png },
        ]);
        await draft(b, "intro.adoc", INTRO + "\nimage::b.png[B]\n", [
          { path: "images/b.png", data: png },
        ]);
      },
    }),
);

e2eTest(
  `publish.feature: An empty message keeps Publish disabled (${BROWSER})`,
  () =>
    withGit(async ({ page }) => {
      await publishCounts(page, 2);
      await choosePublish(page);
      await page.fill("#publish-message", "");
      assertEquals(await page.isDisabled("#publish-ok"), true);
      assertEquals(await page.textContent("#publish-problem"), gitText("first-line-empty"));
      await page.fill("#publish-message", "x".repeat(101));
      assertEquals(await page.isDisabled("#publish-ok"), true);
      assertEquals(await page.textContent("#publish-problem"), gitText("first-line-too-long"));
      await page.fill("#publish-message", "Fix the intro");
      assertEquals(await page.isEnabled("#publish-ok"), true);
      assertEquals(await page.textContent("#publish-problem"), "");
      // Without a chosen draft, Publish says so too.
      await choose(page, "guide.adoc", false);
      await choose(page, "intro.adoc", false);
      assertEquals(await page.isDisabled("#publish-ok"), true);
      assertEquals(await page.textContent("#publish-problem"), gitText("none-chosen"));
    }, { drafts: bothDrafts }),
);

e2eTest(
  `publish.feature: An unreachable remote changes nothing (${BROWSER})`,
  () =>
    withGit(async ({ page, f }) => {
      await publishCounts(page, 2);
      const head = f.git(f.clone, "rev-parse", "HEAD");
      await Deno.rename(f.remote, `${f.remote}.gone`);
      await choosePublish(page);
      await confirmPublish(page, "M-08");
      assertEquals(await page.textContent("#message"), MESSAGES["M-08"]);
      assertEquals(f.git(f.clone, "rev-parse", "HEAD"), head);
      await publishCounts(page, 2);
      assertEquals(await page.isVisible("#draft-label"), true);
    }, { drafts: bothDrafts, expected: /status of 50\d/ }),
);

e2eTest(
  `publish.feature: Unpushed local commits on a drafted document stop the publish (${BROWSER})`,
  () =>
    withGit(async ({ page, f }) => {
      // BR-139, UC-14 3d, M-50 (#182): the developer's commit is not on the remote.
      await publishCounts(page, 1);
      const remote = f.git(f.remote, "rev-parse", "main");
      await choosePublish(page);
      await confirmPublish(page, "M-50");
      assertEquals(
        await page.textContent("#message"),
        gitText("M-50", { upstream: "origin/main", paths: "guide.adoc" }),
      );
      assertEquals(f.git(f.remote, "rev-parse", "main"), remote);
      await publishCounts(page, 1);
    }, {
      prepare: async (f) => {
        await Deno.writeTextFile(`${f.clone}/guide.adoc`, GUIDE + "\nThe developer's commit.\n");
        f.git(f.clone, "commit", "-q", "-am", "local");
      },
      drafts: (b) => draft(b, "guide.adoc", GUIDE + "\nThe developer's commit.\n\nMine.\n"),
      expected: /status of 409/,
    }),
);

e2eTest(
  `publish.feature: A clone that cannot take the commit over is behind (${BROWSER})`,
  () =>
    withGit(async ({ page, f }) => {
      await typeAtEnd(page, " Mine.");
      await saveDraft(page);
      await publishCounts(page, 1);
      await choosePublish(page);
      await confirmPublish(page, "M-42");
      const commit = f.git(f.remote, "rev-parse", "--short=7", "main");
      assertEquals(
        await page.textContent("#message"),
        gitText("M-42", { branch: "main", "short commit": commit }),
      );
      assertEquals(
        await page.textContent("#git-M-43"),
        gitText("M-43-behind", { upstream: "origin/main" }),
      );
      assertEquals(await read(f, "other.adoc"), OTHER + "\nThe developer's local change.\n");
      assertEquals(await read(f, "guide.adoc"), GUIDE);
      // BR-117: the open document shows the file as it is in the project folder now.
      assertEquals(await page.textContent("p.editable"), "First paragraph.");
    }, {
      prepare: async (f) => {
        await developerPushes(f, { "other.adoc": OTHER + "\nPushed by the developer.\n" });
        await Deno.writeTextFile(
          `${f.clone}/other.adoc`,
          OTHER + "\nThe developer's local change.\n",
        );
      },
    }),
);

e2eTest(
  `publish.feature: Typing during a publish the clone cannot take over keeps the published change (${BROWSER})`,
  () =>
    withGit(async ({ page, f }) => {
      await typeAtEnd(page, " Mine.");
      await saveDraft(page);
      await publishCounts(page, 1);
      await choosePublish(page);
      await page.click("#publish-ok");
      await page.waitForFunction(
        (text) => document.getElementById("publish")!.textContent === text,
        gitText("publishing"),
      );
      // BR-118: the writer types on while the remote takes its time. The first click after the
      // dialog places no caret (#175), so the test clicks into another paragraph first.
      await page.locator("p.editable").nth(1).click();
      await typeAtEnd(page, " Typed.");
      assertEquals(await page.textContent("#status"), "Unsaved changes");
      await page.waitForSelector("#message[data-message=M-42]", { timeout: 15_000 });
      assertEquals(await read(f, "guide.adoc"), GUIDE);
      // BR-134: the save builds on the published commit, so it neither undoes nor conflicts.
      await saveDraft(page);
      const typed = GUIDE.replace("First paragraph.", "$& Mine. Typed.");
      assertEquals(await read(f, "guide.adoc"), typed);
      await publishCounts(page, 1);
      await choosePublish(page);
      await confirmPublish(page, "M-42");
      assertEquals(f.git(f.remote, "show", "main:guide.adoc") + "\n", typed);
    }, {
      prepare: async (f) => {
        await developerPushes(f, { "other.adoc": OTHER + "\nPushed by the developer.\n" });
        await Deno.writeTextFile(
          `${f.clone}/other.adoc`,
          OTHER + "\nThe developer's local change.\n",
        );
        const hook = `${f.remote}/hooks/pre-receive`;
        await Deno.writeTextFile(hook, "#!/bin/sh\nsleep 2\n");
        await Deno.chmod(hook, 0o755);
      },
    }),
);

e2eTest(
  `publish.feature: Save, Publish and Discard wait while a publish runs (${BROWSER})`,
  () =>
    withGit(async ({ page }) => {
      // guide.adoc changed outside the editor: it shows M-37 with *Discard draft* (BR-60).
      await page.waitForSelector("#message[data-message=M-37]");
      const discard = "#actions button[data-action=discard-draft]";
      assertEquals(await page.isEnabled(discard), true);
      await publishCounts(page, 2);
      await choosePublish(page);
      assertEquals(await listed(page), [["guide.adoc", false], ["intro.adoc", true]]);
      await page.click("#publish-ok");
      await page.waitForFunction(
        (text) => document.getElementById("publish")!.textContent === text,
        gitText("publishing"),
      );
      assertEquals(await page.isDisabled("#publish"), true);
      assertEquals(await page.isDisabled(discard), true);
      // BR-118: the writer can still type; Save stays disabled although the text is unsaved.
      await typeAtEnd(page, " Typed.");
      assertEquals(await page.textContent("#status"), "Unsaved changes");
      assertEquals(await page.isDisabled("#save"), true);
      await page.waitForSelector("#message[data-message=M-40]", { timeout: 15_000 });
      assertEquals(await page.isEnabled("#save"), true);
      // BR-117: the unsaved text is kept, not replaced by the file.
      assertEquals(await page.textContent("p.editable"), "First paragraph. Outside. Typed.");
      await publishCounts(page, 1);
    }, {
      drafts: async (b, f) => {
        await bothDrafts(b);
        await Deno.writeTextFile(
          `${f.clone}/guide.adoc`,
          GUIDE.replace("First paragraph.", "$& Outside."),
        );
      },
      prepare: async (f) => {
        const hook = `${f.remote}/hooks/pre-receive`;
        await Deno.writeTextFile(hook, "#!/bin/sh\nsleep 3\n");
        await Deno.chmod(hook, 0o755);
      },
    }),
);

const many = Array.from({ length: 101 }, (_, i) => `d${String(i).padStart(3, "0")}.adoc`);

e2eTest(
  `publish.feature: One publish takes at most 100 drafts (${BROWSER})`,
  () =>
    withGit(async ({ page }) => {
      await publishCounts(page, 101);
      await choosePublish(page);
      const rows = await listed(page);
      assertEquals(rows.filter(([, chosen]) => chosen).map(([path]) => path), many.slice(0, 100));
      assertEquals(rows.at(-1), ["d100.adoc", false]);
      assertEquals(await page.textContent("#publish-note"), gitText("at-most-100"));
      // The 101st cannot be added; another one can once one is left out.
      assertEquals(await page.isDisabled('#publish-list > li[data-path="d100.adoc"] input'), true);
      await choose(page, "d000.adoc", false);
      await choose(page, "d100.adoc", true);
      assertEquals(await page.inputValue("#publish-message"), "Update 100 documents");
    }, {
      files: Object.fromEntries([
        ["guide.adoc", GUIDE],
        ...many.map((p) => [p, `= ${p}\n\nText.\n`]),
      ]),
      drafts: async (b) => {
        for (const p of many) await draft(b, p, `= ${p}\n\nText, changed.\n`);
      },
    }),
);

e2eTest(
  `publish.feature: Unsaved changes are saved as a draft before the dialog opens (${BROWSER})`,
  () =>
    withGit(async ({ page, f }) => {
      await publishCounts(page, 2);
      await typeAtEnd(page, " Unsaved.");
      await page.click("#publish");
      await page.waitForSelector("#save-first-dialog[open]");
      assertEquals(await page.textContent("#save-first-text"), gitText("M-38"));
      await page.click("#save-first-ok");
      await page.waitForSelector("#publish-dialog[open]");
      assertEquals(
        await read(f, "guide.adoc"),
        GUIDE.replace("First paragraph.", "$& Mine. Unsaved."),
      );
      assertEquals(await page.textContent("#status"), gitText("draft-saved"));
      assertEquals(await listed(page), [["guide.adoc", true], ["intro.adoc", true]]);
    }, { drafts: bothDrafts }),
);

e2eTest(
  `fixes-r3.feature: Git mode shows when the clone is behind (${BROWSER})`,
  () =>
    withGit(async ({ page }) => {
      assertEquals(
        await page.textContent("#git-M-43"),
        gitText("M-43-behind", { upstream: "origin/main" }),
      );
    }, {
      // A refused adoption leaves the clone's branch behind the remote one it fetched.
      prepare: async (f) => {
        await developerPushes(f, { "other.adoc": OTHER + "\nPushed by the developer.\n" });
        f.git(f.clone, "fetch", "-q");
      },
    }),
);

/** The 409 CHANGED_BY_OTHERS answer the browser reports. */
const CHANGED = /status of 409 \(Conflict\)$/;

const remoteFile = (f: Fixture, path: string) => f.git(f.remote, "show", `main:${path}`) + "\n";

e2eTest(
  `publish.feature: A document changed on the remote is merged before publishing (${BROWSER})`,
  () =>
    withGit(async ({ page, f }) => {
      const before = f.git(f.remote, "rev-parse", "main");
      await publishCounts(page, 2);
      await choosePublish(page);
      await choose(page, "intro.adoc", false);
      await page.fill("#publish-message", "Explain the setup");
      // BR-75: *Publish* waits while the round merges and saves; the merged save is held here.
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      await page.route("**/api/v1/document?**", async (route) => {
        if (route.request().method() === "PUT") await held;
        await route.fallback();
      });
      const saving = page.waitForRequest((r) =>
        r.method() === "PUT" && r.url().includes("/api/v1/document?")
      );
      await page.click("#publish-ok");
      await saving;
      assert(await page.isDisabled("#publish"));
      release();
      // BR-113, BR-114: merged, saved, and the dialog again with the same message and choice.
      await page.waitForSelector("#publish-dialog[open]");
      assertEquals(await page.getAttribute("#message", "data-message"), "M-14");
      assertEquals(f.git(f.remote, "rev-parse", "main"), before);
      assertEquals(await page.inputValue("#publish-message"), "Explain the setup");
      assertEquals(await listed(page), [["guide.adoc", true], ["intro.adoc", false]]);
      const merged = GUIDE.replace("First paragraph.", "$& Mine.")
        .replace("Second paragraph.", "$& Theirs.");
      assertEquals(await read(f, "guide.adoc"), merged);
      assertEquals(
        await page.textContent("#editor"),
        "GuideFirst paragraph. Mine.Second paragraph. Theirs.",
      );
      await confirmPublish(page, "M-40");
      assertEquals(remoteFile(f, "guide.adoc"), merged);
      assertEquals(remoteLog(f).split("\n").slice(0, 2), ["Explain the setup", "dev"]);
    }, {
      drafts: bothDrafts,
      expected: CHANGED,
      prepare: (f) =>
        developerPushes(f, { "guide.adoc": GUIDE.replace("Second paragraph.", "$& Theirs.") }),
    }),
);

e2eTest(
  `publish.feature: Overlapping changes at publish lead to the choice per conflict (${BROWSER})`,
  () =>
    withGit(async ({ page, f }) => {
      await publishCounts(page, 2);
      await choosePublish(page);
      await page.click("#publish-ok");
      await page.waitForSelector("#choose-dialog[open]");
      assertEquals(await page.getAttribute("#message", "data-message"), "M-24");
      await page.click("#choose-all-mine");
      await page.click("#choose-use");
      await page.waitForSelector("#publish-dialog[open]");
      assertEquals(await listed(page), [["guide.adoc", true], ["intro.adoc", true]]);
      await confirmPublish(page, "M-40");
      assertEquals(remoteFile(f, "guide.adoc"), GUIDE.replace("First paragraph.", "$& Mine."));
      assertEquals(remoteFile(f, "intro.adoc"), INTRO.replace("Hello.", "Hello there."));
    }, {
      drafts: bothDrafts,
      expected: CHANGED,
      prepare: (f) =>
        developerPushes(f, { "guide.adoc": GUIDE.replace("First paragraph.", "$& Theirs.") }),
    }),
);

const TWELVE = Array.from({ length: 12 }, (_, i) => `doc${String(i + 1).padStart(2, "0")}.adoc`);
const docText = (path: string) => `= ${path}\n\nFirst.\n\nSecond.\n`;

e2eTest(
  `publish.feature: More than 10 changed documents are merged in rounds (${BROWSER})`,
  () =>
    withGit(async ({ page, f }) => {
      await publishCounts(page, 12);
      await choosePublish(page);
      await page.click("#publish-ok");
      // BR-115: the first answer lists 10 documents; the editor merges them and asks again.
      await page.waitForSelector("#publish-dialog[open]");
      const merged = (path: string) =>
        docText(path).replace("First.", "First. Mine.").replace("Second.", "Second. Theirs.");
      const done = async () => {
        let n = 0;
        for (const path of TWELVE) if ((await read(f, path)) === merged(path)) n++;
        return n;
      };
      assertEquals(await done(), 10);
      await page.click("#publish-ok");
      await page.waitForSelector("#publish-dialog[open]");
      assertEquals(await done(), 12);
      await confirmPublish(page, "M-40");
      for (const path of TWELVE) assertEquals(remoteFile(f, path), merged(path));
    }, {
      expected: CHANGED,
      files: { "guide.adoc": GUIDE, ...Object.fromEntries(TWELVE.map((p) => [p, docText(p)])) },
      drafts: async (b) => {
        for (const path of TWELVE) {
          await draft(b, path, docText(path).replace("First.", "First. Mine."));
        }
      },
      prepare: (f) =>
        developerPushes(
          f,
          Object.fromEntries(
            TWELVE.map((p) => [p, docText(p).replace("Second.", "Second. Theirs.")]),
          ),
        ),
    }),
);

/** D-R3-4: the name the editor proposes today for guide.adoc and intro.adoc. */
const today = (n = 1) => proposedBranchName(["guide.adoc", "intro.adoc"], new Date(), n);
/** The browser logs the status of the refused publish (502) and of a taken branch (409). */
const REFUSED = /status of (502|409)/;

e2eTest(
  `publish.feature: A protected branch offers a new branch (${BROWSER})`,
  () =>
    withGit(async ({ page, f }) => {
      const main = f.git(f.remote, "rev-parse", "main");
      await publishCounts(page, 2);
      await choosePublish(page);
      await confirmPublish(page, "M-41");
      // BR-85: the reason arrives as text, so its markup stays visible.
      assertEquals(
        await page.textContent("#message"),
        gitText("M-41", { branch: "main", reason: "protected <b>branch</b> hook declined" }),
      );
      assertEquals(await page.locator("#message b").count(), 0);
      await page.click("#actions button[data-action=new-branch]");
      await page.waitForSelector("#branch-dialog[open]");
      // BR-116: the proposed name, editable and checked by VR-26.
      assertEquals(await page.inputValue("#branch-name"), today());
      await page.fill("#branch-name", "feature/x");
      assertEquals(await page.textContent("#branch-problem"), gitText("branch-prefix"));
      assertEquals(await page.isDisabled("#branch-ok"), true);
      await page.fill("#branch-name", today());
      await page.click("#branch-ok");
      await page.waitForSelector("#note-dialog[open]");
      // BR-50: one commit on main's tip, main unchanged.
      assertEquals(f.git(f.remote, "rev-parse", `${today()}~1`), main);
      assertEquals(f.git(f.remote, "rev-parse", "main"), main);
      const commit = f.git(f.remote, "rev-parse", today());
      // BR-72, BR-52: the note in its variant for a refused publish, without credentials.
      assertEquals(
        await page.inputValue("#developer-note"),
        "Hello, the branch I usually publish to is protected, so my changes to guide.adoc, intro.adoc are on branch " +
          `${today()} of a local folder, commit ${commit.slice(0, 7)}.\n` +
          "Please merge this branch or tell me what to change.\n",
      );
      assertEquals(await page.getAttribute("#message", "data-message"), "M-40");
      // BR-108: the documents have the bytes of main again; the clone keeps its branch.
      assertEquals(await read(f, "guide.adoc"), GUIDE);
      assertEquals(await read(f, "intro.adoc"), INTRO);
      assertEquals(f.git(f.clone, "symbolic-ref", "--short", "HEAD"), "main");
      // BR-117: the draft list and the open document are read again.
      await publishCounts(page, 0);
      assertEquals(await page.textContent("p.editable"), "First paragraph.");
      // BR-124: Copy puts the note on the clipboard, or selects it where there is none.
      await page.evaluate(() =>
        Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true })
      );
      await page.click("#note-copy");
      assertEquals(
        await page.evaluate(() => {
          const note = document.getElementById("developer-note") as HTMLTextAreaElement;
          return note.selectionEnd - note.selectionStart === note.value.length;
        }),
        true,
      );
      await page.click("#note-close");
      await page.waitForSelector("#note-dialog:not([open])", { state: "attached" });
    }, {
      expected: REFUSED,
      drafts: bothDrafts,
      prepare: (f) =>
        refusePushes(f.git, f.remote, "main", "protected <b>branch</b> hook declined"),
    }),
);

e2eTest(
  `publish.feature: A new branch never replaces an existing one (${BROWSER})`,
  () =>
    withGit(async ({ page, f }) => {
      const existing = f.git(f.remote, "rev-parse", today());
      await publishCounts(page, 2);
      await choosePublish(page);
      await confirmPublish(page, "M-41");
      await page.click("#actions button[data-action=new-branch]");
      await page.waitForSelector("#branch-dialog[open]");
      await page.click("#branch-ok");
      // D2 of #134: the dialog opens again with the next free name and says why.
      await page.waitForFunction(
        (next) => (document.getElementById("branch-name") as HTMLInputElement).value === next,
        today(2),
      );
      assertEquals(
        await page.textContent("#branch-taken"),
        gitText("branch-taken", { branch: today() }),
      );
      assertEquals(f.git(f.remote, "rev-parse", today()), existing);
      await page.click("#branch-ok");
      await page.waitForSelector("#note-dialog[open]");
      assertEquals(f.git(f.remote, "rev-parse", today()), existing);
      assertEquals(
        f.git(f.remote, "rev-parse", `${today(2)}~1`),
        f.git(f.remote, "rev-parse", "main"),
      );
    }, {
      expected: REFUSED,
      drafts: bothDrafts,
      prepare: async (f) => {
        f.git(f.clone, "push", "-q", "origin", `HEAD:refs/heads/${today()}`);
        await refusePushes(f.git, f.remote, "main", "protected branch hook declined");
      },
    }),
);

e2eTest(
  `publish.feature: Control and format characters in the remote's reason are removed (${BROWSER})`,
  () =>
    withGit(async ({ page, b }) => {
      await publishCounts(page, 2);
      await choosePublish(page);
      await confirmPublish(page, "M-41");
      assertEquals(
        await page.textContent("#message"),
        gitText("M-41", { branch: "main", reason: "protected branch[31m hook declined" }),
      );
      // BR-130: the log escapes them.
      assert(
        b.stderr().includes("push refused: (protected \\u202ebranch\\u001b[31m hook declined)"),
        b.stderr(),
      );
    }, {
      expected: REFUSED,
      drafts: bothDrafts,
      prepare: (f) =>
        refusePushes(f.git, f.remote, "main", "protected \u202ebranch\u001b[31m hook declined"),
    }),
);
