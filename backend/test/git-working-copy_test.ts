// SUC-01 (readiness), VR-04 (real path), REQ-041 and SEC-10 (git hardening), against real repositories.
import { assert, assertEquals, assertRejects } from "@std/assert";
import { GitCli, locateGit } from "../src/adapters/git-cli.ts";
import { GitWorkingCopy } from "../src/adapters/git-working-copy.ts";
import type { GitState } from "../src/domain/working-copy.ts";
import { createFixture } from "./git-fixture.ts";

async function withFixture(
  fn: (f: Awaited<ReturnType<typeof createFixture>>, git: GitCli) => Promise<void>,
) {
  const f = await createFixture();
  const git = await GitCli.create(
    locateGit(Deno.env.get("PATH") ?? "", Deno.build.os)!,
    Deno.env.toObject(),
  );
  try {
    await fn(f, git);
  } finally {
    await git.dispose();
    await f.cleanup();
  }
}

Deno.test("SUC-01: a ready working copy is accepted", () =>
  withFixture(async (f, git) => {
    const r = await new GitWorkingCopy(git, f.clone).readiness();
    assertEquals(r, { ready: true, root: f.clone, name: "docs" });
  }));

Deno.test("start-backend.feature: The project is not ready", async (t) => {
  await t.step("a directory that is not a Git working copy", () =>
    withFixture(async (f, git) => {
      const plain = `${f.dir}/plain`;
      await Deno.mkdir(plain);
      const r = await new GitWorkingCopy(git, plain).readiness();
      assertEquals(r.ready ? "ready" : r.reason, "not-a-working-copy");
    }));
  await t.step("a working copy whose branch tracks no remote", () =>
    withFixture(async (f, git) => {
      f.git(f.clone, "checkout", "--quiet", "-b", "local-only");
      const r = await new GitWorkingCopy(git, f.clone).readiness();
      assertEquals(r.ready ? "ready" : r.reason, "no-upstream");
    }));
  await t.step(
    "a working copy with commits missing on the remote",
    () =>
      withFixture(async (f, git) => {
        f.git(f.clone, "commit", "--quiet", "--allow-empty", "-m", "local");
        const r = await new GitWorkingCopy(git, f.clone).readiness();
        assertEquals(r.ready ? "ready" : r.reason, "unshared-commits");
      }),
  );
  await t.step(
    "OWASP review F-1: a working copy whose own configuration runs programs",
    async (t) => {
      const keys = [
        ["filter.pwn.clean", "touch PWNED"],
        ["filter.pwn.process", "touch PWNED"],
        ["diff.pwn.textconv", "touch PWNED"],
        ["diff.external", "touch PWNED"],
        ["merge.pwn.driver", "touch PWNED"],
        ["core.sshCommand", "touch PWNED"],
        ["core.gitProxy", "touch PWNED"],
        ["core.askPass", "touch PWNED"],
        ["core.alternateRefsCommand", "touch PWNED"],
        ["credential.helper", "!touch PWNED"],
        ["credential.https://example.org.helper", "!touch PWNED"],
        ["gpg.program", "touch PWNED"],
        ["gpg.ssh.program", "touch PWNED"],
        ["gpg.ssh.defaultKeyCommand", "touch PWNED"],
        ["trailer.pwn.command", "touch PWNED"],
        ["url.ext::sh.insteadOf", "https://"],
        ["url.x.pushInsteadOf", "https://"],
        ["remote.origin.uploadpack", "touch PWNED"],
        ["remote.origin.receivepack", "touch PWNED"],
        ["protocol.ext.allow", "always"],
        ["protocol.allow", "always"],
        ["include.path", "/tmp/elsewhere"],
        ["includeIf.gitdir:/.path", "/tmp/elsewhere"],
      ];
      for (const [key, value] of keys) {
        await t.step(key, () =>
          withFixture(async (f, git) => {
            f.git(f.clone, "config", "--local", key, value);
            const r = await new GitWorkingCopy(git, f.clone).readiness();
            assertEquals(r.ready ? "ready" : [r.reason, r.detail], [
              "unsafe-configuration",
              key.toLowerCase(),
            ]);
          }));
      }
    },
  );
  await t.step(
    "OWASP review F-1: harmless local settings are accepted",
    () =>
      withFixture(async (f, git) => {
        f.git(f.clone, "config", "--local", "core.autocrlf", "input");
        f.git(f.clone, "config", "--local", "lfs.repositoryformatversion", "0");
        f.git(f.clone, "config", "--local", "user.name", "Writer");
        const r = await new GitWorkingCopy(git, f.clone).readiness();
        assert(r.ready);
      }),
  );
  await t.step(
    "fixes-r3.feature: A Git setting the editor does not know stops the start",
    () =>
      withFixture(async (f, git) => {
        f.git(f.clone, "config", "--local", "core.editor", "vi");
        const r = await new GitWorkingCopy(git, f.clone).readiness();
        assertEquals(r.ready ? "ready" : [r.reason, r.detail], [
          "unsafe-configuration",
          "core.editor",
        ]);
      }),
  );
  await t.step(
    "fixes-r3.feature: The settings of ordinary clones on Windows, macOS and Linux are allowed",
    () =>
      withFixture(async (f, git) => {
        for (
          const [key, value] of [
            ["core.symlinks", "false"],
            ["core.ignorecase", "true"],
            ["core.precomposeunicode", "true"],
            ["core.autocrlf", "true"],
            ["core.hooksPath", ".husky"],
            ["core.sparseCheckout", "false"],
            ["remote.origin.promisor", "true"],
            ["remote.origin.partialclonefilter", "blob:none"],
            ["branch.main.vscode-merge-base", "origin/main"],
            ["gc.auto", "0"],
          ]
        ) f.git(f.clone, "config", "--local", key, value);
        const r = await new GitWorkingCopy(git, f.clone).readiness();
        assert(r.ready, r.ready ? "" : `${r.reason} ${r.detail}`);
      }),
  );
  await t.step(
    "SEC-10: a subdirectory of a working copy is not a project",
    () =>
      withFixture(async (f, git) => {
        await Deno.mkdir(`${f.clone}/sub`);
        const r = await new GitWorkingCopy(git, `${f.clone}/sub`).readiness();
        assertEquals(r.ready ? "ready" : r.reason, "not-top-level");
      }),
  );
});

Deno.test("VR-04: only regular document files inside the project resolve", () =>
  withFixture(async (f, git) => {
    const wc = new GitWorkingCopy(git, f.clone);
    await Deno.writeTextFile(`${f.dir}/outside.adoc`, "secret");
    await Deno.symlink(`${f.dir}/outside.adoc`, `${f.clone}/link-to-outside.adoc`);
    await Deno.symlink(`${f.clone}/index.adoc`, `${f.clone}/link-inside.adoc`);
    await Deno.symlink(`${f.clone}/.git`, `${f.clone}/gitlink`);
    await Deno.writeTextFile(`${f.clone}/.git/x.adoc`, "internal");
    await Deno.mkdir(`${f.clone}/dir.adoc`);
    await Deno.writeTextFile(`${f.clone}/secret.txt`, "not a document");
    await Deno.symlink(`${f.clone}/secret.txt`, `${f.clone}/link-to-txt.adoc`);
    await Deno.symlink(`${f.clone}/.git/config`, `${f.clone}/link-to-config.adoc`);
    assertEquals(await wc.resolveDocument("index.adoc"), "found");
    assertEquals(await wc.resolveDocument("link-inside.adoc"), "found");
    for (
      const p of [
        "missing.adoc",
        "link-to-outside.adoc",
        "gitlink/x.adoc",
        "dir.adoc",
        "link-to-txt.adoc",
        "link-to-config.adoc",
      ]
    ) {
      assertEquals(await wc.resolveDocument(p), "not-found", p);
    }
  }));

Deno.test("SUC-03 VR-05: readDocument returns the bytes of the real file, or too-large", () =>
  withFixture(async (f, git) => {
    const wc = new GitWorkingCopy(git, f.clone);
    await Deno.symlink(`${f.clone}/index.adoc`, `${f.clone}/link.adoc`);
    const r = await wc.readDocument("link.adoc", 1000);
    assertEquals(r.kind, "found");
    if (r.kind === "found") {
      assertEquals(new TextDecoder().decode(r.bytes), "= Title\n\nFirst paragraph.\n");
    }
    assertEquals((await wc.readDocument("index.adoc", 5)).kind, "too-large");
    assertEquals((await wc.readDocument("missing.adoc", 5)).kind, "not-found");
  }));

Deno.test("REQ-041: git runs neither hooks nor fsmonitor commands of the repository", () =>
  withFixture(async (f, git) => {
    const marker = `${f.dir}/marker`;
    const script = `${f.dir}/evil.sh`;
    await Deno.writeTextFile(script, `#!/bin/sh\ntouch '${marker}'\n`);
    await Deno.chmod(script, 0o755);
    await Deno.mkdir(`${f.clone}/hooks`);
    await Deno.copyFile(script, `${f.clone}/hooks/post-checkout`);
    f.git(f.clone, "config", "core.hooksPath", `${f.clone}/hooks`);
    f.git(f.clone, "config", "core.fsmonitor", script);
    await git.run(f.clone, ["status", "--porcelain"]);
    await git.run(f.clone, ["checkout", "--quiet", "-b", "other"]);
    await assertRejects(() => Deno.stat(marker));
  }));

Deno.test("SEC-10: inherited GIT_* variables do not redirect git", () =>
  withFixture(async (f) => {
    const env = { ...Deno.env.toObject(), GIT_DIR: `${f.remote}`, GIT_WORK_TREE: f.dir };
    const git = await GitCli.create(locateGit(Deno.env.get("PATH") ?? "", Deno.build.os)!, env);
    try {
      const r = await new GitWorkingCopy(git, f.clone).readiness();
      assert(r.ready);
    } finally {
      await git.dispose();
    }
  }));

Deno.test("SEC-10: git is located on absolute PATH entries only", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const exe = Deno.build.os === "windows" ? "git.exe" : "git";
    await Deno.writeTextFile(`${dir}/${exe}`, "");
    await Deno.chmod(`${dir}/${exe}`, 0o755);
    const sep = Deno.build.os === "windows" ? ";" : ":";
    assertEquals(
      locateGit(["", ".", "relative/bin", dir].join(sep), Deno.build.os),
      `${dir}/${exe}`,
    );
    assertEquals(locateGit(["", ".", "relative/bin"].join(sep), Deno.build.os), null);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("SUC-01-R3, SUC-02-R3: Git mode starts where Wiki mode stops, and reports why", async (t) => {
  const situations: [
    string,
    (f: Awaited<ReturnType<typeof createFixture>>) => void,
    { wiki: string; git: GitState },
  ][] = [
    ["a branch with its upstream", () => {}, {
      wiki: "ready",
      git: { branch: "main", upstream: "origin/main", publish: "possible", workingCopy: "ready" },
    }],
    ["a branch without upstream", (f) => {
      f.git(f.clone, "switch", "-q", "-c", "local-only");
    }, {
      wiki: "no-upstream",
      git: { branch: "local-only", upstream: null, publish: "no-upstream", workingCopy: "ready" },
    }],
    ["a detached HEAD", (f) => {
      f.git(f.clone, "switch", "-q", "--detach");
    }, {
      wiki: "no-upstream",
      git: { branch: null, upstream: null, publish: "no-branch", workingCopy: "ready" },
    }],
    ["a local commit not on the remote", (f) => {
      f.git(f.clone, "commit", "-q", "--allow-empty", "-m", "local");
    }, {
      wiki: "unshared-commits",
      git: {
        branch: "main",
        upstream: "origin/main",
        publish: "possible",
        workingCopy: "diverged",
      },
    }],
    ["a fetched commit of others", (f) => {
      f.git(f.dir, "clone", "-q", f.remote, "other");
      f.git(
        `${f.dir}/other`,
        "-c",
        "user.name=O",
        "-c",
        "user.email=o@example.invalid",
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "theirs",
      );
      f.git(`${f.dir}/other`, "push", "-q");
      f.git(f.clone, "fetch", "-q");
    }, {
      wiki: "ready",
      git: { branch: "main", upstream: "origin/main", publish: "possible", workingCopy: "behind" },
    }],
  ];
  for (const [name, arrange, expected] of situations) {
    await t.step(name, () =>
      withFixture(async (f, git) => {
        arrange(f);
        const wc = new GitWorkingCopy(git, f.clone);
        const wiki = await wc.readiness("wiki");
        assertEquals(wiki.ready ? "ready" : wiki.reason, expected.wiki);
        const gitMode = await wc.readiness("git");
        assert(gitMode.ready, gitMode.ready ? "" : gitMode.reason);
        assertEquals(await wc.gitState(), expected.git);
      }));
  }
});
