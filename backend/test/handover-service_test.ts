// SUC-17, UC-15 (#135): the hand-over against a real `git` with a local bare remote, in Wiki mode
// (no drafts) and in Git mode (with the Draft Service in the same save queue).
import { assert, assertEquals } from "@std/assert";
import { GitCli } from "../src/adapters/git-cli.ts";
import { GitWorkingCopy } from "../src/adapters/git-working-copy.ts";
import { FileDraftStore } from "../src/adapters/file-draft-store.ts";
import { revisionOf } from "../src/domain/document-service.ts";
import { DraftService } from "../src/domain/draft-service.ts";
import {
  type HandoverRequest,
  type HandoverResult,
  HandoverService,
} from "../src/domain/handover.ts";
import { SaveQueue } from "../src/domain/save-queue.ts";
import type { PushResult, PushTarget } from "../src/domain/working-copy.ts";
import { createFixture, type Fixture } from "./git-fixture.ts";
import { PNG } from "./draft-fixture.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const rev = (s: string) => revisionOf(enc(s) as Uint8Array<ArrayBuffer>);
const TODAY = new Date(2026, 11, 19, 10, 0);
const BRANCH = "asciidoc-editor/handover/2026-12-19-index";

interface Setup {
  f: Fixture;
  home: string;
  wc: GitWorkingCopy;
  queue: SaveQueue;
  lines: string[];
  /** The commit whose index.adoc is "Alpha.\n", the version the writer started from. */
  start: string;
  wiki(options?: { commits?: number }): HandoverService;
  git(): { service: HandoverService; drafts: DraftService };
  /** HEAD, the index tree, the working-tree status and the remote's main. */
  clone(): string;
}

/** A writer who started from "Alpha." while a developer pushed "Alpha dev.". */
async function withSetup(
  fn: (s: Setup) => Promise<void>,
  push?: (real: () => Promise<PushResult>, f: Fixture) => Promise<PushResult>,
) {
  const f = await createFixture();
  const home = await Deno.realPath(await Deno.makeTempDir({ prefix: "aw-home-" }));
  const git = await GitCli.create("git", {
    PATH: Deno.env.get("PATH") ?? "",
    HOME: home,
    XDG_CONFIG_HOME: home,
  });
  try {
    Deno.writeTextFileSync(`${f.clone}/index.adoc`, "Alpha.\n");
    f.git(f.clone, "commit", "--quiet", "-am", "alpha");
    f.git(f.clone, "push", "--quiet");
    const start = f.git(f.clone, "rev-parse", "HEAD");
    developerPushes(f, "index.adoc", "Alpha dev.\n");
    const lines: string[] = [];
    const log = (l: string) => lines.push(l);
    const wc = push === undefined
      ? new GitWorkingCopy(git, f.clone, log)
      : new (class extends GitWorkingCopy {
        override push(commit: string, target: PushTarget): Promise<PushResult> {
          return push(() => super.push(commit, target), f);
        }
      })(git, f.clone, log);
    const queue = new SaveQueue();
    const recordPath = `${f.clone}/${
      f.git(f.clone, "rev-parse", "--git-path", "asciidoc-wysiwyg/drafts.json")
    }`;
    await fn({
      f,
      home,
      wc,
      queue,
      lines,
      start,
      wiki: (options = {}) =>
        new HandoverService(wc, queue, { mode: "wiki" }, log, () => TODAY, {
          commits: options.commits ?? 200,
          ms: 5000,
        }),
      git: () => {
        const drafts = new DraftService(
          wc,
          new FileDraftStore(recordPath),
          log,
          () => TODAY,
          queue,
        );
        return {
          drafts,
          service: new HandoverService(wc, queue, { mode: "git", drafts }, log, () => TODAY),
        };
      },
      clone: () =>
        [
          f.git(f.clone, "rev-parse", "HEAD"),
          f.git(f.clone, "write-tree"),
          f.git(f.clone, "status", "--porcelain"),
          f.git(f.remote, "rev-parse", "main"),
        ].join(" "),
    });
  } finally {
    await git.dispose();
    await f.cleanup();
    await Deno.remove(home, { recursive: true });
  }
}

function developerPushes(f: Fixture, path: string, text: string) {
  const other = `${f.dir}/dev-${crypto.randomUUID()}`;
  f.git(f.dir, "clone", "--quiet", f.remote, other);
  Deno.writeTextFileSync(`${other}/${path}`, text);
  f.git(other, "add", path);
  f.git(other, "-c", "user.name=Dev", "-c", "user.email=d@x", "commit", "--quiet", "-m", "dev");
  f.git(other, "push", "--quiet", "origin", "HEAD:main");
}

async function mine(extra: Partial<HandoverRequest> = {}): Promise<HandoverRequest> {
  return {
    path: "index.adoc",
    baseRevision: await rev("Alpha.\n"),
    content: "Alpha mine.\n",
    files: [],
    ...extra,
  };
}

function ok(result: HandoverResult) {
  assert(result.ok, JSON.stringify(result));
  return result;
}

Deno.test("UC-15, BR-51, BR-122: in Wiki mode the version goes to a new branch on the commit the writer started from", () =>
  withSetup(async (s) => {
    const before = s.clone();
    const result = ok(await s.wiki().handover(await mine()));
    assertEquals(
      { branch: result.branch, parentFound: result.parentFound, remote: result.remote },
      { branch: BRANCH, parentFound: true, remote: "a local folder" },
    );
    assertEquals(s.f.git(s.f.remote, "rev-parse", BRANCH), result.commit);
    assertEquals(s.f.git(s.f.remote, "rev-parse", `${BRANCH}~1`), s.start);
    // The commit shows the writer's change, not a revert of the developer's (UC-15).
    assertEquals(s.f.git(s.f.remote, "show", `${BRANCH}:index.adoc`), "Alpha mine.");
    assertEquals(
      s.f.git(s.f.remote, "diff", "--name-only", s.start, BRANCH),
      "index.adoc",
    );
    assertEquals(
      s.f.git(s.f.remote, "log", "-1", "--format=%s", BRANCH),
      "Writer's version of index.adoc",
    );
    // BR-122: main, HEAD, index and working tree as before; no local branch was made.
    assertEquals(s.clone(), before);
    assertEquals(
      s.f.git(s.f.clone, "for-each-ref", "--format=%(refname)", "refs/heads"),
      "refs/heads/main",
    );
    assert(s.lines.includes(`handover index.adoc: ${result.commit} to new branch ${BRANCH}`));
  }));

Deno.test("UC-15 2b, BR-52: without the starting version the branch starts from the tip", () =>
  withSetup(async (s) => {
    const tip = s.f.git(s.f.remote, "rev-parse", "main");
    const result = ok(await s.wiki({ commits: 1 }).handover(await mine()));
    assertEquals(result.parentFound, false);
    assertEquals(s.f.git(s.f.remote, "rev-parse", `${BRANCH}~1`), tip);
    assert(s.lines.some((l) => l.endsWith("(parent not found)")));
  }));

Deno.test("SUC-17 step 7: a taken name is tried as -2 and -3, then the hand-over is busy", () =>
  withSetup(async (s) => {
    const main = s.f.git(s.f.remote, "rev-parse", "main");
    s.f.git(s.f.remote, "branch", BRANCH, main);
    s.f.git(s.f.remote, "branch", `${BRANCH}-2`, main);
    const third = ok(await s.wiki().handover(await mine()));
    assertEquals(third.branch, `${BRANCH}-3`);
    // The taken branches stay as they were (BR-122).
    assertEquals(s.f.git(s.f.remote, "rev-parse", BRANCH), main);
    const before = s.clone();
    assertEquals(await s.wiki().handover(await mine({ content: "Other.\n" })), {
      ok: false,
      error: "BUSY",
      detail: "three branch names taken",
    });
    assertEquals(s.clone(), before);
  }));

Deno.test("UC-15 2a: an unreachable remote leaves everything as it was", () =>
  withSetup(async (s) => {
    const before = s.clone();
    Deno.renameSync(s.f.remote, `${s.f.remote}.gone`);
    assertEquals(await s.wiki().handover(await mine()), { ok: false, error: "REMOTE_UNREACHABLE" });
    Deno.renameSync(`${s.f.remote}.gone`, s.f.remote);
    assertEquals(s.clone(), before);
  }));

Deno.test("UC-15 2a, BR-130: a refused push answers the remote's reason", () =>
  withSetup(async (s) => {
    const hook = `${s.f.remote}/hooks/pre-receive`;
    await Deno.writeTextFile(hook, "#!/bin/sh\necho 'no new branches' >&2\nexit 1\n");
    await Deno.chmod(hook, 0o755);
    const result = await s.wiki().handover(await mine());
    assertEquals(result.ok ? "" : result.error, "REMOTE_REJECTED");
    assertEquals(result.ok ? "" : result.remoteReason, "pre-receive hook declined");
  }));

Deno.test("UC-14 5c, SUC-17 step 7: a lost answer counts when the remote's branch has the commit", () =>
  withSetup(
    async (s) => {
      const result = ok(await s.wiki().handover(await mine()));
      assertEquals(s.f.git(s.f.remote, "rev-parse", BRANCH), result.commit);
    },
    async (real) => (await real()).kind === "accepted" ? { kind: "unreachable" } : real(),
  ));

Deno.test("UC-14 5c: a lost answer whose branch is missing is unreachable", () =>
  withSetup(
    async (s) => {
      assertEquals(await s.wiki().handover(await mine()), {
        ok: false,
        error: "REMOTE_UNREACHABLE",
      });
    },
    () => Promise.resolve({ kind: "unreachable" }),
  ));

Deno.test("SUC-17 step 1, BR-76: a detached HEAD answers NO_BRANCH", () =>
  withSetup(async (s) => {
    s.f.git(s.f.clone, "checkout", "--quiet", "--detach");
    assertEquals(await s.wiki().handover(await mine()), { ok: false, error: "NO_BRANCH" });
  }));

Deno.test("SUC-17 step 1: the input is checked as a save checks it, before the queue", () =>
  withSetup(async (s) => {
    const service = s.wiki();
    assertEquals(await service.handover(await mine({ path: "../x.adoc" })), {
      ok: false,
      error: "INVALID_PATH",
    });
    assertEquals(await service.handover(await mine({ baseRevision: "x" })), {
      ok: false,
      error: "INVALID_REQUEST",
    });
    assertEquals(
      await service.handover(await mine({ files: [{ path: "images/a.txt", bytes: PNG }] })),
      { ok: false, error: "INVALID_REQUEST" },
    );
  }));

Deno.test("SUC-17 step 4, SUC-11: a new picture goes into the commit; a name the tip takes is refused", () =>
  withSetup(async (s) => {
    const picture = { path: "images/a.png", bytes: PNG };
    const content = "Alpha mine.\n\nimage::images/a.png[]\n";
    const result = ok(await s.wiki().handover(await mine({ content, files: [picture] })));
    assertEquals(
      s.f.git(s.f.remote, "diff", "--name-only", s.start, result.branch).split("\n"),
      ["images/a.png", "index.adoc"],
    );
    // BR-122: the picture is not written into the clone.
    assertEquals(await Deno.stat(`${s.f.clone}/images`).catch(() => null), null);
    // A developer adds another picture under the same name (other case).
    const other = `${s.f.dir}/dev2`;
    s.f.git(s.f.dir, "clone", "--quiet", s.f.remote, other);
    Deno.mkdirSync(`${other}/images`);
    Deno.writeFileSync(`${other}/images/B.png`, new Uint8Array([...PNG, 1]));
    s.f.git(other, "add", ".");
    s.f.git(other, "-c", "user.name=D", "-c", "user.email=d@x", "commit", "--quiet", "-m", "b");
    s.f.git(other, "push", "--quiet", "origin", "HEAD:main");
    const taken = { path: "images/b.png", bytes: PNG };
    assertEquals(await s.wiki().handover(await mine({ files: [taken] })), {
      ok: false,
      error: "NAME_TAKEN",
      path: "images/b.png",
    });
  }));

Deno.test("SUC-17 step 4: the same picture at the same path in the tip is no conflict", () =>
  withSetup(async (s) => {
    const other = `${s.f.dir}/dev2`;
    s.f.git(s.f.dir, "clone", "--quiet", s.f.remote, other);
    Deno.mkdirSync(`${other}/images`);
    Deno.writeFileSync(`${other}/images/a.png`, PNG);
    s.f.git(other, "add", ".");
    s.f.git(other, "-c", "user.name=D", "-c", "user.email=d@x", "commit", "--quiet", "-m", "a");
    s.f.git(other, "push", "--quiet", "origin", "HEAD:main");
    const result = ok(
      await s.wiki().handover(await mine({ files: [{ path: "images/a.png", bytes: PNG }] })),
    );
    // The parent lacks the picture, so the commit adds it.
    assertEquals(
      s.f.git(s.f.remote, "diff", "--name-only", s.start, result.branch).split("\n"),
      ["images/a.png", "index.adoc"],
    );
  }));

Deno.test("SUC-11: an ignored picture path is refused before anything is pushed", () =>
  withSetup(async (s) => {
    Deno.writeTextFileSync(`${s.f.clone}/.git/info/exclude`, "images/\n");
    assertEquals(
      await s.wiki().handover(await mine({ files: [{ path: "images/a.png", bytes: PNG }] })),
      { ok: false, error: "INVALID_FILE", path: "images/a.png", reason: "ignored" },
    );
    assertEquals(s.f.git(s.f.remote, "for-each-ref", "--format=%(refname)"), "refs/heads/main");
  }));

Deno.test("BR-52, T-029: the remote is named without credentials, also with an insteadOf rule", () =>
  withSetup(async (s) => {
    const secret = "https://writer:pa55word@git.example.invalid/team/docs.git";
    s.f.git(s.f.clone, "remote", "set-url", "origin", secret);
    await Deno.writeTextFile(
      `${s.home}/.gitconfig`,
      `[url "${s.f.remote}"]\n\tinsteadOf = ${secret}\n`,
    );
    const result = ok(await s.wiki().handover(await mine()));
    assertEquals(result.remote, "git.example.invalid/team/docs.git");
  }));

Deno.test("UC-15, BR-51, BR-123: in Git mode the branch starts from the draft's base and the draft ends", () =>
  withSetup(async (s) => {
    const { service, drafts } = s.git();
    // The clone is still at the writer's start; the developer's commit is only on the remote.
    assert((await drafts.save("index.adoc", await rev("Alpha.\n"), "Alpha mine.\n")).ok);
    const head = s.f.git(s.f.clone, "rev-parse", "HEAD");
    const result = ok(
      await service.handover(await mine({ baseRevision: await rev("Alpha mine.\n") })),
    );
    assertEquals(result.parentFound, true);
    assertEquals(s.f.git(s.f.remote, "rev-parse", `${result.branch}~1`), s.start);
    // BR-123: the file has the bytes of HEAD again, and the draft is gone.
    assertEquals(Deno.readTextFileSync(`${s.f.clone}/index.adoc`), "Alpha.\n");
    const list = await drafts.list();
    assert(list.ok);
    assertEquals(list.drafts, []);
    assertEquals(s.f.git(s.f.clone, "rev-parse", "HEAD"), head);
  }));

Deno.test("BR-123, BR-46: the draft ends while its file has the recorded bytes, also when the hand-over sent more", () =>
  withSetup(async (s) => {
    const { service, drafts } = s.git();
    assert((await drafts.save("index.adoc", await rev("Alpha.\n"), "Alpha mine.\n")).ok);
    // The writer typed on after the save, then merged at a publish: the text is newer than the file.
    ok(await service.handover(await mine({ content: "Alpha mine, merged.\n" })));
    assertEquals(Deno.readTextFileSync(`${s.f.clone}/index.adoc`), "Alpha.\n");
    const list = await drafts.list();
    assert(list.ok);
    assertEquals(list.drafts, []);
  }));

Deno.test("BR-46: a draft whose file someone changed outside the editor stays", () =>
  withSetup(async (s) => {
    const { service, drafts } = s.git();
    assert((await drafts.save("index.adoc", await rev("Alpha.\n"), "Alpha mine.\n")).ok);
    Deno.writeTextFileSync(`${s.f.clone}/index.adoc`, "Alpha outside.\n");
    ok(await service.handover(await mine({ content: "Alpha outside.\n" })));
    assertEquals(Deno.readTextFileSync(`${s.f.clone}/index.adoc`), "Alpha outside.\n");
    const list = await drafts.list();
    assert(list.ok);
    assertEquals(list.drafts.map((d) => d.path), ["index.adoc"]);
    assert(s.lines.some((l) => l.includes("draft of index.adoc kept")));
  }));

Deno.test("BR-51, BR-107: the pictures of the draft go with the hand-over and stay as entries", () =>
  withSetup(async (s) => {
    const { service, drafts } = s.git();
    const text = "Alpha mine.\n\nimage::images/a.png[]\n";
    const files = [{ path: "images/a.png", bytes: PNG }];
    assert((await drafts.save("index.adoc", await rev("Alpha.\n"), text, files)).ok);
    // The picture is stored; the editor sends only pictures no save has stored.
    const result = ok(await service.handover(await mine({ content: text })));
    const shown = s.f.git(s.f.remote, "ls-tree", "-r", "--name-only", result.branch);
    assertEquals(shown.split("\n").sort(), ["images/a.png", "index.adoc"]);
    const blob = s.f.git(s.f.remote, "rev-parse", `${result.branch}:images/a.png`);
    assertEquals(blob, s.f.git(s.f.clone, "hash-object", "--no-filters", "images/a.png"));
    const list = await drafts.list();
    assert(list.ok);
    assertEquals(list.drafts.map((d) => [d.path, d.unused]), [["images/a.png", true]]);
  }));

Deno.test("BR-46: a draft picture changed outside the editor is left out of the hand-over", () =>
  withSetup(async (s) => {
    const { service, drafts } = s.git();
    const text = "Alpha mine.\n\nimage::images/a.png[]\n";
    const files = [{ path: "images/a.png", bytes: PNG }];
    assert((await drafts.save("index.adoc", await rev("Alpha.\n"), text, files)).ok);
    Deno.writeFileSync(`${s.f.clone}/images/a.png`, new Uint8Array([...PNG, 0]));
    const result = ok(await service.handover(await mine({ content: text })));
    assertEquals(s.f.git(s.f.remote, "ls-tree", "-r", "--name-only", result.branch), "index.adoc");
    assert(s.lines.some((l) => l.includes("images/a.png left out, its file changed")));
  }));

Deno.test("UC-15 2b: a document the latest version no longer has is handed over as a new file", () =>
  withSetup(async (s) => {
    const other = `${s.f.dir}/delete`;
    s.f.git(s.f.dir, "clone", "--quiet", s.f.remote, other);
    s.f.git(other, "rm", "--quiet", "index.adoc");
    s.f.git(other, "-c", "user.name=D", "-c", "user.email=d@x", "commit", "--quiet", "-m", "rm");
    s.f.git(other, "push", "--quiet");
    const result = ok(await s.wiki().handover(await mine({ baseRevision: await rev("Never.\n") })));
    assertEquals(result.parentFound, false);
    assertEquals(s.f.git(s.f.remote, "show", `${result.branch}:index.adoc`), "Alpha mine.");
  }));

Deno.test("BR-123: a draft that cannot end still answers the hand-over", () =>
  withSetup(async (s) => {
    const { drafts } = s.git();
    assert((await drafts.save("index.adoc", await rev("Alpha.\n"), "Alpha mine.\n")).ok);
    const failing = {
      baseCommitOf: (p: string) => drafts.baseCommitOf(p),
      picturesFor: (p: string, b: Uint8Array) => drafts.picturesFor(p, b),
      endHandedOver: () => Promise.reject(new Error("disk full")),
    };
    const service = new HandoverService(s.wc, s.queue, { mode: "git", drafts: failing }, () => {});
    ok(await service.handover(await mine()));
  }));

Deno.test("ARCH-12: a hand-over that finds the shared queue full answers BUSY", () =>
  withSetup(async (s) => {
    const { service } = s.git();
    let release = () => {};
    const gate = new Promise<void>((r) => release = r);
    const waiting = Array.from({ length: 9 }, () => s.queue.run(() => gate));
    const result = await service.handover(await mine());
    assertEquals(result, { ok: false, error: "BUSY" });
    release();
    await Promise.all(waiting);
  }));

Deno.test("ARCH-12: the hand-over waits behind the saves of the same queue", () =>
  withSetup(async (s) => {
    const { service, drafts } = s.git();
    const order: string[] = [];
    const saved = drafts.save("index.adoc", await rev("Alpha.\n"), "Alpha mine.\n")
      .then(() => order.push("save"));
    const handed = service.handover(await mine()).then((r) => order.push(r.ok ? "handover" : "x"));
    await Promise.all([saved, handed]);
    assertEquals(order, ["save", "handover"]);
    // The hand-over found the draft the save had written, and ended it.
    assertEquals(Deno.readTextFileSync(`${s.f.clone}/index.adoc`), "Alpha.\n");
  }));

Deno.test("D-R3-7: a draft base the remote no longer has is not the parent", () =>
  withSetup(async (s) => {
    const { service, drafts } = s.git();
    assert((await drafts.save("index.adoc", await rev("Alpha.\n"), "Alpha mine.\n")).ok);
    // Someone rewrites main: the draft's base commit is no longer on it.
    const other = `${s.f.dir}/rewrite`;
    s.f.git(s.f.dir, "clone", "--quiet", s.f.remote, other);
    s.f.git(other, "reset", "--quiet", "--hard", `${s.start}~1`);
    Deno.writeTextFileSync(`${other}/index.adoc`, "Rewritten.\n");
    s.f.git(other, "-c", "user.name=D", "-c", "user.email=d@x", "commit", "--quiet", "-am", "r");
    s.f.git(other, "push", "--quiet", "--force", "origin", "HEAD:main");
    const result = ok(await service.handover(await mine()));
    assertEquals(result.parentFound, false);
    assertEquals(
      s.f.git(s.f.remote, "rev-parse", `${result.branch}~1`),
      s.f.git(s.f.remote, "rev-parse", "main"),
    );
  }));

Deno.test("UC-14 5c: a lost answer counts only if the remote's branch has this commit", () =>
  withSetup(
    async (s) => {
      assertEquals(await s.wiki().handover(await mine()), {
        ok: false,
        error: "REMOTE_UNREACHABLE",
      });
    },
    (_real, f) => {
      // Someone else's branch of the same name, made while the answer was lost.
      f.git(f.remote, "branch", BRANCH, "main");
      return Promise.resolve({ kind: "unreachable" });
    },
  ));
