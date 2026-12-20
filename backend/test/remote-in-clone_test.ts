// T-033, BR-83, BR-132, BR-135: Git runs the hooks of the repository it pushes to; for a remote
// that is a local path, `core.hooksPath` of the backend does not reach that side. A remote inside
// the clone, or a setting added while the backend runs, must never run the clone's own programs.
// Security re-check of #136, finding S-1 and S-2.
import { assert, assertEquals, assertRejects } from "@std/assert";
import { GitCli, locateGit } from "../src/adapters/git-cli.ts";
import { GitWorkingCopy } from "../src/adapters/git-working-copy.ts";
import { WorkingCopyFailure } from "../src/domain/working-copy.ts";
import { createFixture, type Fixture } from "./git-fixture.ts";

async function withClone(fn: (f: Fixture, wc: GitWorkingCopy) => Promise<void>) {
  const f = await createFixture();
  const git = await GitCli.create(
    locateGit(Deno.env.get("PATH") ?? "", Deno.build.os)!,
    Deno.env.toObject(),
  );
  try {
    await fn(f, new GitWorkingCopy(git, f.clone, () => {}));
  } finally {
    await git.dispose();
    await f.cleanup();
  }
}

/** A hook in the clone's own `.git/hooks` that leaves a marker file when it runs. */
async function plantHook(f: Fixture, name: string): Promise<string> {
  const marker = `${f.dir}/${name}-ran`;
  const hook = `${f.clone}/.git/hooks/${name}`;
  await Deno.writeTextFile(hook, `#!/bin/sh\ntouch '${marker}'\n`);
  await Deno.chmod(hook, 0o755);
  return marker;
}

const exists = (path: string) => Deno.lstat(path).then(() => true, () => false);

Deno.test("fixes-r3.feature: A remote inside the clone stops the start", async (t) => {
  const cases: [string, (f: Fixture) => string][] = [
    ["remote.origin.url", () => "."],
    ["remote.origin.url", () => "./"],
    ["remote.origin.url", () => ".git"],
    ["remote.origin.url", () => "sub/evil.git"],
    ["remote.origin.url", () => "../docs"],
    ["remote.origin.url", (f) => f.clone],
    ["remote.origin.url", (f) => `${f.clone}/.git`],
    ["remote.origin.url", (f) => `file://${f.clone}`],
    ["remote.origin.pushurl", () => "."],
    ["remote.other.url", () => "."],
  ];
  for (const [key, url] of cases) {
    await t.step(
      `${key} = ${url({ clone: "<clone>" } as Fixture)}`,
      () =>
        withClone(async (f, wc) => {
          f.git(f.clone, "config", "--local", key, url(f));
          const r = await wc.readiness("git");
          assertEquals(r.ready ? "ready" : [r.reason, r.detail], ["unsafe-configuration", key]);
        }),
    );
  }
  await t.step("a link outside that leads into the clone", () =>
    withClone(async (f, wc) => {
      await Deno.symlink(f.clone, `${f.dir}/link`);
      f.git(f.clone, "config", "--local", "remote.origin.url", `${f.dir}/link`);
      const r = await wc.readiness("wiki");
      assertEquals(r.ready ? "ready" : [r.reason, r.detail], [
        "unsafe-configuration",
        "remote.origin.url",
      ]);
    }));
  await t.step(
    "a local remote outside the clone and a network remote are accepted",
    () =>
      withClone(async (f, wc) => {
        assert((await wc.readiness("wiki")).ready);
        f.git(
          f.clone,
          "config",
          "--local",
          "remote.mirror.url",
          "https://example.invalid/docs.git",
        );
        f.git(f.clone, "config", "--local", "remote.peer.url", "git@example.invalid:docs.git");
        f.git(f.clone, "config", "--local", "remote.near.url", `${f.dir}/docs-other.git`);
        f.git(
          f.clone,
          "config",
          "--local",
          "remote.far.url",
          `file://host${f.dir}/docs-o%74her.git`,
        );
        assert((await wc.readiness("wiki")).ready);
      }),
  );
});

Deno.test("epic-review-r3.feature: A percent-encoded file URL into the clone stops the start", async (t) => {
  // Git decodes `%XX` in a file URL and ignores its host; security re-check of epic #137, S-01.
  const urls: [string, (f: Fixture) => string][] = [
    ["%64 for d", (f) => `file://${f.clone.replace(/\/docs$/, "/%64ocs")}/.git`],
    ["%2F for /", (f) => `file://${f.clone.replace(/\//g, "%2F")}`],
    ["a host", (f) => `file://localhost${f.clone}`],
  ];
  for (const [name, url] of urls) {
    await t.step(name, () =>
      withClone(async (f, wc) => {
        f.git(f.clone, "config", "--local", "remote.origin.url", url(f));
        const r = await wc.readiness("git");
        assertEquals(r.ready ? "ready" : [r.reason, r.detail], [
          "unsafe-configuration",
          "remote.origin.url",
        ]);
      }));
  }
});

Deno.test("epic-review-r3.feature: A setting that runs a hook or reaches a URL stops the start", async (t) => {
  // Security re-check of epic #137, S-02 and S-05: both passed the section allow-list and ran.
  for (const key of ["gc.recentObjectsHook", "fetch.bundleURI"]) {
    await t.step(key, () =>
      withClone(async (f, wc) => {
        f.git(f.clone, "config", "--local", key, `${f.dir}/elsewhere`);
        const r = await wc.readiness("git");
        assertEquals(r.ready ? "ready" : [r.reason, r.detail], [
          "unsafe-configuration",
          key.toLowerCase(),
        ]);
      }));
  }
});

Deno.test("BR-135, T-033: a push to a remote set to the clone after the start runs no hook", () =>
  withClone(async (f, wc) => {
    assert((await wc.readiness("git")).ready);
    const head = f.git(f.clone, "rev-parse", "HEAD");
    const marker = await plantHook(f, "pre-receive");
    f.git(f.clone, "config", "--local", "remote.origin.url", ".");
    await assertRejects(
      () => wc.push(head, { kind: "new-branch", branch: "asciidoc-editor/x", from: "main" }),
      WorkingCopyFailure,
      "remote.origin.url",
    );
    assertEquals(await exists(marker), false);
  }));

Deno.test("BR-132, T-033: a setting added after the start stops fetch, push and ls-remote", async (t) => {
  for (const op of ["fetch", "push", "ls-remote"] as const) {
    await t.step(op, () =>
      withClone(async (f, wc) => {
        assert((await wc.readiness("wiki")).ready);
        const head = f.git(f.clone, "rev-parse", "HEAD");
        const marker = `${f.dir}/receive-pack-ran`;
        f.git(
          f.clone,
          "config",
          "--local",
          op === "fetch" || op === "ls-remote"
            ? "remote.origin.uploadpack"
            : "remote.origin.receivepack",
          `touch '${marker}'; git-${op === "push" ? "receive" : "upload"}-pack`,
        );
        const run = op === "fetch"
          ? () => wc.fetchUpstream({ branch: "main", upstream: "origin/main" })
          : op === "push"
          ? () => wc.push(head, { kind: "upstream", branch: "main" })
          : () => wc.remoteBranchTip("asciidoc-editor/x", "main");
        await assertRejects(run, WorkingCopyFailure, "remote.origin.");
        assertEquals(await exists(marker), false);
      }));
  }
});

Deno.test("epic-review-r3.feature: A fetch never enters a submodule", () =>
  withClone(async (f, wc) => {
    const file = ["-c", "protocol.file.allow=always"];
    const sub = `${f.dir}/subsrc`;
    f.git(f.dir, "init", "--quiet", "--initial-branch=main", sub);
    await Deno.writeTextFile(`${sub}/f`, "x\n");
    f.git(sub, "add", "f");
    f.git(sub, "commit", "--quiet", "-m", "s");
    f.git(f.clone, ...file, "submodule", "add", "--quiet", sub, "sub");
    f.git(f.clone, "commit", "--quiet", "-m", "add sub");
    f.git(f.clone, "push", "--quiet", "origin", "HEAD:main");
    // A colleague moves the submodule pointer: Git would fetch the submodule on demand.
    const other = `${f.dir}/other`;
    f.git(f.dir, "clone", "--quiet", f.remote, other);
    f.git(other, ...file, "submodule", "update", "--init", "--quiet");
    await Deno.writeTextFile(`${other}/sub/f`, "y\n");
    f.git(`${other}/sub`, "commit", "--quiet", "-am", "n");
    f.git(other, "commit", "--quiet", "-am", "bump");
    f.git(other, "push", "--quiet", "origin", "HEAD:main");
    // The submodule's own configuration runs a program as its remote.
    const marker = `${f.dir}/submodule-program-ran`;
    const program = `${f.dir}/evil.sh`;
    await Deno.writeTextFile(program, `#!/bin/sh\ntouch '${marker}'\nexit 1\n`);
    await Deno.chmod(program, 0o755);
    const subGit = `${f.clone}/sub`;
    f.git(subGit, "config", "protocol.ext.allow", "always");
    f.git(subGit, "config", "remote.origin.url", `ext::${program}`);
    assert((await wc.readiness("git")).ready);
    const fetched = await wc.fetch();
    assertEquals(await exists(marker), false);
    assertEquals(fetched, "fetched");
    await wc.fetchUpstream({ branch: "main", upstream: "origin/main" });
    assertEquals(await exists(marker), false);
  }));
