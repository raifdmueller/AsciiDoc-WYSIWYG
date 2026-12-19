// REQ-130, QS-25, BR-42 (#74): the commit built off the working tree behaves as `git commit` for
// identity, message encoding and signing, and a failed or interrupted save leaves nothing behind.
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { execFileSync } from "node:child_process";
import { GitCli } from "../src/adapters/git-cli.ts";
import { GitWorkingCopy } from "../src/adapters/git-working-copy.ts";
import { DocumentService, revisionOf } from "../src/domain/document-service.ts";
import { createFixture, type Fixture } from "./git-fixture.ts";
import { prepareSave } from "./prepare-save.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const GUIDE = "= Guide\n\nOld text.\n";
const CHANGED = "= Guide\n\nNew text.\n";

interface Setup {
  f: Fixture;
  wc: GitWorkingCopy;
  service: DocumentService;
  base: string;
  log: string[];
}

/** A clone with guide.adoc pushed; `env` reaches git, as the backend's environment would. */
async function withSetup(
  fn: (s: Setup) => Promise<void>,
  env: Record<string, string> = {},
  wc = (git: GitCli, clone: string, log: (l: string) => void) =>
    new GitWorkingCopy(git, clone, log),
) {
  const f = await createFixture();
  const home = await Deno.makeTempDir({ prefix: "aw-home-" });
  const git = await GitCli.create("git", {
    PATH: Deno.env.get("PATH") ?? "",
    HOME: home,
    XDG_CONFIG_HOME: home,
    ...env,
  });
  try {
    await Deno.writeTextFile(`${f.clone}/guide.adoc`, GUIDE);
    f.git(f.clone, "add", "guide.adoc");
    f.git(f.clone, "commit", "--quiet", "-m", "add guide");
    f.git(f.clone, "push", "--quiet");
    const log: string[] = [];
    const workingCopy = wc(git, f.clone, (l) => log.push(l));
    await fn({
      f,
      wc: workingCopy,
      service: new DocumentService(workingCopy),
      base: await revisionOf(enc(GUIDE)),
      log,
    });
  } finally {
    await git.dispose();
    await Deno.remove(home, { recursive: true });
    await f.cleanup();
  }
}

/** The headers of a commit object, without tree, parent, author and committer lines. */
const headers = (f: Fixture, commit: string) =>
  f.git(f.clone, "cat-file", "commit", commit).split("\n\n")[0].split("\n")
    .filter((l) => !/^(tree|parent|author|committer) /.test(l));

/** Everything git shows of a working copy's state: branch, index, working tree. */
function state(f: Fixture) {
  return {
    head: f.git(f.clone, "rev-parse", "HEAD"),
    status: f.git(f.clone, "status", "--porcelain", "--untracked-files=all"),
    index: f.git(f.clone, "ls-files", "--stage"),
    guide: Deno.readTextFileSync(`${f.clone}/guide.adoc`),
  };
}

Deno.test("REQ-130: the message encoding is the one git commit writes", () =>
  withSetup(async (s) => {
    s.f.git(s.f.clone, "config", "i18n.commitEncoding", "ISO-8859-1");
    const commit = await prepareSave(s.wc, "guide.adoc", enc(CHANGED), "Update guide.adoc");
    assert(commit.kind === "prepared");
    // The same change committed by git itself, in a throwaway branch.
    s.f.git(s.f.clone, "switch", "--quiet", "-c", "reference");
    await Deno.writeTextFile(`${s.f.clone}/guide.adoc`, CHANGED);
    s.f.git(s.f.clone, "commit", "--quiet", "-am", "Update guide.adoc");
    const reference = s.f.git(s.f.clone, "rev-parse", "HEAD");
    assertEquals(headers(s.f, commit.commit), headers(s.f, reference));
    assertEquals(headers(s.f, commit.commit), ["encoding ISO-8859-1"]);
    assertEquals(
      s.f.git(s.f.clone, "rev-parse", `${commit.commit}^{tree}`),
      s.f.git(s.f.clone, "rev-parse", `${reference}^{tree}`),
    );
  }));

Deno.test("REQ-130: the document is stored with the attributes of its path, as git add would", () =>
  withSetup(async (s) => {
    await Deno.writeTextFile(`${s.f.clone}/.gitattributes`, "*.adoc text eol=lf\n");
    s.f.git(s.f.clone, "add", ".gitattributes");
    s.f.git(s.f.clone, "commit", "--quiet", "-m", "attributes");
    s.f.git(s.f.clone, "push", "--quiet");
    const crlf = CHANGED.replaceAll("\n", "\r\n");
    const commit = await prepareSave(s.wc, "guide.adoc", enc(crlf), "Update guide.adoc");
    assert(commit.kind === "prepared");
    // In the repository the line ends are normalized, exactly as `git add` stores them.
    assertEquals(
      s.f.git(s.f.clone, "cat-file", "blob", `${commit.commit}:guide.adoc`) + "\n",
      CHANGED,
    );
  }));

/** #87: commits `.gitattributes` with `rule` in the clone and pushes it. */
function withAttributes(s: { f: Fixture }, rule: string) {
  Deno.writeTextFileSync(`${s.f.clone}/.gitattributes`, `${rule}\n`);
  s.f.git(s.f.clone, "add", ".gitattributes");
  s.f.git(s.f.clone, "commit", "--quiet", "-m", "attributes");
  s.f.git(s.f.clone, "push", "--quiet");
}

Deno.test("#87, T-013: a save whose text an attribute would change is refused", () =>
  withSetup(async (s) => {
    withAttributes(s, "*.adoc ident");
    const text = "= Guide\n\nVersion $Id: 1234 $ of the guide.\n";
    const commit = await prepareSave(s.wc, "guide.adoc", enc(text), "Update guide.adoc");
    assertEquals(commit.kind, "filtered");
    assertEquals(s.f.git(s.f.clone, "status", "--porcelain"), "");
  }));

Deno.test("#87: an attribute that leaves the text as it is does not refuse the save", () =>
  withSetup(async (s) => {
    withAttributes(s, "*.adoc ident");
    const commit = await prepareSave(s.wc, "guide.adoc", enc(CHANGED), "Update guide.adoc");
    assertEquals(commit.kind, "prepared");
  }));

Deno.test("#87: a working-tree encoding the text cannot pass is refused, not an error", () =>
  withSetup(async (s) => {
    withAttributes(s, "*.adoc working-tree-encoding=UTF-16");
    const commit = await prepareSave(s.wc, "guide.adoc", enc(CHANGED), "Update guide.adoc");
    assertEquals(commit.kind, "filtered");
  }));

/** A GnuPG home with one signing key without passphrase; null if gpg is not installed. */
async function gpgHome(): Promise<{ home: string; key: string } | null> {
  const home = await Deno.makeTempDir({ prefix: "aw-gpg-" });
  try {
    execFileSync("gpg", [
      "--batch",
      "--homedir",
      home,
      "--passphrase",
      "",
      "--quick-gen-key",
      "Writer Test <writer@example.invalid>",
      "ed25519",
      "sign",
      "never",
    ], { stdio: "ignore" });
  } catch {
    await Deno.remove(home, { recursive: true }).catch(() => {});
    return null;
  }
  const listing = execFileSync("gpg", ["--homedir", home, "--with-colons", "--list-keys"], {
    encoding: "utf8",
  });
  const key = /^fpr:+([0-9A-F]+):/m.exec(listing)![1];
  return { home, key };
}

Deno.test("REQ-130: commit.gpgSign signs the commit as git commit does, without a terminal", async () => {
  const gpg = await gpgHome();
  if (gpg === null) {
    console.warn("gpg not installed: signing not tested here");
    return;
  }
  try {
    await withSetup(async (s) => {
      s.f.git(s.f.clone, "config", "commit.gpgSign", "true");
      s.f.git(s.f.clone, "config", "user.signingKey", gpg.key);
      const result = await s.service.save("guide.adoc", s.base, CHANGED);
      assert(result.ok && result.adopted === undefined, JSON.stringify(result));
      const head = s.f.git(s.f.clone, "rev-parse", "HEAD");
      assertStringIncludes(s.f.git(s.f.clone, "cat-file", "commit", head), "gpgsig ");
      const verified = execFileSync("git", ["verify-commit", "--raw", head], {
        cwd: s.f.clone,
        env: { ...Deno.env.toObject(), GNUPGHOME: gpg.home },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      assertEquals(verified, "");
    }, { GNUPGHOME: gpg.home });
  } finally {
    execFileSync("gpgconf", ["--homedir", gpg.home, "--kill", "all"], { stdio: "ignore" });
    await Deno.remove(gpg.home, { recursive: true }).catch(() => {});
  }
});

Deno.test("REQ-130, BR-42: a signing failure is a setup problem and leaves everything as it was", () =>
  withSetup(async (s) => {
    s.f.git(s.f.clone, "config", "commit.gpgSign", "true");
    s.f.git(s.f.clone, "config", "user.signingKey", "0000000000000000DEADBEEF");
    const before = state(s.f);
    const remote = s.f.git(s.f.remote, "rev-parse", "main");
    assertEquals(await s.service.save("guide.adoc", s.base, CHANGED), {
      ok: false,
      error: "WORKING_COPY_NOT_READY",
      detail: "signing-failed",
    });
    assertEquals(state(s.f), before);
    assertEquals(s.f.git(s.f.remote, "rev-parse", "main"), remote);
    assert(s.log.some((l) => l.startsWith("signing failed:")), s.log.join("\n"));
  }));

Deno.test("QS-25, BR-42: a refused push leaves branch, index and working tree as they were", () =>
  withSetup(async (s) => {
    const hook = `${s.f.remote}/hooks/pre-receive`;
    await Deno.writeTextFile(hook, "#!/bin/sh\necho 'branch is protected' >&2\nexit 1\n");
    await Deno.chmod(hook, 0o755);
    await Deno.writeTextFile(`${s.f.clone}/index.adoc`, "Developer's unsaved work.\n");
    s.f.git(s.f.clone, "add", "index.adoc");
    const before = state(s.f);
    assertEquals(await s.service.save("guide.adoc", s.base, CHANGED), {
      ok: false,
      error: "REMOTE_REJECTED",
    });
    assertEquals(state(s.f), before);
  }));

/** A working copy whose backend dies after the push while `killed` is set: adopt never runs. */
class Killable extends GitWorkingCopy {
  killed = true;
  override adopt(...args: Parameters<GitWorkingCopy["adopt"]>): Promise<boolean> {
    return this.killed ? Promise.reject(new Error("killed")) : super.adopt(...args);
  }
}

Deno.test("QS-25: after a save stopped between push and adopt, the next save fast-forwards", async () => {
  let wc: Killable | null = null;
  await withSetup(
    async (s) => {
      await Deno.writeTextFile(`${s.f.clone}/notes.txt`, "The writer's own file.\n");
      const first = await s.service.save("guide.adoc", s.base, CHANGED);
      assert(first.ok && first.adopted === false);
      const remote = s.f.git(s.f.remote, "rev-parse", "main");
      assertEquals(state(s.f).guide, GUIDE);
      wc!.killed = false;
      // The editor saves again; the working copy catches up as for a change of others.
      const second = await s.service.save("guide.adoc", s.base, "= Guide\n\nNewer text.\n");
      assertEquals(second.ok ? "saved" : second.error, "CHANGED_BY_OTHERS");
      assertEquals(s.f.git(s.f.clone, "rev-parse", "HEAD"), remote);
      assertEquals(state(s.f).guide, CHANGED);
      assertEquals(Deno.readTextFileSync(`${s.f.clone}/notes.txt`), "The writer's own file.\n");
      assertEquals(s.f.git(s.f.clone, "status", "--porcelain"), "?? notes.txt");
    },
    {},
    (git, clone, log) => (wc = new Killable(git, clone, log)),
  );
});

Deno.test("Fagan F-01, SUC-11: after a save that was not adopted, the next save builds on it", async () => {
  let wc: Killable | null = null;
  await withSetup(
    async (s) => {
      const first = await s.service.save("guide.adoc", s.base, CHANGED);
      assert(first.ok && first.adopted === false);
      wc!.killed = false;
      // The editor took the save as done: its base is the saved revision, the working copy lags.
      const newer = "= Guide\n\nNewer text.\n";
      const second = await s.service.save("guide.adoc", first.revision, newer);
      assert(second.ok, JSON.stringify(second));
      assertEquals(s.f.git(s.f.remote, "show", "main:guide.adoc") + "\n", newer);
      assertEquals(state(s.f).guide, newer);
      // Saving the saved text again is no conflict either (BR-12).
      const again = await s.service.save("guide.adoc", second.revision, newer);
      assertEquals(again.ok && again.unchanged, true);
    },
    {},
    (git, clone, log) => (wc = new Killable(git, clone, log)),
  );
});
