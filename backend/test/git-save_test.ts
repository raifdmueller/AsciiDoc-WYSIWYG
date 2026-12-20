// SUC-04 against a real `git` with a local bare remote: the backend scenarios of save-wiki-mode.feature.
import { assert, assertEquals } from "@std/assert";
import { GitCli } from "../src/adapters/git-cli.ts";
import { GitWorkingCopy, redact } from "../src/adapters/git-working-copy.ts";
import { DocumentService, revisionOf } from "../src/domain/document-service.ts";
import type { PushResult, PushTarget } from "../src/domain/working-copy.ts";
import { createFixture, type Fixture } from "./git-fixture.ts";
import { prepareSave } from "./prepare-save.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const GUIDE = "= Guide\n\nOld text.\n";
const CHANGED = "= Guide\n\nNew text.\n";

interface Setup {
  f: Fixture;
  git: GitCli;
  wc: GitWorkingCopy;
  service: DocumentService;
  base: string;
  remoteHead(): string;
  log: string[];
  /** HOME of the backend's git: its `.gitconfig` is the trusted global configuration (BR-132). */
  home: string;
}

/** A clone with guide.adoc committed and pushed; git runs with an empty HOME, like a fresh machine. */
async function withSetup(
  fn: (s: Setup) => Promise<void>,
  options: {
    wc?: (git: GitCli, clone: string, log: (l: string) => void) => GitWorkingCopy;
    env?: Record<string, string>;
  } = {},
) {
  const f = await createFixture();
  const home = await Deno.makeTempDir({ prefix: "aw-home-" });
  const git = await GitCli.create("git", {
    PATH: Deno.env.get("PATH") ?? "",
    HOME: home,
    XDG_CONFIG_HOME: home,
    ...options.env,
  });
  try {
    await Deno.writeTextFile(`${f.clone}/guide.adoc`, GUIDE);
    f.git(f.clone, "add", "guide.adoc");
    f.git(f.clone, "commit", "--quiet", "-m", "add guide");
    f.git(f.clone, "push", "--quiet");
    const log: string[] = [];
    const make = options.wc ?? ((g, c, l) => new GitWorkingCopy(g, c, l));
    const wc = make(git, f.clone, (l) => log.push(l));
    await fn({
      f,
      git,
      wc,
      service: new DocumentService(wc),
      base: await revisionOf(enc(GUIDE)),
      remoteHead: () => f.git(f.remote, "rev-parse", "main"),
      log,
      home,
    });
  } finally {
    await git.dispose();
    await Deno.remove(home, { recursive: true });
    await f.cleanup();
  }
}

/** A developer's clone that pushes a change to the remote. */
async function developerPushes(f: Fixture, file: string, content: string) {
  const dev = `${f.dir}/developer`;
  try {
    await Deno.stat(dev);
    f.git(dev, "pull", "--quiet");
  } catch {
    f.git(f.dir, "clone", "--quiet", f.remote, dev);
  }
  await Deno.writeTextFile(`${dev}/${file}`, content);
  f.git(dev, "add", "--", file);
  f.git(dev, "commit", "--quiet", "-m", `developer changes ${file}`);
  f.git(dev, "push", "--quiet");
}

function unchanged(s: Setup, head: string) {
  assertEquals(s.f.git(s.f.clone, "rev-parse", "HEAD"), head);
  assertEquals(Deno.readTextFileSync(`${s.f.clone}/guide.adoc`), GUIDE);
  assertEquals(s.f.git(s.f.clone, "status", "--porcelain", "--", "guide.adoc"), "");
}

Deno.test("save-wiki-mode.feature: Save commits and pushes the change (backend)", () =>
  withSetup(async (s) => {
    const before = s.remoteHead();
    const r = await s.service.save("guide.adoc", s.base, CHANGED);
    assertEquals(r, { ok: true, revision: await revisionOf(enc(CHANGED)), unchanged: false });
    assertEquals(s.f.git(s.f.remote, "rev-list", "--count", `${before}..main`), "1");
    assertEquals(s.f.git(s.f.remote, "show", "--name-only", "--format=", "main"), "guide.adoc");
    assertEquals(
      s.f.git(s.f.remote, "log", "-1", "--format=%s|%an|%ae|%cn", "main"),
      "Update guide.adoc|Writer Test|writer@example.invalid|Writer Test",
    );
    assertEquals(Deno.readTextFileSync(`${s.f.clone}/guide.adoc`), CHANGED);
  }));

Deno.test("save-wiki-mode.feature: Repository hooks do not run", () =>
  withSetup(async (s) => {
    const marker = `${s.f.dir}/hook-ran`;
    for (const hook of ["pre-commit", "commit-msg", "post-commit", "pre-push"]) {
      const file = `${s.f.clone}/.git/hooks/${hook}`;
      await Deno.writeTextFile(file, `#!/bin/sh\ntouch "${marker}"\n`);
      await Deno.chmod(file, 0o755);
    }
    assert((await s.service.save("guide.adoc", s.base, CHANGED)).ok);
    assertEquals(await Deno.stat(marker).then(() => true, () => false), false);
  }));

Deno.test("save-wiki-mode.feature: A file name with pathspec characters commits only that file", () =>
  withSetup(async (s) => {
    for (const name of ["a.adoc", "b.adoc", "*.adoc"]) {
      await Deno.writeTextFile(`${s.f.clone}/${name}`, `${name}\n`);
    }
    s.f.git(s.f.clone, "add", "--", "a.adoc", "b.adoc", ":(literal)*.adoc");
    s.f.git(s.f.clone, "commit", "--quiet", "-m", "three files");
    s.f.git(s.f.clone, "push", "--quiet");
    await Deno.writeTextFile(`${s.f.clone}/a.adoc`, "dirty a\n");
    await Deno.writeTextFile(`${s.f.clone}/b.adoc`, "dirty b\n");
    const r = await s.service.save("*.adoc", await revisionOf(enc("*.adoc\n")), "changed star\n");
    assert(r.ok, JSON.stringify(r));
    assertEquals(s.f.git(s.f.remote, "show", "--name-only", "--format=", "main"), "*.adoc");
    assertEquals(Deno.readTextFileSync(`${s.f.clone}/a.adoc`), "dirty a\n");
  }));

Deno.test("save-wiki-mode.feature: Remote changes to other files are taken over silently (backend)", () =>
  withSetup(async (s) => {
    await developerPushes(s.f, "other.adoc", "Developer text.\n");
    assert((await s.service.save("guide.adoc", s.base, CHANGED)).ok);
    assertEquals(
      s.f.git(s.f.remote, "log", "-2", "--format=%s", "main"),
      "Update guide.adoc\ndeveloper changes other.adoc",
    );
  }));

Deno.test("save-wiki-mode.feature: Remote changes to the same document stop the save (backend)", () =>
  withSetup(async (s) => {
    const head = s.f.git(s.f.clone, "rev-parse", "HEAD");
    await developerPushes(s.f, "guide.adoc", "= Guide\n\nDeveloper text.\n");
    const r = await s.service.save("guide.adoc", s.base, CHANGED);
    assertEquals(r.ok ? "saved" : r.error, "CHANGED_BY_OTHERS");
    // SUC-04 in R1: the answer carries the developer's version for the merge.
    assertEquals(r.ok ? null : r.latest?.content, "= Guide\n\nDeveloper text.\n");
    // REQ-019: the working copy holds the developer's version and no commit of the writer.
    assertEquals(s.f.git(s.f.clone, "rev-parse", "HEAD"), s.f.git(s.f.remote, "rev-parse", "main"));
    assert(s.f.git(s.f.clone, "rev-parse", "HEAD") !== head);
    assertEquals(Deno.readTextFileSync(`${s.f.clone}/guide.adoc`), "= Guide\n\nDeveloper text.\n");
    assertEquals(s.f.git(s.f.clone, "status", "--porcelain"), "");
  }));

Deno.test("auto-merge.feature: A deleted document cannot be merged (backend)", () =>
  withSetup(async (s) => {
    const dev = `${s.f.dir}/developer`;
    s.f.git(s.f.dir, "clone", "--quiet", s.f.remote, dev);
    s.f.git(dev, "rm", "--quiet", "guide.adoc");
    s.f.git(dev, "commit", "--quiet", "-m", "developer deletes guide.adoc");
    s.f.git(dev, "push", "--quiet");
    const r = await s.service.save("guide.adoc", s.base, CHANGED);
    // A conflict without a latest version: the editor shows M-07 (REQ-073), never an internal error.
    assertEquals(r.ok ? "saved" : [r.error, r.latest], ["CHANGED_BY_OTHERS", undefined]);
    assertEquals(s.f.git(s.f.clone, "rev-parse", "HEAD"), s.remoteHead());
  }));

Deno.test("save-wiki-mode.feature: Changes on disk stop the save (backend)", () =>
  withSetup(async (s) => {
    await Deno.writeTextFile(`${s.f.clone}/guide.adoc`, "Someone else.\n");
    assertEquals(await s.service.save("guide.adoc", s.base, CHANGED), {
      ok: false,
      error: "CHANGED_ON_DISK",
    });
    assertEquals(Deno.readTextFileSync(`${s.f.clone}/guide.adoc`), "Someone else.\n");
  }));

/** Lets a developer push right before the backend's first push, so that push is rejected as outdated. */
class RacingWorkingCopy extends GitWorkingCopy {
  raced = false;
  results: PushResult[] = [];
  constructor(
    git: GitCli,
    clone: string,
    log: (l: string) => void,
    private readonly f: () => Fixture,
  ) {
    super(git, clone, log);
  }
  override async push(commit: string, target: PushTarget): Promise<PushResult> {
    if (!this.raced) {
      this.raced = true;
      await developerPushes(this.f(), "other.adoc", "Racing developer.\n");
    }
    const r = await super.push(commit, target);
    this.results.push(r);
    return r;
  }
}

Deno.test("save-wiki-mode.feature: A race with another push is retried once (backend)", async () => {
  let fixture!: Fixture;
  let racing!: RacingWorkingCopy;
  await withSetup(async (s) => {
    fixture = s.f;
    assert((await s.service.save("guide.adoc", s.base, CHANGED)).ok);
    assertEquals(racing.results, [{ kind: "moved" }, { kind: "accepted" }]);
    assertEquals(
      s.f.git(s.f.remote, "log", "-2", "--format=%s", "main"),
      "Update guide.adoc\ndeveloper changes other.adoc",
    );
  }, { wc: (g, c, l) => (racing = new RacingWorkingCopy(g, c, l, () => fixture)) });
});

Deno.test("save-wiki-mode.feature: The remote is not reachable (backend)", () =>
  withSetup(async (s) => {
    const head = s.f.git(s.f.clone, "rev-parse", "HEAD");
    s.f.git(s.f.clone, "remote", "set-url", "origin", `${s.f.dir}/gone.git`);
    assertEquals(await s.service.save("guide.adoc", s.base, CHANGED), {
      ok: false,
      error: "REMOTE_UNREACHABLE",
    });
    unchanged(s, head);
    assert(s.log.some((l) => l.startsWith("fetch failed")));
  }));

Deno.test("SPEC-10: a hanging remote counts as unreachable after the timeout", async () => {
  await withSetup(async (s) => {
    const ssh = `${s.f.dir}/hanging-ssh`;
    await Deno.writeTextFile(ssh, "#!/bin/sh\nsleep 30\n");
    await Deno.chmod(ssh, 0o755);
    // Only the trusted global configuration may name a program (BR-132); the clone's is refused.
    await Deno.writeTextFile(`${s.home}/.gitconfig`, `[core]\n\tsshCommand = ${ssh}\n`);
    s.f.git(
      s.f.clone,
      "remote",
      "set-url",
      "origin",
      "ssh://writer:secret@example.invalid/docs.git",
    );
    const started = Date.now();
    assertEquals(await s.service.save("guide.adoc", s.base, CHANGED), {
      ok: false,
      error: "REMOTE_UNREACHABLE",
    });
    assert(Date.now() - started < 5000);
    assertEquals(s.log, ["fetch failed: timed out"]);
  }, { wc: (g, c, l) => new GitWorkingCopy(g, c, l, 300) });
});

Deno.test("save-wiki-mode.feature: Two saves arriving together run one after the other (backend)", () =>
  withSetup(async (s) => {
    const [first, second] = await Promise.all([
      s.service.save("guide.adoc", s.base, CHANGED),
      s.service.save("guide.adoc", s.base, "= Guide\n\nSecond window.\n"),
    ]);
    assert(first.ok);
    assertEquals(second.ok ? "saved" : second.error, "CHANGED_ON_DISK");
  }));

Deno.test("save-wiki-mode.feature: The remote refuses the change (backend)", () =>
  withSetup(async (s) => {
    const head = s.f.git(s.f.clone, "rev-parse", "HEAD");
    const hook = `${s.f.remote}/hooks/pre-receive`;
    await Deno.writeTextFile(hook, "#!/bin/sh\necho 'branch is protected' >&2\nexit 1\n");
    await Deno.chmod(hook, 0o755);
    await Deno.writeTextFile(`${s.f.clone}/index.adoc`, "Developer's unsaved work.\n");
    assertEquals(await s.service.save("guide.adoc", s.base, CHANGED), {
      ok: false,
      error: "REMOTE_REJECTED",
    });
    unchanged(s, head);
    // ARCH-08: the restore touches only the document; other uncommitted work survives.
    assertEquals(Deno.readTextFileSync(`${s.f.clone}/index.adoc`), "Developer's unsaved work.\n");
  }));

Deno.test("save-wiki-mode.feature: Unshared local commits block the save (backend)", () =>
  withSetup(async (s) => {
    s.f.git(s.f.clone, "commit", "--quiet", "--allow-empty", "-m", "local only");
    const remote = s.remoteHead();
    assertEquals(await s.service.save("guide.adoc", s.base, CHANGED), {
      ok: false,
      error: "WORKING_COPY_NOT_READY",
    });
    assertEquals(s.remoteHead(), remote);
  }));

Deno.test("save-wiki-mode.feature: Uncommitted changes in the document block the save (backend)", () =>
  withSetup(async (s) => {
    await Deno.writeTextFile(`${s.f.clone}/guide.adoc`, "Uncommitted.\n");
    const base = await revisionOf(enc("Uncommitted.\n"));
    assertEquals(await s.service.save("guide.adoc", base, CHANGED), {
      ok: false,
      error: "WORKING_COPY_NOT_READY",
    });
  }));

Deno.test("SPEC-21: an untracked document blocks the save", () =>
  withSetup(async (s) => {
    await Deno.writeTextFile(`${s.f.clone}/new.adoc`, "New.\n");
    const base = await revisionOf(enc("New.\n"));
    assertEquals(await s.service.save("new.adoc", base, "Changed.\n"), {
      ok: false,
      error: "WORKING_COPY_NOT_READY",
    });
  }));

Deno.test("SPEC-21: a document that is gone counts as untracked, never as clean", () =>
  withSetup(async (s) => {
    await Deno.remove(`${s.f.clone}/guide.adoc`);
    assertEquals(await s.wc.documentStatus("guide.adoc"), "untracked");
  }));

Deno.test("save-wiki-mode.feature: Repeating a save that already went through (backend)", () =>
  withSetup(async (s) => {
    const before = s.remoteHead();
    assert((await s.service.save("guide.adoc", s.base, CHANGED)).ok);
    const again = await s.service.save("guide.adoc", s.base, CHANGED);
    assertEquals(again, { ok: true, revision: await revisionOf(enc(CHANGED)), unchanged: true });
    assertEquals(s.f.git(s.f.remote, "rev-list", "--count", `${before}..main`), "1");
  }));

Deno.test("SUC-04: a working copy without a commit identity is not ready and stays unchanged", () =>
  withSetup(async (s) => {
    const head = s.f.git(s.f.clone, "rev-parse", "HEAD");
    s.f.git(s.f.clone, "config", "--unset", "user.name");
    s.f.git(s.f.clone, "config", "--unset", "user.email");
    s.f.git(s.f.clone, "config", "user.useConfigOnly", "true");
    assertEquals(await s.service.save("guide.adoc", s.base, CHANGED), {
      ok: false,
      error: "WORKING_COPY_NOT_READY",
      detail: "no-identity",
    });
    unchanged(s, head);
  }));

Deno.test("SEC-07: credentials in URLs are redacted before logging", () => {
  assertEquals(
    redact("fatal: unable to access 'https://user:ghp_secret@github.com/x.git/': 403"),
    "fatal: unable to access 'https://***@github.com/x.git/': 403",
  );
  assertEquals(redact("ssh://writer:secret@host/x"), "ssh://***@host/x");
});

Deno.test("OWASP review F-3: everything up to the last @ of a URL is hidden", () => {
  assertEquals(redact("https://user:p@ss@github.com/x"), "https://***@github.com/x");
  assertEquals(redact("https://user:pa/ss@host/x"), "https://***@host/x");
  assertEquals(
    redact("see https://host/x and ssh://a:b@c/d"),
    "see https://host/x and ssh://***@c/d",
  );
});

/** Prepares the change of guide.adoc; asserts that it was prepared. */
async function prepared(s: Setup) {
  const commit = await prepareSave(s.wc, "guide.adoc", enc(CHANGED), "Update guide.adoc");
  assert(commit.kind === "prepared", commit.kind);
  return commit;
}

Deno.test("ADR-012, BR-42: prepare builds the commit without touching working tree, index or branch", () =>
  withSetup(async (s) => {
    const head = s.f.git(s.f.clone, "rev-parse", "HEAD");
    const commit = await prepared(s);
    unchanged(s, head);
    assertEquals(commit.parent, head);
    assertEquals(s.f.git(s.f.clone, "status", "--porcelain"), "");
    assertEquals(s.f.git(s.f.clone, "show", `${commit.commit}:guide.adoc`) + "\n", CHANGED);
    assertEquals(s.f.git(s.f.clone, "rev-parse", `${commit.commit}^`), head);
    assertEquals(
      s.f.git(s.f.clone, "log", "-1", "--format=%B", commit.commit),
      "Update guide.adoc",
    );
    // The commit changes only the document.
    assertEquals(
      s.f.git(s.f.clone, "diff-tree", "--no-commit-id", "--name-only", "-r", commit.commit),
      "guide.adoc",
    );
  }));

Deno.test("Fagan F-02, SUC-11: adopt never moves the branch over a commit made meanwhile", () =>
  withSetup(async (s) => {
    const commit = await prepared(s);
    await Deno.writeTextFile(`${s.f.clone}/mine.txt`, "colleague\n");
    s.f.git(s.f.clone, "add", "mine.txt");
    s.f.git(s.f.clone, "commit", "--quiet", "-m", "colleague local commit");
    const colleague = s.f.git(s.f.clone, "rev-parse", "HEAD");
    assertEquals(
      await s.wc.adopt("guide.adoc", commit.commit, commit.parent, enc(GUIDE), enc(CHANGED)),
      false,
    );
    assertEquals(s.f.git(s.f.clone, "rev-parse", "HEAD"), colleague);
    assertEquals(Deno.readTextFileSync(`${s.f.clone}/guide.adoc`), GUIDE);
  }));

Deno.test("SUC-11: adopt leaves a document changed after the disk check untouched", () =>
  withSetup(async (s) => {
    const head = s.f.git(s.f.clone, "rev-parse", "HEAD");
    const commit = await prepared(s);
    await Deno.writeTextFile(`${s.f.clone}/guide.adoc`, "= Guide\n\nHand edit.\n");
    assertEquals(
      await s.wc.adopt("guide.adoc", commit.commit, commit.parent, enc(GUIDE), enc(CHANGED)),
      false,
    );
    assertEquals(s.f.git(s.f.clone, "rev-parse", "HEAD"), head);
    assertEquals(Deno.readTextFileSync(`${s.f.clone}/guide.adoc`), "= Guide\n\nHand edit.\n");
  }));

Deno.test("ADR-012: an adoption that fails halfway is undone", () =>
  withSetup(async (s) => {
    const head = s.f.git(s.f.clone, "rev-parse", "HEAD");
    const commit = await prepared(s);
    // A Git process of the user holds the index lock.
    await Deno.writeTextFile(`${s.f.clone}/.git/index.lock`, "");
    let failed = false;
    await s.wc.adopt("guide.adoc", commit.commit, commit.parent, enc(GUIDE), enc(CHANGED))
      .catch(() => (failed = true));
    assert(failed);
    await Deno.remove(`${s.f.clone}/.git/index.lock`);
    unchanged(s, head);
  }));

Deno.test("Fagan F-02: push sends the named commit even if HEAD moved on", () =>
  withSetup(async (s) => {
    const commit = await prepared(s);
    s.f.git(s.f.clone, "commit", "--quiet", "--allow-empty", "-m", "colleague local commit");
    assertEquals(await s.wc.push(commit.commit, { kind: "upstream" }), { kind: "accepted" });
    assertEquals(s.remoteHead(), commit.commit);
  }));

Deno.test("Fagan F-06: adopt replaces the document atomically and keeps its mode", () =>
  withSetup(async (s) => {
    if (Deno.build.os !== "windows") await Deno.chmod(`${s.f.clone}/guide.adoc`, 0o640);
    s.f.git(s.f.clone, "config", "core.fileMode", "false");
    const commit = await prepared(s);
    assert(await s.wc.adopt("guide.adoc", commit.commit, commit.parent, enc(GUIDE), enc(CHANGED)));
    assertEquals(await Deno.readTextFile(`${s.f.clone}/guide.adoc`), CHANGED);
    assertEquals(s.f.git(s.f.clone, "rev-parse", "HEAD"), commit.commit);
    assertEquals(s.f.git(s.f.clone, "status", "--porcelain"), "");
    if (Deno.build.os !== "windows") {
      assertEquals((await Deno.stat(`${s.f.clone}/guide.adoc`)).mode! & 0o777, 0o640);
    }
    const left = [...Deno.readDirSync(s.f.clone)].filter((e) => e.name.endsWith(".tmp"));
    assertEquals(left, []);
  }));

Deno.test("OWASP review F-2: local git commands time out too", async () => {
  const git = await GitCli.create("git", { PATH: Deno.env.get("PATH") ?? "" }, 300);
  try {
    const started = Date.now();
    // Waits for input that never comes.
    const r = await git.run(Deno.cwd(), ["hash-object", "--stdin"]);
    assert(r.timedOut);
    assert(Date.now() - started < 5_000);
  } finally {
    await git.dispose();
  }
});

Deno.test("Fagan F-04: an HTTP transport helper gives up by itself when the remote stalls", () =>
  withSetup(async (s) => {
    const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
    const closed = new Promise<void>((resolve) => {
      (async () => {
        for await (const conn of listener) {
          const buf = new Uint8Array(65536);
          try {
            while ((await conn.read(buf)) !== null) { /* stall: never answer */ }
          } catch { /* reset */ }
          resolve();
        }
      })();
    });
    s.f.git(
      s.f.clone,
      "remote",
      "set-url",
      "origin",
      `http://127.0.0.1:${(listener.addr as Deno.NetAddr).port}/x`,
    );
    const wc = new GitWorkingCopy(s.git, s.f.clone, () => {}, 1000);
    assertEquals(await wc.fetch(), "unreachable");
    // The killed git's helper closes its connection within the stall limit, not never.
    const limit = new Promise<string>((r) => setTimeout(() => r("still open"), 5_000));
    assertEquals(await Promise.race([closed.then(() => "closed"), limit]), "closed");
    listener.close();
  }, { env: { NO_PROXY: "*", no_proxy: "*" } }));

/** A GitCli that runs `hook` right before or after each git command named `command`. */
function hooked(
  git: GitCli,
  command: string,
  when: "before" | "after",
  hook: () => Promise<void>,
): GitCli {
  return new Proxy(git, {
    get(target, prop, receiver) {
      if (prop !== "run") return Reflect.get(target, prop, receiver);
      return async (...args: Parameters<GitCli["run"]>) => {
        const named = args[1][0] === command;
        if (named && when === "before") await hook();
        const result = await target.run(...args);
        if (named && when === "after") await hook();
        return result;
      };
    },
  });
}

const HAND_EDIT = "= Guide\n\nHand edit while saving.\n";

Deno.test("ATAM A-06, Fagan F-02: a hand edit right after the branch moved is not overwritten", () => {
  let clone = "";
  return withSetup(async (s) => {
    clone = s.f.clone;
    const commit = await prepared(s);
    assertEquals(
      await s.wc.adopt("guide.adoc", commit.commit, commit.parent, enc(GUIDE), enc(CHANGED)),
      false,
    );
    assertEquals(Deno.readTextFileSync(`${s.f.clone}/guide.adoc`), HAND_EDIT);
    // The branch holds the save; the hand edit shows as a change on top of it, nothing staged.
    assertEquals(s.f.git(s.f.clone, "rev-parse", "HEAD"), commit.commit);
    assertEquals(s.f.git(s.f.clone, "diff", "--cached", "--name-only"), "");
    assertEquals(s.f.git(s.f.clone, "status", "--porcelain", "--", "guide.adoc"), "M guide.adoc");
  }, {
    wc: (g, c, l) =>
      new GitWorkingCopy(
        hooked(
          g,
          "update-ref",
          "after",
          () => Deno.writeTextFile(`${clone}/guide.adoc`, HAND_EDIT),
        ),
        c,
        l,
      ),
  });
});

Deno.test("OWASP S-01, T-027: after a hand edit while the branch moved, the new pictures are still adopted", () => {
  let clone = "";
  const png = new Uint8Array([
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
    1,
    2,
    3,
  ]);
  const files = [{ path: "images/new.png", bytes: png }];
  return withSetup(async (s) => {
    clone = s.f.clone;
    const commit = await prepareSave(s.wc, "guide.adoc", enc(CHANGED), "Update guide.adoc", files);
    assert(commit.kind === "prepared", commit.kind);
    assertEquals(
      await s.wc.adopt("guide.adoc", commit.commit, commit.parent, enc(GUIDE), enc(CHANGED), files),
      false,
    );
    // HEAD holds the picture, so the working tree and the index must hold it too; otherwise the
    // user's next commit deletes it.
    assertEquals(s.f.git(s.f.clone, "rev-parse", "HEAD"), commit.commit);
    assertEquals(await Deno.readFile(`${s.f.clone}/images/new.png`), png);
    assertEquals(s.f.git(s.f.clone, "status", "--porcelain"), "M guide.adoc");
  }, {
    wc: (g, c, l) =>
      new GitWorkingCopy(
        hooked(
          g,
          "update-ref",
          "after",
          () => Deno.writeTextFile(`${clone}/guide.adoc`, HAND_EDIT),
        ),
        c,
        l,
      ),
  });
});

Deno.test("ATAM A-06, Fagan F-02: undoing a failed adoption keeps a hand edit made meanwhile", () => {
  let clone = "";
  let armed = false;
  return withSetup(async (s) => {
    clone = s.f.clone;
    const head = s.f.git(s.f.clone, "rev-parse", "HEAD");
    const commit = await prepared(s);
    armed = true;
    let failed = false;
    await s.wc.adopt("guide.adoc", commit.commit, commit.parent, enc(GUIDE), enc(CHANGED))
      .catch(() => (failed = true));
    assert(failed);
    await Deno.remove(`${s.f.clone}/.git/index.lock`);
    assertEquals(s.f.git(s.f.clone, "rev-parse", "HEAD"), head);
    assertEquals(Deno.readTextFileSync(`${s.f.clone}/guide.adoc`), HAND_EDIT);
  }, {
    // After the write, the writer's editor saves, and a Git process of the user holds the index.
    wc: (g, c, l) =>
      new GitWorkingCopy(
        hooked(g, "update-index", "before", async () => {
          if (!armed) return;
          armed = false;
          await Deno.writeTextFile(`${clone}/guide.adoc`, HAND_EDIT);
          await Deno.writeTextFile(`${clone}/.git/index.lock`, "");
        }),
        c,
        l,
      ),
  });
});
