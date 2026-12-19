// SUC-16 with `branch`, UC-14 extension 5a (#134): a publish to a new branch, against a real `git`
// with a local bare remote whose pre-receive hook protects main.
import { assert, assertEquals } from "@std/assert";
import { revisionOf } from "../src/domain/document-service.ts";
import { CHANGED, enc, GUIDE, PNG, read, type Setup, withSetup } from "./draft-fixture.ts";

const INTRO = "= Intro\n";
const INTRO_CHANGED = "= Intro\n\nMore.\n";
const NEW = "asciidoc-editor/2026-12-19-guide";

async function saveBoth(s: Setup) {
  const guide = `${CHANGED}\nimage::images/a.png[]\n`;
  assert(
    (await s.service.save("guide.adoc", s.base, guide, [{ path: "images/a.png", bytes: PNG }])).ok,
  );
  assert((await s.service.save("intro.adoc", await revisionOf(enc(INTRO)), INTRO_CHANGED)).ok);
}

/** The remote refuses every push to main, as a protected branch does. */
async function protectMain(s: Setup) {
  const hook = `${s.f.remote}/hooks/pre-receive`;
  await Deno.writeTextFile(
    hook,
    '#!/bin/sh\nwhile read old new ref; do [ "$ref" = refs/heads/main ] && exit 1; done\nexit 0\n',
  );
  await Deno.chmod(hook, 0o755);
}

const remoteBranches = (s: Setup) =>
  s.f.git(s.f.remote, "for-each-ref", "--format=%(refname:short) %(objectname)");

Deno.test("UC-14 5a, BR-50, BR-108: a refused publish goes to a new branch; the clone keeps its branch", () =>
  withSetup(async (s) => {
    await saveBoth(s);
    await protectMain(s);
    const head = s.f.git(s.f.clone, "rev-parse", "HEAD");
    const main = s.f.git(s.f.remote, "rev-parse", "main");
    const paths = ["guide.adoc", "intro.adoc"];
    assertEquals(await s.service.publish({ message: "Explain", paths }), {
      ok: false,
      error: "REMOTE_REJECTED",
      reason: "pre-receive hook declined",
    });
    const result = await s.service.publish({ message: "Explain", paths, branch: NEW });
    assert(result.ok, JSON.stringify(result));
    assertEquals(
      { branch: result.branch, adopted: result.adopted, reason: result.reason },
      { branch: NEW, adopted: false, reason: undefined },
    );
    assertEquals(result.remote, "a local folder");
    // One commit on main's tip, with both documents and the picture; main unchanged (BR-50).
    assertEquals(s.f.git(s.f.remote, "rev-parse", NEW), result.commit);
    assertEquals(s.f.git(s.f.remote, "rev-parse", `${NEW}~1`), main);
    assertEquals(s.f.git(s.f.remote, "rev-parse", "main"), main);
    assertEquals(
      s.f.git(s.f.remote, "diff", "--name-only", main, NEW).split("\n"),
      ["guide.adoc", "images/a.png", "intro.adoc"],
    );
    // BR-108: the clone keeps its branch; the documents have the bytes of HEAD again.
    assertEquals(s.f.git(s.f.clone, "rev-parse", "HEAD"), head);
    assertEquals(s.f.git(s.f.clone, "symbolic-ref", "--short", "HEAD"), "main");
    assertEquals(await read(s.f, "guide.adoc"), GUIDE);
    assertEquals(await read(s.f, "intro.adoc"), INTRO);
    // The picture stays, untracked, as an unused picture entry.
    assertEquals(await Deno.readFile(`${s.f.clone}/images/a.png`), PNG);
    const list = await s.service.list();
    assert(list.ok);
    assertEquals(list.drafts.map((d) => d.path), ["images/a.png"]);
  }));

Deno.test("BR-50, SUC-16 step 8: an existing branch answers BRANCH_TAKEN and stays as it was", () =>
  withSetup(async (s) => {
    await saveBoth(s);
    s.f.git(s.f.clone, "push", "--quiet", "origin", `HEAD:refs/heads/${NEW}`);
    const before = remoteBranches(s);
    const record = JSON.stringify(await s.record());
    const result = await s.service.publish({ message: "M", paths: ["guide.adoc"], branch: NEW });
    assertEquals(result, { ok: false, error: "BRANCH_TAKEN" });
    assertEquals(remoteBranches(s), before);
    assertEquals(JSON.stringify(await s.record()), record);
    assertEquals(await read(s.f, "intro.adoc"), INTRO_CHANGED);
  }));

Deno.test("VR-26: an invalid branch name is refused before anything runs", () =>
  withSetup(async (s) => {
    await saveBoth(s);
    const before = remoteBranches(s);
    for (
      const branch of ["main", "asciidoc-editor/", "asciidoc-editor/a..b", "asciidoc-editor/x y"]
    ) {
      const r = await s.service.publish({ message: "M", paths: ["guide.adoc"], branch });
      assertEquals(r.ok ? "ok" : r.error, "INVALID_REQUEST", branch);
    }
    assertEquals(remoteBranches(s), before);
  }));

Deno.test("VR-26: a name git refuses is refused, even when it passes the editor's rules", () =>
  withSetup(
    async (s) => {
      await saveBoth(s);
      const before = remoteBranches(s);
      const r = await s.service.publish({ message: "M", paths: ["guide.adoc"], branch: NEW });
      assertEquals(r.ok ? "ok" : r.error, "INVALID_REQUEST");
      assertEquals(remoteBranches(s), before);
    },
    (wc) => {
      wc.branchNameValid = () => Promise.resolve(false);
      return wc;
    },
  ));

Deno.test("UC-14 5c: a lost answer to a push to a new branch counts if the branch has the commit", () =>
  withSetup(
    async (s) => {
      await saveBoth(s);
      const result = await s.service.publish({ message: "M", paths: ["guide.adoc"], branch: NEW });
      assert(result.ok, JSON.stringify(result));
      assertEquals(s.f.git(s.f.remote, "rev-parse", NEW), result.commit);
      assertEquals(await read(s.f, "guide.adoc"), GUIDE);
    },
    (wc) => {
      const push = wc.push.bind(wc);
      wc.push = async (commit, target) => {
        await push(commit, target);
        return { kind: "unreachable" };
      };
      return wc;
    },
  ));

Deno.test("UC-14 5c: a lost push to a new branch that never arrived changes nothing", () =>
  withSetup(
    async (s) => {
      await saveBoth(s);
      const record = JSON.stringify(await s.record());
      const result = await s.service.publish({ message: "M", paths: ["guide.adoc"], branch: NEW });
      assertEquals(result, { ok: false, error: "REMOTE_UNREACHABLE" });
      assertEquals(JSON.stringify(await s.record()), record);
      assertEquals(await read(s.f, "guide.adoc"), `${CHANGED}\nimage::images/a.png[]\n`);
    },
    (wc) => {
      wc.push = () => Promise.resolve({ kind: "unreachable" });
      return wc;
    },
  ));

Deno.test("UC-14 5c: a branch that holds another commit after a lost answer is no success", () =>
  withSetup(
    async (s) => {
      await saveBoth(s);
      const result = await s.service.publish({ message: "M", paths: ["guide.adoc"], branch: NEW });
      assertEquals(result, { ok: false, error: "REMOTE_UNREACHABLE" });
    },
    (wc) => {
      wc.push = () => Promise.resolve({ kind: "unreachable" });
      wc.remoteBranchTip = () => Promise.resolve({ kind: "found", tip: "0".repeat(40) });
      return wc;
    },
  ));

Deno.test("T-029, BR-52: the answer names the remote without credentials", () =>
  withSetup(
    async (s) => {
      await saveBoth(s);
      const result = await s.service.publish({ message: "M", paths: ["guide.adoc"], branch: NEW });
      assert(result.ok, JSON.stringify(result));
      assertEquals(result.remote, "git.example.com/team/docs.git");
      const all = s.lines.join("\n");
      assert(!all.includes("hunter2"), all);
    },
    (wc) => {
      wc.remoteUrl = () => Promise.resolve("https://ann:hunter2@git.example.com/team/docs.git");
      return wc;
    },
  ));

Deno.test("BR-81: a remote that cannot be read after the push still answers published", () =>
  withSetup(
    async (s) => {
      await saveBoth(s);
      const result = await s.service.publish({ message: "M", paths: ["guide.adoc"], branch: NEW });
      assert(result.ok, JSON.stringify(result));
      assertEquals(result.remote, "a remote");
    },
    (wc) => {
      wc.remoteUrl = () => Promise.reject(new Error("config broke"));
      return wc;
    },
  ));

Deno.test("BR-82, BR-129: a publish to a new branch is logged with both branches, never the message", () =>
  withSetup(async (s) => {
    await saveBoth(s);
    const result = await s.service.publish({
      message: "Secret plan",
      paths: ["guide.adoc"],
      branch: NEW,
    });
    assert(result.ok);
    const line = s.lines.find((l) => l.startsWith("publish "))!;
    assertEquals(line, `publish guide.adoc on main: ${result.commit} to new branch ${NEW}`);
    assert(!s.lines.join("\n").includes("Secret plan"));
  }));

let clone = "";

Deno.test("BR-108: a document changed after the push keeps its new bytes", () =>
  withSetup(
    async (s) => {
      clone = s.f.clone;
      await saveBoth(s);
      const result = await s.service.publish({ message: "M", paths: ["intro.adoc"], branch: NEW });
      assert(result.ok, JSON.stringify(result));
      assertEquals(await read(s.f, "intro.adoc"), "changed meanwhile\n");
    },
    (wc) => {
      const push = wc.push.bind(wc);
      wc.push = async (commit, target) => {
        const pushed = await push(commit, target);
        await Deno.writeTextFile(`${clone}/intro.adoc`, "changed meanwhile\n");
        return pushed;
      };
      return wc;
    },
  ));

Deno.test("BR-89: a branch switch during the publish never sends the new branch to another remote", () =>
  withSetup(
    async (s) => {
      clone = s.f.clone;
      await saveBoth(s);
      const other = `${s.f.dir}/other.git`;
      s.f.git(s.f.dir, "init", "--quiet", "--bare", other);
      s.f.git(s.f.clone, "remote", "add", "other", other);
      s.f.git(s.f.clone, "push", "--quiet", "other", "HEAD:refs/heads/main");
      s.f.git(s.f.clone, "fetch", "--quiet", "other");
      const result = await s.service.publish({ message: "M", paths: ["guide.adoc"], branch: NEW });
      assert(result.ok, JSON.stringify(result));
      assertEquals(s.f.git(s.f.remote, "rev-parse", NEW), result.commit);
      assertEquals(s.f.git(other, "for-each-ref", "--format=%(refname)"), "refs/heads/main");
    },
    (wc) => {
      const push = wc.push.bind(wc);
      wc.push = (commit, target) => {
        // The developer switches to a branch of another remote while the push starts.
        new Deno.Command("git", {
          args: ["checkout", "--quiet", "-b", "side", "--track", "other/main"],
          cwd: clone,
        }).outputSync();
        return push(commit, target);
      };
      return wc;
    },
  ));
