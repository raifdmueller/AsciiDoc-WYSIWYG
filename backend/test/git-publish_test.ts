// SUC-16 against a real `git` with a local bare remote: the Working Copy operations of a publish.
import { assert, assertEquals } from "@std/assert";
import { GitCli } from "../src/adapters/git-cli.ts";
import { GitWorkingCopy } from "../src/adapters/git-working-copy.ts";
import type { Change } from "../src/domain/working-copy.ts";
import { createFixture, type Fixture } from "./git-fixture.ts";
import { PNG } from "./draft-fixture.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const GUIDE = "= Guide\n\nOld text.\n";
const DRAFT = "= Guide\n\nThe writer's text.\n";

/** A clone with guide.adoc, other.adoc and notes.txt pushed. */
async function withClone(
  fn: (f: Fixture, wc: GitWorkingCopy, git: GitCli) => Promise<void>,
) {
  const f = await createFixture();
  const home = await Deno.makeTempDir({ prefix: "aw-home-" });
  try {
    await Deno.writeTextFile(`${f.clone}/guide.adoc`, GUIDE);
    await Deno.writeTextFile(`${f.clone}/other.adoc`, "= Other\n");
    await Deno.writeTextFile(`${f.clone}/notes.txt`, "notes\n");
    f.git(f.clone, "add", ".");
    f.git(f.clone, "commit", "--quiet", "-m", "docs");
    f.git(f.clone, "push", "--quiet");
    const git = await GitCli.create("git", {
      PATH: Deno.env.get("PATH") ?? "",
      HOME: home,
      XDG_CONFIG_HOME: home,
    });
    await fn(f, new GitWorkingCopy(git, f.clone, () => {}), git);
  } finally {
    await f.cleanup();
    await Deno.remove(home, { recursive: true });
  }
}

/** Another clone changes `path` and pushes. */
function developerPushes(f: Fixture, path: string, text: string) {
  const other = `${f.dir}/dev-${crypto.randomUUID()}`;
  f.git(f.dir, "clone", "--quiet", f.remote, other);
  if (path.includes("/")) {
    Deno.mkdirSync(`${other}/${path.slice(0, path.lastIndexOf("/"))}`, { recursive: true });
  }
  Deno.writeTextFileSync(`${other}/${path}`, text);
  f.git(other, "add", path);
  f.git(other, "-c", "user.name=Dev", "-c", "user.email=d@x", "commit", "--quiet", "-m", "dev");
  f.git(other, "push", "--quiet", "origin", "HEAD:main");
}

/** Steps 4, 7 and 8: fetch, commit the change set on the fetched tip, push to the upstream. */
async function publish(wc: GitWorkingCopy, changes: Change[]) {
  const fetched = await wc.fetchUpstream(MAIN);
  assert(fetched.kind === "fetched");
  const prepared = await wc.prepareCommit(fetched.tip, changes, "Explain the setup");
  assert(prepared.kind === "prepared", prepared.kind);
  assertEquals(await wc.push(prepared.commit, { kind: "upstream" }), { kind: "accepted" });
  return { commit: prepared.commit, head: (await wc.snapshot()).head };
}

const MAIN = { branch: "main", upstream: "origin/main" };

const draftOfGuide: Change = { kind: "document", path: "guide.adoc", bytes: enc(DRAFT) };

Deno.test("BR-119: an accepted publish is taken over where it touches no change of the developer", () =>
  withClone(async (f, wc) => {
    await Deno.writeTextFile(`${f.clone}/guide.adoc`, DRAFT);
    await Deno.mkdir(`${f.clone}/images`);
    await Deno.writeFile(`${f.clone}/images/a.png`, PNG);
    await Deno.writeTextFile(`${f.clone}/notes.txt`, "staged by the developer\n");
    f.git(f.clone, "add", "notes.txt");
    developerPushes(f, "other.adoc", "= Other\n\nBy a colleague.\n");
    const picture: Change = { kind: "new-file", path: "images/a.png", bytes: PNG };
    const { commit, head } = await publish(wc, [draftOfGuide, picture]);
    assert(await wc.isAncestor(head, commit));

    assertEquals(await wc.adoptPublish("main", head, commit, [draftOfGuide, picture]), "adopted");
    assertEquals(f.git(f.clone, "rev-parse", "HEAD"), commit);
    assertEquals(f.git(f.clone, "diff", "--cached", "--name-only"), "notes.txt");
    assertEquals(f.git(f.clone, "status", "--porcelain"), "M  notes.txt");
    assertEquals(await Deno.readTextFile(`${f.clone}/other.adoc`), "= Other\n\nBy a colleague.\n");
    assertEquals(await Deno.readTextFile(`${f.clone}/guide.adoc`), DRAFT);
  }));

Deno.test("BR-120: a change of the developer in a path the commit changes keeps the clone as it was", () =>
  withClone(async (f, wc) => {
    await Deno.writeTextFile(`${f.clone}/guide.adoc`, DRAFT);
    developerPushes(f, "other.adoc", "= Other\n\nBy a colleague.\n");
    await Deno.writeTextFile(`${f.clone}/other.adoc`, "= Other\n\nUncommitted.\n");
    const { commit, head } = await publish(wc, [draftOfGuide]);

    assertEquals(await wc.adoptPublish("main", head, commit, [draftOfGuide]), "refused");
    assertEquals(f.git(f.clone, "rev-parse", "HEAD"), head);
    assertEquals(f.git(f.clone, "diff", "--cached", "--name-only"), "");
    assertEquals(await Deno.readTextFile(`${f.clone}/other.adoc`), "= Other\n\nUncommitted.\n");
    assertEquals(await Deno.readTextFile(`${f.clone}/guide.adoc`), DRAFT);
  }));

Deno.test("BR-120: an ignored file of the developer in a path the commit adds is not overwritten", () =>
  withClone(async (f, wc) => {
    await Deno.writeTextFile(`${f.clone}/guide.adoc`, DRAFT);
    developerPushes(f, "private.adoc", "= Private\n\nFrom the remote.\n");
    await Deno.writeTextFile(`${f.clone}/.git/info/exclude`, "private.adoc\n");
    await Deno.writeTextFile(`${f.clone}/private.adoc`, "the developer's ignored notes\n");
    const { commit, head } = await publish(wc, [draftOfGuide]);

    assertEquals(await wc.adoptPublish("main", head, commit, [draftOfGuide]), "refused");
    assertEquals(f.git(f.clone, "rev-parse", "HEAD"), head);
    assertEquals(
      await Deno.readTextFile(`${f.clone}/private.adoc`),
      "the developer's ignored notes\n",
    );
  }));

Deno.test("BR-119: a published picture in an ignored folder is taken over", () =>
  withClone(async (f, wc) => {
    await Deno.writeTextFile(`${f.clone}/.git/info/exclude`, "images/\n");
    await Deno.mkdir(`${f.clone}/images`);
    await Deno.writeFile(`${f.clone}/images/a.png`, PNG);
    developerPushes(f, "other.adoc", "= Other\n\nBy a colleague.\n");
    const picture: Change = { kind: "new-file", path: "images/a.png", bytes: PNG };
    const { commit, head } = await publish(wc, [picture]);
    assertEquals(await wc.adoptPublish("main", head, commit, [picture]), "adopted");
    assertEquals(f.git(f.clone, "rev-parse", "HEAD"), commit);
  }));

Deno.test("BR-120: a published file the developer staged meanwhile is not taken over", () =>
  withClone(async (f, wc) => {
    await Deno.writeTextFile(`${f.clone}/guide.adoc`, DRAFT);
    const { commit, head } = await publish(wc, [draftOfGuide]);
    f.git(f.clone, "add", "guide.adoc");
    assertEquals(await wc.adoptPublish("main", head, commit, [draftOfGuide]), "refused");
    assertEquals(f.git(f.clone, "rev-parse", "HEAD"), head);
  }));

Deno.test("BR-46: a published file edited after the change set was read is not taken over", () =>
  withClone(async (f, wc) => {
    await Deno.writeTextFile(`${f.clone}/guide.adoc`, DRAFT);
    const { commit, head } = await publish(wc, [draftOfGuide]);
    await Deno.writeTextFile(`${f.clone}/guide.adoc`, "= Guide\n\nEdited meanwhile.\n");
    assertEquals(await wc.adoptPublish("main", head, commit, [draftOfGuide]), "refused");
    assertEquals(f.git(f.clone, "rev-parse", "HEAD"), head);
    assertEquals(
      await Deno.readTextFile(`${f.clone}/guide.adoc`),
      "= Guide\n\nEdited meanwhile.\n",
    );
  }));

Deno.test("SUC-16 step 9b: a branch that moved meanwhile is not moved", () =>
  withClone(async (f, wc) => {
    await Deno.writeTextFile(`${f.clone}/guide.adoc`, DRAFT);
    const { commit, head } = await publish(wc, [draftOfGuide]);
    f.git(f.clone, "commit", "--quiet", "--allow-empty", "-m", "a local commit");
    const local = f.git(f.clone, "rev-parse", "HEAD");
    assertEquals(await wc.adoptPublish("main", head, commit, [draftOfGuide]), "refused");
    assertEquals(f.git(f.clone, "rev-parse", "HEAD"), local);
  }));

Deno.test("SUC-16 step 9a: a link in a path the commit changes stops the adoption", () =>
  withClone(async (f, wc) => {
    await Deno.writeTextFile(`${f.clone}/guide.adoc`, DRAFT);
    developerPushes(f, "linked/new.adoc", "= New\n");
    await Deno.mkdir(`${f.dir}/elsewhere`);
    await Deno.symlink(`${f.dir}/elsewhere`, `${f.clone}/linked`);
    const { commit, head } = await publish(wc, [draftOfGuide]);
    assertEquals(await wc.adoptPublish("main", head, commit, [draftOfGuide]), "refused");
    assertEquals(f.git(f.clone, "rev-parse", "HEAD"), head);
    assertEquals([...Deno.readDirSync(`${f.dir}/elsewhere`)], []);
    assertEquals(reflog(f), ["docs"], "the branch never moved");
  }));

/** Skips the checks of step 9a, so that the merge itself meets what they would have found. */
class UncheckedWorkingCopy extends GitWorkingCopy {
  protected override adoptablePaths(): Promise<string[]> {
    return Promise.resolve(["guide.adoc"]);
  }
}

Deno.test("SUC-16 step 9d: a merge that refuses takes the branch move and the staging back", () =>
  withClone(async (f, wc, git) => {
    await Deno.writeTextFile(`${f.clone}/guide.adoc`, DRAFT);
    developerPushes(f, "linked/new.adoc", "= New\n");
    await Deno.mkdir(`${f.dir}/elsewhere`);
    await Deno.symlink(`${f.dir}/elsewhere`, `${f.clone}/linked`);
    const { commit, head } = await publish(wc, [draftOfGuide]);
    const unchecked = new UncheckedWorkingCopy(git, f.clone, () => {});
    assertEquals(await unchecked.adoptPublish("main", head, commit, [draftOfGuide]), "refused");
    assertEquals(f.git(f.clone, "rev-parse", "HEAD"), head);
    assertEquals(f.git(f.clone, "diff", "--cached", "--name-only"), "");
    assertEquals([...Deno.readDirSync(`${f.dir}/elsewhere`)], []);
    assertEquals(reflog(f), ["undo publish", "publish", "docs"]);
  }));

/** The reflog messages of main, newest first. */
function reflog(f: Fixture): string[] {
  return f.git(f.clone, "reflog", "show", "--format=%gs", "main").split("\n")
    .filter((m) => !m.startsWith("commit (initial)"))
    .map((m) => m.replace(/^commit: /, ""));
}

Deno.test("SUC-16 step 9d: a failing merge takes the branch move back", () =>
  withClone(async (f, wc) => {
    await Deno.writeTextFile(`${f.clone}/guide.adoc`, DRAFT);
    const { commit, head } = await publish(wc, [draftOfGuide]);
    // Another Git process holds the index: staging and merge fail after the branch moved.
    await Deno.writeTextFile(`${f.clone}/.git/index.lock`, "");
    assertEquals(await wc.adoptPublish("main", head, commit, [draftOfGuide]), "refused");
    await Deno.remove(`${f.clone}/.git/index.lock`);
    assertEquals(f.git(f.clone, "rev-parse", "HEAD"), head);
    assertEquals(f.git(f.clone, "diff", "--cached", "--name-only"), "");
    assertEquals(await Deno.readTextFile(`${f.clone}/guide.adoc`), DRAFT);
  }));

Deno.test("SUC-16 step 1: the publish target is the branch and its upstream, never the clone itself", () =>
  withClone(async (f, wc) => {
    assertEquals(await wc.publishTarget(), { branch: "main", upstream: "origin/main" });
    f.git(f.clone, "branch", "--quiet", "--set-upstream-to=main", "main");
    f.git(f.clone, "config", "branch.main.remote", ".");
    assertEquals(await wc.publishTarget(), null);
    f.git(f.clone, "branch", "--quiet", "--unset-upstream");
    assertEquals(await wc.publishTarget(), null);
    f.git(f.clone, "checkout", "--quiet", "--detach");
    assertEquals(await wc.publishTarget(), null);
  }));

Deno.test("SUC-16 step 4: an unreachable remote answers unreachable", () =>
  withClone(async (f, wc) => {
    f.git(f.clone, "remote", "set-url", "origin", `${f.dir}/gone.git`);
    assertEquals(await wc.fetchUpstream(MAIN), { kind: "unreachable" });
  }));

Deno.test("SUC-16 step 5: blobs only for exact regular-file entries", () =>
  withClone(async (f, wc) => {
    await Deno.mkdir(`${f.clone}/dir`);
    await Deno.writeTextFile(`${f.clone}/dir/a.adoc`, "a\n");
    await Deno.symlink("guide.adoc", `${f.clone}/link.adoc`);
    f.git(f.clone, "add", ".");
    f.git(f.clone, "commit", "--quiet", "-m", "more");
    const head = (await wc.snapshot()).head;
    assertEquals(
      await wc.blobAt(head, "guide.adoc"),
      f.git(f.clone, "rev-parse", "HEAD:guide.adoc"),
    );
    assertEquals(await wc.blobAt(head, "dir"), null);
    assertEquals(await wc.blobAt(head, "link.adoc"), null);
    assertEquals(await wc.blobAt(head, "gone.adoc"), null);
    const found = await wc.bytesAt(head, "guide.adoc", 1000);
    assertEquals(found.kind === "found" ? dec(found.bytes) : found.kind, GUIDE);
    assertEquals(await wc.bytesAt(head, "guide.adoc", 3), { kind: "too-large" });
    assertEquals(await wc.isAncestor(head, head), true);
    assertEquals(await wc.isAncestor(head, f.git(f.clone, "rev-parse", "HEAD~1")), false);
    // BR-134: a commit the clone does not have is nobody's ancestor.
    assertEquals(await wc.isAncestor("0".repeat(40), head), false);
    const blob = f.git(f.clone, "rev-parse", "HEAD:guide.adoc");
    assertEquals(await wc.isAncestor(blob, head), false);
  }));

Deno.test("BR-131, T-033: a remote name that looks like an option is never read as one", () =>
  withClone(async (f, wc) => {
    const marker = `${f.dir}/PWNED`;
    const name = `--upload-pack=touch ${marker}`;
    f.git(f.clone, "config", `remote.${name}.url`, f.remote);
    f.git(f.clone, "config", `remote.${name}.fetch`, "+refs/heads/*:refs/remotes/pwn/*");
    f.git(f.clone, "config", "branch.main.remote", name);
    f.git(f.clone, "fetch", "--quiet", "--", name);
    await Deno.writeTextFile(`${f.clone}/guide.adoc`, DRAFT);
    const target = await wc.publishTarget();
    assert(target !== null);
    const fetched = await wc.fetchUpstream(target);
    assert(fetched.kind === "fetched", fetched.kind);
    const prepared = await wc.prepareCommit(fetched.tip, [draftOfGuide], "Explain the setup");
    assert(prepared.kind === "prepared");
    assertEquals(
      await wc.push(prepared.commit, { kind: "upstream", branch: "main" }),
      { kind: "accepted" },
    );
    assertEquals(await Deno.stat(marker).then(() => true, () => false), false);
    assertEquals(f.git(f.remote, "rev-parse", "main"), prepared.commit);
  }));

Deno.test("BR-89: the fetch goes by the checked target, not by the branch checked out now", () =>
  withClone(async (f, wc) => {
    f.git(f.clone, "push", "--quiet", "origin", "main:release");
    developerPushes(f, "other.adoc", "= Other\n\nOn main.\n");
    f.git(f.clone, "switch", "--quiet", "--track", "-c", "rel", "origin/release");
    const fetched = await wc.fetchUpstream(MAIN);
    assertEquals(fetched, { kind: "fetched", tip: f.git(f.remote, "rev-parse", "main") });
    // An upstream that changed since the check is not the target any more.
    f.git(f.clone, "branch", "--quiet", "--set-upstream-to", "origin/release", "main");
    assertEquals(await wc.fetchUpstream(MAIN), { kind: "target-changed" });
  }));

Deno.test("BR-89: a commit is not taken over while another branch is checked out", () =>
  withClone(async (f, wc) => {
    await Deno.writeTextFile(`${f.clone}/guide.adoc`, DRAFT);
    const { commit, head } = await publish(wc, [draftOfGuide]);
    f.git(f.clone, "switch", "--quiet", "-c", "other");
    assertEquals(await wc.adoptPublish("main", head, commit, [draftOfGuide]), "refused");
    assertEquals(f.git(f.clone, "rev-parse", "other"), head);
    assertEquals(f.git(f.clone, "rev-parse", "main"), head);
  }));

Deno.test("VR-26, T-030: git's own check of a branch name", () =>
  withClone(async (_f, wc) => {
    assert(await wc.branchNameValid("asciidoc-editor/2026-12-19-guide"));
    for (const name of ["asciidoc-editor/a..b", "asciidoc-editor/a.lock", "asciidoc-editor/@{x}"]) {
      assert(!(await wc.branchNameValid(name)), name);
    }
  }));

Deno.test("UC-14 5c: ls-remote gives the exact branch's tip, absent for another", () =>
  withClone(async (f, wc) => {
    const head = f.git(f.clone, "rev-parse", "HEAD");
    f.git(f.clone, "push", "--quiet", "origin", "HEAD:refs/heads/asciidoc-editor/x/guide");
    assertEquals(await wc.remoteBranchTip("asciidoc-editor/x/guide", "main"), {
      kind: "found",
      tip: head,
    });
    // `ls-remote` matches at the end of a ref: `guide` alone must not find `x/guide`.
    assertEquals(await wc.remoteBranchTip("guide", "main"), { kind: "absent" });
    f.git(f.clone, "push", "--quiet", "origin", "HEAD:refs/heads/a/refs/heads/b");
    assertEquals(await wc.remoteBranchTip("b", "main"), { kind: "absent" });
    f.git(f.clone, "remote", "set-url", "origin", `${f.dir}/gone.git`);
    assertEquals((await wc.remoteBranchTip("asciidoc-editor/x/guide", "main")).kind, "unreachable");
  }));

Deno.test("T-029: the remote URL is read raw, push URL first, never expanded by insteadOf", () =>
  withClone(async (f, wc) => {
    assertEquals(await wc.remoteUrl("main"), f.remote);
    f.git(f.clone, "config", "url.https://ann:hunter2@git.example.com/.insteadOf", "ex:");
    f.git(f.clone, "config", "remote.origin.url", "ex:team/docs.git");
    assertEquals(await wc.remoteUrl("main"), "ex:team/docs.git");
    f.git(f.clone, "config", "remote.origin.pushurl", "git@push.example.com:team/docs.git");
    assertEquals(await wc.remoteUrl("main"), "git@push.example.com:team/docs.git");
  }));

Deno.test("BR-89: a push to a new branch goes to the remote of the branch the publish checked", () =>
  withClone(async (f, wc) => {
    const other = `${f.dir}/other.git`;
    f.git(f.dir, "init", "--quiet", "--bare", other);
    f.git(f.clone, "remote", "add", "other", other);
    f.git(f.clone, "push", "--quiet", "other", "HEAD:refs/heads/main");
    f.git(f.clone, "fetch", "--quiet", "other");
    f.git(f.clone, "checkout", "--quiet", "-b", "side", "--track", "other/main");
    const head = f.git(f.clone, "rev-parse", "HEAD");
    const target = { kind: "new-branch", branch: "asciidoc-editor/n", from: "main" } as const;
    assertEquals(await wc.push(head, target), { kind: "accepted" });
    assertEquals(f.git(f.remote, "rev-parse", "asciidoc-editor/n"), head);
  }));
