// #44, BR-132, VR-28: the working copy's own Git configuration passes only with known keys.
// Reads: src/docs/spec/r3/_06-supplementary.adoc
import { assert, assertEquals } from "@std/assert";
import {
  allowedLocalSetting,
  PROGRAM_LIKE,
  SAFE_KEYS,
  SAFE_SECTIONS,
} from "../src/adapters/git-config-allow-list.ts";

Deno.test("VR-28: keys of ordinary clones on Windows, macOS and Linux are allowed", () => {
  for (
    const key of [
      "core.repositoryformatversion",
      "core.filemode",
      "core.bare",
      "core.logallrefupdates",
      "core.symlinks",
      "core.ignorecase",
      "core.precomposeunicode",
      "core.sparsecheckout",
      "core.sparsecheckoutcone",
      "core.autocrlf",
      "core.hookspath",
      "core.fsmonitor",
      "remote.origin.url",
      "remote.origin.fetch",
      "remote.origin.promisor",
      "remote.origin.partialclonefilter",
      "branch.main.remote",
      "branch.main.merge",
      "branch.main.vscode-merge-base",
      "branch.feature/a.b.c.merge",
      "extensions.worktreeconfig",
      "gc.auto",
      "gc.autodetach",
      "fetch.prune",
      "pack.threads",
      "maintenance.auto",
      "maintenance.gc.enabled",
      "index.version",
      "init.defaultbranch",
      "lfs.locksverify",
      "user.name",
      "user.email",
      "lfs.repositoryformatversion",
      "push.pushoption",
    ]
  ) assert(allowedLocalSetting(key), key);
});

Deno.test("VR-28: unknown keys and keys that run programs are refused", () => {
  for (
    const key of [
      "core.editor",
      "core.pager",
      "core.worktree",
      "core.sshcommand",
      "sequence.editor",
      "submodule.lib.update",
      "mergetool.x.cmd",
      "difftool.x.cmd",
      "http.proxy",
      "http.https://example.org.extraheader",
      "url.ext::sh.insteadof",
      "include.path",
      "includeif.gitdir:/.path",
      "filter.lfs.process",
      "lfs.extension.x.clean",
      "lfs.customtransfer.x.path",
      "remote.origin.uploadpack",
      "remote.origin.proxy",
      "remote.origin.vcs",
      // Security re-check of epic #137 (S-02, S-05): a hook, a URL or a file in an allowed section.
      "gc.recentobjectshook",
      "gc.repackfilterto",
      "fetch.bundleuri",
      "fetch.recursesubmodules",
      "lfs.url",
      "lfs.pushurl",
      "init.templatedir",
      "blame.ignorerevsfile",
      "maintenance.foo.hook",
      "pack.island",
      "foo.bar",
      "core",
      "",
    ]
  ) assert(!allowedLocalSetting(key), key);
});

Deno.test("VR-28: no allowed section holds a key with a program-running name", () => {
  // Invariant: whatever the section, a key whose last part names a program, a redirection or more
  // configuration is refused, except the two that every call overrides (BR-83).
  const sections = [
    "advice",
    "alias",
    "author",
    "blame",
    "branch.x",
    "checkout",
    "color",
    "column",
    "committer",
    "feature",
    "fetch",
    "gc",
    "gui",
    "i18n",
    "index",
    "init",
    "lfs",
    "log",
    "maintenance",
    "pack",
    "pull",
    "rerere",
    "status",
    "user",
    "core",
    "extensions",
    "remote.x",
    "submodule.x",
    "commit",
    "tag",
    "gpg",
    "gpg.ssh",
    "merge",
    "diff",
    "push",
  ];
  const dangerous = [
    "command",
    "cmd",
    "program",
    "helper",
    "driver",
    "textconv",
    "clean",
    "smudge",
    "process",
    "editor",
    "pager",
    "sshcommand",
    "askpass",
    "gitproxy",
    "proxy",
    "insteadof",
    "pushinsteadof",
    "path",
    "update",
    "uploadpack",
    "receivepack",
    "allow",
    "worktree",
    "external",
    "hook",
    "recentobjectshook",
    "bundleuri",
    "ignorerevsfile",
    "templatedir",
  ];
  const refusedButAllowed = sections.flatMap((s) => dangerous.map((d) => `${s}.${d}`))
    .filter((k) => allowedLocalSetting(k));
  assertEquals(refusedButAllowed, []);
});

Deno.test("VR-28 in the specification lists exactly the sections, names and keys of the code", async () => {
  const spec = await Deno.readTextFile("src/docs/spec/r3/_06-supplementary.adoc");
  const row = spec.slice(spec.indexOf("[[VR-28]]"), spec.indexOf("Every other key is refused"));
  const ticks = (text: string) => [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  const between = (from: string, to: string) =>
    row.slice(row.indexOf(from) + from.length, row.indexOf(to, row.indexOf(from)));

  assertEquals(new Set(ticks(between("these sections:", ", unless"))), SAFE_SECTIONS);
  assertEquals(
    ticks(between("ends in", "(Git LFS")).join("|"),
    PROGRAM_LIKE.source.slice(1, -2),
  );
  const specKeys = new Set<string>();
  let prefix = "";
  for (const token of ticks(between("one of these keys:", "\u0000"))) {
    if (token.endsWith(".")) prefix = token.replace("<name>", "*");
    else if (token.includes(".")) specKeys.add(token);
    else specKeys.add(prefix + token);
  }
  const codeKeys = new Set(
    Object.entries(SAFE_KEYS).flatMap(([group, keys]) => keys.map((k) => `${group}.${k}`)),
  );
  assertEquals(specKeys, codeKeys);
});
