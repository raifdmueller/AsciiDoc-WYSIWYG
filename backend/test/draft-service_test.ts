// SUC-13, SUC-03-R3, BR-45, BR-46, BR-54, BR-55, BR-100: Git-mode saves against a real `git`.
import { assert, assertEquals } from "@std/assert";
import { GitCli } from "../src/adapters/git-cli.ts";
import { GitWorkingCopy } from "../src/adapters/git-working-copy.ts";
import { FileDraftStore } from "../src/adapters/file-draft-store.ts";
import { revisionOf } from "../src/domain/document-service.ts";
import { DraftService } from "../src/domain/draft-service.ts";
import type { NewFile } from "../src/domain/working-copy.ts";
import { createFixture, type Fixture } from "./git-fixture.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const GUIDE = "= Guide\n\nOld text.\n";
const CHANGED = "= Guide\n\nNew text.\n";
/** A PNG whose bytes a text filter would change (CRLF, a lone LF). */
const PNG = new Uint8Array([
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a,
  0,
  0,
  0,
  13,
  0x49,
  0x48,
  0x44,
  0x52,
  0,
  0,
  0,
  1,
  0,
  0,
  0,
  1,
  0x0d,
  0x0a,
  0x0a,
  7,
]);

interface Setup {
  f: Fixture;
  wc: GitWorkingCopy;
  service: DraftService;
  recordPath: string;
  base: string;
  /** HEAD, the index tree and the remote branch: what a draft save never changes (BR-47). */
  gitHeads(): string;
  record(): Promise<Record<string, unknown>[]>;
}

async function withSetup(
  fn: (s: Setup) => Promise<void>,
  wrap: (wc: GitWorkingCopy) => GitWorkingCopy = (wc) => wc,
) {
  const f = await createFixture();
  const home = await Deno.makeTempDir({ prefix: "aw-home-" });
  const git = await GitCli.create("git", {
    PATH: Deno.env.get("PATH") ?? "",
    HOME: home,
    XDG_CONFIG_HOME: home,
  });
  try {
    await Deno.writeTextFile(`${f.clone}/guide.adoc`, GUIDE);
    await Deno.writeTextFile(`${f.clone}/intro.adoc`, "= Intro\n");
    f.git(f.clone, "add", ".");
    f.git(f.clone, "commit", "--quiet", "-m", "add guide");
    f.git(f.clone, "push", "--quiet");
    const wc = wrap(new GitWorkingCopy(git, f.clone));
    const recordPath = `${f.clone}/${
      f.git(f.clone, "rev-parse", "--git-path", "asciidoc-wysiwyg/drafts.json")
    }`;
    const service = new DraftService(wc, new FileDraftStore(recordPath));
    await fn({
      f,
      wc,
      service,
      recordPath,
      base: await revisionOf(enc(GUIDE)),
      gitHeads: () =>
        [
          f.git(f.clone, "rev-parse", "HEAD"),
          f.git(f.clone, "write-tree"),
          f.git(f.remote, "rev-parse", "main"),
        ].join(" "),
      record: async () => {
        try {
          return JSON.parse(await Deno.readTextFile(recordPath)).entries;
        } catch {
          return [];
        }
      },
    });
  } finally {
    await git.dispose();
    await f.cleanup();
    await Deno.remove(home, { recursive: true });
  }
}

const read = (f: Fixture, path: string) => Deno.readTextFile(`${f.clone}/${path}`);

Deno.test("SUC-13: a save writes the file and a confirmed entry; branch, index and remote stay", () =>
  withSetup(async ({ f, service, base, gitHeads, record, recordPath }) => {
    const before = gitHeads();
    const result = await service.save("guide.adoc", base, CHANGED);
    assertEquals(result, {
      ok: true,
      revision: await revisionOf(enc(CHANGED)),
      unchanged: false,
      draft: "saved",
    });
    assertEquals(await read(f, "guide.adoc"), CHANGED);
    assertEquals(gitHeads(), before);
    const [entry] = await record();
    assertEquals(entry.kind, "document");
    assertEquals(entry.path, "guide.adoc");
    assertEquals(entry.pending, false);
    assertEquals(entry.branch, "main");
    assertEquals(entry.upstream, "origin/main");
    assertEquals(entry.baseCommit, f.git(f.clone, "rev-parse", "HEAD"));
    // BR-63: the record lies under the Git directory, not in the working tree.
    assert(recordPath.startsWith(`${f.clone}/.git/`), recordPath);
    assertEquals(f.git(f.clone, "status", "--porcelain"), "M guide.adoc");
    assertEquals(await service.draftOf("guide.adoc", enc(CHANGED)), "saved");
  }));

Deno.test("SUC-13: a second save of a draft needs no clean file and keeps the base commit", () =>
  withSetup(async ({ f, service, base, record }) => {
    await service.save("guide.adoc", base, CHANGED);
    const head = f.git(f.clone, "rev-parse", "HEAD");
    f.git(f.clone, "commit", "--quiet", "--allow-empty", "-m", "developer commit");
    const again = await service.save(
      "guide.adoc",
      await revisionOf(enc(CHANGED)),
      "= Guide\n\nThird.\n",
    );
    assertEquals(again.ok && again.draft, "saved");
    assertEquals((await record())[0].baseCommit, head);
  }));

Deno.test("BR-54: a first draft of a file the developer changed or Git does not track is refused", async (t) => {
  const situations: [string, (f: Fixture) => Promise<void>, string][] = [
    ["changed without staging", async (f) => {
      await Deno.writeTextFile(`${f.clone}/guide.adoc`, GUIDE + "Mine.\n");
    }, GUIDE + "Mine.\n"],
    ["staged a change, working tree back to HEAD", async (f) => {
      await Deno.writeTextFile(`${f.clone}/guide.adoc`, GUIDE + "Staged.\n");
      f.git(f.clone, "add", "guide.adoc");
      await Deno.writeTextFile(`${f.clone}/guide.adoc`, GUIDE);
    }, GUIDE],
    ["untracked", (f) => {
      f.git(f.clone, "rm", "--quiet", "--cached", "guide.adoc");
      return Promise.resolve();
    }, GUIDE],
  ];
  for (const [name, prepare, expected] of situations) {
    await t.step(name, () =>
      withSetup(async ({ f, service, record }) => {
        await prepare(f);
        const disk = await revisionOf(enc(await read(f, "guide.adoc")));
        assertEquals(await service.save("guide.adoc", disk, CHANGED), {
          ok: false,
          error: "DOCUMENT_NOT_CLEAN",
        });
        assertEquals(await read(f, "guide.adoc"), expected);
        assertEquals(await record(), []);
      }));
  }
});

Deno.test("BR-46: the developer's staged and unstaged changes stay untouched", () =>
  withSetup(async ({ f, service, base }) => {
    await Deno.writeTextFile(`${f.clone}/intro.adoc`, "= Intro\n\nStaged by the developer.\n");
    f.git(f.clone, "add", "intro.adoc");
    await Deno.writeTextFile(`${f.clone}/notes.txt`, "developer notes\n");
    const staged = f.git(f.clone, "diff", "--cached");
    assertEquals((await service.save("guide.adoc", base, CHANGED)).ok, true);
    assertEquals(f.git(f.clone, "diff", "--cached"), staged);
    assertEquals(await read(f, "notes.txt"), "developer notes\n");
  }));

Deno.test("SUC-13: a file changed on disk answers CHANGED_ON_DISK with the file and writes nothing", () =>
  withSetup(async ({ f, service, base, record }) => {
    await service.save("guide.adoc", base, CHANGED);
    const outside = "= Guide\n\nNew text.\n\nDeveloper.\n";
    await Deno.writeTextFile(`${f.clone}/guide.adoc`, outside);
    const result = await service.save(
      "guide.adoc",
      await revisionOf(enc(CHANGED)),
      "= Guide\n\nMine.\n",
    );
    assertEquals(result, {
      ok: false,
      error: "CHANGED_ON_DISK",
      latest: { content: outside, revision: await revisionOf(enc(outside)) },
    });
    assertEquals(await read(f, "guide.adoc"), outside);
    assertEquals((await record())[0].sha256, (await revisionOf(enc(CHANGED))).slice(7));
  }));

Deno.test("BR-45, BR-60, SM-04: a draft changed outside is marked so; saving it unchanged records it again", () =>
  withSetup(async ({ f, service, base, record }) => {
    await service.save("guide.adoc", base, CHANGED);
    const outside = CHANGED + "\nDeveloper.\n";
    await Deno.writeTextFile(`${f.clone}/guide.adoc`, outside);
    assertEquals(await service.draftOf("guide.adoc", enc(outside)), "changed-outside");
    f.git(f.clone, "commit", "--quiet", "--allow-empty", "-m", "moved on");
    const result = await service.save("guide.adoc", await revisionOf(enc(outside)), outside);
    assertEquals(result.ok && [result.unchanged, result.draft], [true, "saved"]);
    assertEquals(await read(f, "guide.adoc"), outside);
    const [entry] = await record();
    assertEquals(entry.sha256, (await revisionOf(enc(outside))).slice(7));
    assertEquals(entry.baseCommit, f.git(f.clone, "rev-parse", "HEAD"));
    assertEquals(await service.draftOf("guide.adoc", enc(outside)), "saved");
  }));

Deno.test("SUC-03-R3: a file without an entry is no draft; an unchanged first save records nothing", () =>
  withSetup(async ({ service, base, record }) => {
    assertEquals(await service.draftOf("guide.adoc", enc(GUIDE)), "none");
    const result = await service.save("guide.adoc", base, GUIDE);
    assertEquals(result.ok && [result.unchanged, result.draft], [true, "none"]);
    assertEquals(await record(), []);
  }));

Deno.test("D-R3-14: a new picture becomes a picture entry; saving it again counts it as stored", () =>
  withSetup(async ({ f, service, base, record }) => {
    const files: NewFile[] = [{ path: "images/new.png", bytes: PNG }];
    const first = await service.save("guide.adoc", base, CHANGED, files);
    assertEquals(first.ok, true);
    assertEquals(await Deno.readFile(`${f.clone}/images/new.png`), PNG);
    assertEquals((await record()).map((e) => [e.kind, e.path, e.pending]), [
      ["document", "guide.adoc", false],
      ["picture", "images/new.png", false],
    ]);
    const second = await service.save(
      "guide.adoc",
      await revisionOf(enc(CHANGED)),
      CHANGED + "x\n",
      files,
    );
    assertEquals(second.ok, true);
    assertEquals((await record()).length, 2);
  }));

Deno.test("BR-90, BR-102: a picture name taken by someone else writes nothing", () =>
  withSetup(async ({ f, service, base, record }) => {
    await Deno.mkdir(`${f.clone}/images`);
    await Deno.writeFile(`${f.clone}/images/new.png`, PNG.slice(0, 20));
    const result = await service.save("guide.adoc", base, CHANGED, [{
      path: "images/new.png",
      bytes: PNG,
    }]);
    assertEquals(result, { ok: false, error: "NAME_TAKEN", path: "images/new.png" });
    assertEquals(await read(f, "guide.adoc"), GUIDE);
    assertEquals(await record(), []);
  }));

// BR-90, BR-103: the write stops halfway, as on a full disk; INTERNAL becomes M-09 in the editor.
Deno.test("git-mode-drafts.feature: A full disk writes nothing (backend: a write that fails halfway)", () =>
  withSetup(async ({ f, service, base, record }) => {
    // The second picture's folder is a file, so its creation fails after the first one was written.
    await Deno.writeTextFile(`${f.clone}/blocked`, "a file, not a folder");
    f.git(f.clone, "add", "blocked");
    f.git(f.clone, "commit", "--quiet", "-m", "blocked");
    const result = await service.save("guide.adoc", base, CHANGED, [
      { path: "images/one.png", bytes: PNG },
      { path: "blocked/two.png", bytes: PNG },
    ]);
    assertEquals(result.ok ? "" : result.error, "INTERNAL");
    assertEquals(await read(f, "guide.adoc"), GUIDE);
    assertEquals(f.git(f.clone, "status", "--porcelain", "--untracked-files=all"), "");
    assertEquals(await record(), []);
  }, (wc) => {
    // The new-path check runs before the write; this test is about the write, so it says free.
    wc.checkNewPath = () => Promise.resolve({ kind: "free" });
    return wc;
  }));

Deno.test("BR-100: a draft record behind a link is never followed", () =>
  withSetup(async ({ f, service, base, recordPath }) => {
    await Deno.writeTextFile(`${f.clone}/notes.txt`, "notes\n");
    await Deno.mkdir(recordPath.slice(0, recordPath.lastIndexOf("/")), { recursive: true });
    await Deno.symlink(`${f.clone}/notes.txt`, recordPath);
    const result = await service.save("guide.adoc", base, CHANGED);
    assertEquals(result.ok ? "" : result.error, "WORKING_COPY_NOT_READY");
    assertEquals(await read(f, "notes.txt"), "notes\n");
    assertEquals(await read(f, "guide.adoc"), GUIDE);
  }));

// BR-55, BR-95: the record is read anew for every request, as after a restart; the draft list follows with #131.
Deno.test("git-mode-drafts.feature: A save interrupted after the record leaves no false draft (backend)", () =>
  withSetup(async ({ f, service, record, recordPath }) => {
    // A backend that stopped after recording, before writing the file.
    await Deno.mkdir(recordPath.slice(0, recordPath.lastIndexOf("/")), { recursive: true });
    await Deno.writeTextFile(
      recordPath,
      JSON.stringify({
        version: 2,
        entries: [{
          kind: "document",
          path: "guide.adoc",
          sha256: (await revisionOf(enc(CHANGED))).slice(7),
          branch: "main",
          upstream: "origin/main",
          baseCommit: f.git(f.clone, "rev-parse", "HEAD"),
          time: "2026-12-19T10:00:00.000Z",
          pending: true,
        }],
      }),
    );
    assertEquals(await service.draftOf("guide.adoc", enc(GUIDE)), "none");
    // The next save reconciles first; the file is clean, so it may start a draft.
    assertEquals(
      (await service.save("intro.adoc", await revisionOf(enc("= Intro\n")), "= Intro\n\nx\n")).ok,
      true,
    );
    assertEquals((await record()).map((e) => e.path), ["intro.adoc"]);
    assertEquals(await read(f, "guide.adoc"), GUIDE);
  }));
