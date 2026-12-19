// ADR-014, SUC-16 step 8: push(commit, target) against a real `git` with a local bare remote.
import { assert, assertEquals } from "@std/assert";
import { GitCli } from "../src/adapters/git-cli.ts";
import { GitWorkingCopy, pushOutcome } from "../src/adapters/git-working-copy.ts";
import { createFixture, type Fixture } from "./git-fixture.ts";
import { prepareSave } from "./prepare-save.ts";

const enc = (s: string) => new TextEncoder().encode(s);

/** A clone with index.adoc pushed; `fn` gets a prepared commit that changes it. */
async function withCommit(
  fn: (f: Fixture, wc: GitWorkingCopy, commit: string) => Promise<void>,
  setup: (f: Fixture) => void | Promise<void> = () => {},
) {
  const f = await createFixture();
  const home = await Deno.makeTempDir({ prefix: "aw-home-" });
  try {
    await setup(f);
    const git = await GitCli.create("git", {
      PATH: Deno.env.get("PATH") ?? "",
      HOME: home,
      XDG_CONFIG_HOME: home,
    });
    const wc = new GitWorkingCopy(git, f.clone, () => {});
    const prepared = await prepareSave(wc, "index.adoc", enc("= Title\n\nNew.\n"), "Update");
    assert(prepared.kind === "prepared", prepared.kind);
    await fn(f, wc, prepared.commit);
  } finally {
    await f.cleanup();
    await Deno.remove(home, { recursive: true });
  }
}

Deno.test("publish.feature: Settings of the clone do not widen the push (backend)", () => {
  let hookFile = "";
  return withCommit(async (f, wc, commit) => {
    assertEquals(await wc.push(commit, { kind: "upstream" }), { kind: "accepted" });
    assertEquals(f.git(f.remote, "rev-parse", "main"), commit);
    assertEquals(f.git(f.remote, "tag", "--list"), "", "no tag went out");
    assert(!(await exists(hookFile)), "the pre-push hook did not run");
  }, async (f) => {
    // The remote announces neither push options nor signed pushes: either would fail the push.
    f.git(f.clone, "config", "push.followTags", "true");
    f.git(f.clone, "config", "push.recurseSubmodules", "check");
    f.git(f.clone, "config", "push.pushOption", "ci.skip");
    f.git(f.clone, "config", "push.gpgSign", "true");
    f.git(f.clone, "tag", "-a", "v1", "-m", "a release", "HEAD");
    hookFile = `${f.dir}/hook-ran`;
    const hook = `${f.clone}/.git/hooks/pre-push`;
    await Deno.writeTextFile(hook, `#!/bin/sh\ntouch "${hookFile}"\n`);
    await Deno.chmod(hook, 0o755);
  });
});

Deno.test("BR-131: a submodule commit missing on its remote does not stop the push", () =>
  withCommit(async (f, wc, commit) => {
    assertEquals(await wc.push(commit, { kind: "upstream" }), { kind: "accepted" });
    assertEquals(f.git(f.remote, "rev-parse", "main"), commit);
  }, (f) => {
    const subRemote = `${f.dir}/sub.git`;
    f.git(f.dir, "init", "--bare", "--quiet", "--initial-branch=main", subRemote);
    const seed = `${f.dir}/seed`;
    f.git(f.dir, "clone", "--quiet", subRemote, seed);
    f.git(
      seed,
      "-c",
      "user.name=D",
      "-c",
      "user.email=d@x",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "s",
    );
    f.git(seed, "push", "--quiet", "origin", "HEAD:main");
    f.git(
      f.clone,
      "-c",
      "protocol.file.allow=always",
      "submodule",
      "--quiet",
      "add",
      subRemote,
      "sub",
    );
    f.git(f.clone, "commit", "--quiet", "-m", "add sub");
    f.git(f.clone, "push", "--quiet", "origin", "HEAD:main");
    // A commit in the submodule that no remote has, recorded by the clone's branch.
    const sub = `${f.clone}/sub`;
    f.git(
      sub,
      "-c",
      "user.name=D",
      "-c",
      "user.email=d@x",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "x",
    );
    f.git(f.clone, "commit", "--quiet", "-am", "move sub");
    f.git(f.clone, "config", "push.recurseSubmodules", "check");
  }));

Deno.test("BR-69: a push to a branch that moved answers moved", () =>
  withCommit(async (_f, wc, commit) => {
    assertEquals(await wc.push(commit, { kind: "upstream" }), { kind: "moved" });
  }, (f) => developerPushes(f)));

Deno.test("BR-50: a push to a new branch never replaces an existing one", () =>
  withCommit(async (f, wc, commit) => {
    const target = { kind: "new-branch", branch: "asciidoc-editor/guide" } as const;
    assertEquals(await wc.push(commit, target), { kind: "accepted" });
    assertEquals(f.git(f.remote, "rev-parse", "asciidoc-editor/guide"), commit);
    const other = f.git(f.remote, "rev-parse", "main");
    f.git(f.dir, "--git-dir", f.remote, "update-ref", "refs/heads/asciidoc-editor/guide", other);
    assertEquals(await wc.push(commit, target), { kind: "taken" });
    assertEquals(f.git(f.remote, "rev-parse", "asciidoc-editor/guide"), other);
  }));

Deno.test("BR-85: a refused push gives the text in parentheses of its ref line", () =>
  withCommit(async (f, wc, commit) => {
    const before = f.git(f.remote, "rev-parse", "main");
    assertEquals(await wc.push(commit, { kind: "upstream" }), {
      kind: "refused",
      reason: "pre-receive hook declined",
    });
    assertEquals(f.git(f.remote, "rev-parse", "main"), before);
  }, async (f) => {
    const hook = `${f.remote}/hooks/pre-receive`;
    await Deno.writeTextFile(hook, "#!/bin/sh\necho 'protected branch' >&2\nexit 1\n");
    await Deno.chmod(hook, 0o755);
  }));

Deno.test("ADR-014: push outcomes from --porcelain ref lines", () => {
  const up = { kind: "upstream" } as const;
  const branch = { kind: "new-branch", branch: "b" } as const;
  const line = (text: string) => `To /r\n${text}\nDone\n`;
  assertEquals(
    pushOutcome(line("!\tc:refs/heads/main\t[rejected] (fetch first)"), "", up),
    { kind: "moved" },
  );
  assertEquals(
    pushOutcome(line("!\tc:refs/heads/main\t[rejected] (non-fast-forward)"), "", up),
    { kind: "moved" },
  );
  assertEquals(
    pushOutcome(line("!\tc:refs/heads/main\t[remote rejected] (protected (yes))"), "", up),
    { kind: "refused", reason: "protected (yes)" },
  );
  assertEquals(
    pushOutcome(line("!\tc:refs/heads/b\t[rejected] (stale info)"), "", branch),
    { kind: "taken" },
  );
  assertEquals(
    pushOutcome(line("!\tc:refs/heads/b\t[remote rejected] (failed to update ref)"), "", branch),
    { kind: "taken" },
  );
  assertEquals(
    pushOutcome("", "fatal: unable to access: The requested URL returned error: 403", up),
    { kind: "refused", reason: "" },
  );
  assertEquals(pushOutcome("", "fatal: Could not read from remote repository.", up), {
    kind: "unreachable",
  });
});

Deno.test("#134 review S-02: line separators in the reason never cut it short", () => {
  const up = { kind: "upstream" } as const;
  for (const separator of ["\u2028", "\u2029", "\r"]) {
    const reason = `denied (one)${separator} (second)`;
    assertEquals(
      pushOutcome(`To /r\n!\tc:refs/heads/main\t[remote rejected] (${reason})\nDone\n`, "", up),
      { kind: "refused", reason },
      JSON.stringify(separator),
    );
  }
});

/** Another clone pushes a change to other.adoc. */
function developerPushes(f: Fixture) {
  const other = `${f.dir}/other`;
  f.git(f.dir, "clone", "--quiet", f.remote, other);
  Deno.writeTextFileSync(`${other}/other.adoc`, "= Other\n");
  f.git(other, "add", "other.adoc");
  f.git(other, "-c", "user.name=Dev", "-c", "user.email=d@x", "commit", "--quiet", "-m", "dev");
  f.git(other, "push", "--quiet", "origin", "HEAD:main");
}

async function exists(path: string): Promise<boolean> {
  return await Deno.lstat(path).then(() => true, () => false);
}
