// SUC-16, UC-14: the Draft Service publishes drafts against a real `git` with a local bare remote.
import { assert, assertEquals, assertFalse } from "@std/assert";
import type { GitWorkingCopy } from "../src/adapters/git-working-copy.ts";
import { revisionOf } from "../src/domain/document-service.ts";
import { cleanReason, logged, overBudget } from "../src/domain/publish.ts";
import {
  CHANGED,
  developerPushes,
  enc,
  GUIDE,
  PNG,
  read,
  type Setup,
  withSetup,
} from "./draft-fixture.ts";
import type { Fixture } from "./git-fixture.ts";

const INTRO = "= Intro\n";
/** The fixture of the running test, for push hooks set up before it exists. */
let fixture: Fixture | undefined;
const INTRO_CHANGED = "= Intro\n\nMore.\n";

/** Saves drafts of guide.adoc and intro.adoc (the background of publish.feature). */
async function saveBoth(s: Setup) {
  assert((await s.service.save("guide.adoc", s.base, CHANGED)).ok);
  assert((await s.service.save("intro.adoc", await revisionOf(enc(INTRO)), INTRO_CHANGED)).ok);
}

/** What a failed publish must leave as it was (BR-48): branch, index, files, record, remote. */
async function untouched(s: Setup) {
  const [head, tree, remote] = s.gitHeads().split(" ");
  return {
    head,
    tree,
    remote,
    guide: await read(s.f, "guide.adoc"),
    intro: await read(s.f, "intro.adoc"),
    record: JSON.stringify(await s.record()),
  };
}

/** Runs `before` ahead of each push the service makes. */
function beforeEachPush(before: (n: number) => void) {
  return (wc: GitWorkingCopy) => {
    const push = wc.push.bind(wc);
    let n = 0;
    wc.push = (commit, target) => {
      before(n++);
      return push(commit, target);
    };
    return wc;
  };
}

const remoteLog = (f: Fixture, n: number) =>
  f.git(f.remote, "log", `-${n}`, "--format=%s", "main").split("\n");

Deno.test("publish.feature: The chosen drafts become one commit on the branch (backend)", () =>
  withSetup(async (s) => {
    await saveBoth(s);
    await Deno.writeTextFile(`${s.f.clone}/notes.txt`, "notes\n");
    s.f.git(s.f.clone, "add", "notes.txt");
    const result = await s.service.publish({
      message: "Explain the setup",
      paths: ["guide.adoc"],
    });
    assert(result.ok, JSON.stringify(result));
    assertEquals(result.adopted, true);
    assertEquals(result.branch, "main");
    assertEquals(remoteLog(s.f, 1), ["Explain the setup"]);
    assertEquals(s.f.git(s.f.remote, "rev-parse", "main"), result.commit);
    assertEquals(
      s.f.git(s.f.remote, "diff", "--name-only", `${result.commit}~1`, result.commit),
      "guide.adoc",
    );
    assertEquals(s.f.git(s.f.clone, "diff", "--cached", "--name-only"), "notes.txt");
    assertEquals(s.f.git(s.f.clone, "rev-parse", "HEAD"), result.commit);
    const list = await s.service.list();
    assert(list.ok);
    assertEquals(list.drafts.map((d) => d.path), ["intro.adoc"]);
  }));

Deno.test("publish.feature: A publish brings along the pictures the chosen documents refer to (backend)", () =>
  withSetup(async (s) => {
    const guide = `${CHANGED}\nimage::images/a.png[]\n`;
    const intro = `${INTRO}\nimage::images/b.png[]\n`;
    assert(
      (await s.service.save("guide.adoc", s.base, guide, [{ path: "images/a.png", bytes: PNG }]))
        .ok,
    );
    assert(
      (await s.service.save("intro.adoc", await revisionOf(enc(INTRO)), intro, [
        { path: "images/b.png", bytes: PNG },
      ])).ok,
    );
    const result = await s.service.publish({ message: "Pictures", paths: ["guide.adoc"] });
    assert(result.ok, JSON.stringify(result));
    assertEquals(
      s.f.git(s.f.remote, "diff", "--name-only", `${result.commit}~1`, result.commit).split("\n"),
      ["guide.adoc", "images/a.png"],
    );
    // The picture's bytes exactly, without a text filter.
    assertEquals(
      s.f.git(s.f.remote, "rev-parse", `${result.commit}:images/a.png`),
      s.f.git(s.f.clone, "hash-object", "--no-filters", "images/a.png"),
    );
    const list = await s.service.list();
    assert(list.ok);
    assertEquals(list.drafts.map((d) => d.path), ["images/b.png", "intro.adoc"]);
  }));

Deno.test("publish.feature: Drafts saved on another branch are not published there (backend)", () =>
  withSetup(async (s) => {
    await saveBoth(s);
    const before = await s.record();
    s.f.git(s.f.clone, "checkout", "--quiet", "-b", "release", "--track", "origin/main");
    assertEquals(await s.service.publish({ message: "M", paths: ["guide.adoc", "intro.adoc"] }), {
      ok: false,
      error: "TARGET_CHANGED",
      paths: ["guide.adoc", "intro.adoc"],
      branch: "release",
    });
    assertEquals(await s.record(), before);
  }));

Deno.test("BR-89: drafts saved for another upstream of the same branch are not published", () =>
  withSetup(async (s) => {
    await saveBoth(s);
    s.f.git(s.f.clone, "push", "--quiet", "origin", "HEAD:refs/heads/other");
    s.f.git(s.f.clone, "fetch", "--quiet", "origin");
    s.f.git(s.f.clone, "branch", "--quiet", "--set-upstream-to=origin/other");
    const before = await untouched(s);
    assertEquals(await s.service.publish({ message: "M", paths: ["guide.adoc"] }), {
      ok: false,
      error: "TARGET_CHANGED",
      paths: ["guide.adoc"],
      branch: "main",
    });
    assertEquals(await untouched(s), before);
  }));

Deno.test("UC-14 5c: a lost answer whose commit never arrived changes nothing", () =>
  withSetup(
    async (s) => {
      await saveBoth(s);
      const before = await untouched(s);
      assertEquals(await s.service.publish({ message: "Lost", paths: ["guide.adoc"] }), {
        ok: false,
        error: "REMOTE_UNREACHABLE",
      });
      assertEquals(await untouched(s), before);
      assertEquals(await listed(s), ["guide.adoc", "intro.adoc"]);
    },
    (wc) => {
      // The push gives no answer and the remote never got the commit; the check reaches it.
      wc.push = () => Promise.resolve({ kind: "unreachable" });
      return wc;
    },
  ));

Deno.test("epic-review-r3.feature: A full queue refuses the draft list (BR-75: saves, discards and publishes too)", () => {
  let open = () => {};
  const gate = new Promise<void>((resolve) => open = resolve);
  return withSetup(
    async (s) => {
      await saveBoth(s);
      const INTRO_REVISION = await revisionOf(enc("= Intro\n"));
      const order: string[] = [];
      const publishing = s.service.publish({ message: "P", paths: ["guide.adoc"] })
        .then((r) => {
          order.push("publish");
          return r;
        });
      await new Promise((r) => setTimeout(r, 50));
      const saves = Array.from(
        { length: 8 },
        (_, i) =>
          s.service.save("intro.adoc", INTRO_REVISION, `= Intro ${i}\n`).then((r) => {
            order.push(`save ${i}`);
            return r;
          }),
      );
      // Eight wait; the ninth request of any kind is refused at once.
      assertEquals(await s.service.save("intro.adoc", INTRO_REVISION, "= X\n"), {
        ok: false,
        error: "BUSY",
      });
      assertEquals(await s.service.discard("intro.adoc", INTRO_REVISION), {
        ok: false,
        error: "BUSY",
      });
      assertEquals(await s.service.publish({ message: "Q", paths: ["intro.adoc"] }), {
        ok: false,
        error: "BUSY",
      });
      // BR-138: the list waits in the same queue, so it is refused too (ATAM A-01).
      assertEquals(await s.service.list(), { ok: false, error: "BUSY" });
      open();
      assert((await publishing).ok);
      await Promise.all(saves);
      assertEquals(order, ["publish", ...Array.from({ length: 8 }, (_, i) => `save ${i}`)]);
    },
    (wc) => {
      const fetchUpstream = wc.fetchUpstream.bind(wc);
      wc.fetchUpstream = async (target) => {
        await gate;
        return fetchUpstream(target);
      };
      return wc;
    },
  );
});

Deno.test("publish.feature: A branch that moved for another file between fetch and push is no conflict (backend)", () =>
  withSetup(
    async (s) => {
      fixture = s.f;
      await saveBoth(s);
      const result = await s.service.publish({
        message: "Writer",
        paths: ["guide.adoc", "intro.adoc"],
      });
      assert(result.ok, JSON.stringify(result));
      assertEquals(remoteLog(s.f, 2), ["Writer", "dev"]);
      assertEquals(await read(s.f, "other.adoc"), "= Other\n");
    },
    beforeEachPush((n) => {
      if (n === 0) developerPushes(fixture!, "other.adoc", "= Other\n");
    }),
  ));

Deno.test("publish.feature: A branch that keeps moving answers busy (backend)", () =>
  withSetup(
    async (s) => {
      fixture = s.f;
      await saveBoth(s);
      const before = await untouched(s);
      const result = await s.service.publish({ message: "W", paths: ["guide.adoc", "intro.adoc"] });
      assertEquals(result, { ok: false, error: "BUSY" });
      // Only the developers moved the remote, once before each of the two pushes.
      assertEquals({ ...(await untouched(s)), remote: "" }, { ...before, remote: "" });
      assertEquals(remoteLog(s.f, 3), ["dev", "dev", "add guide"]);
    },
    beforeEachPush((n) => developerPushes(fixture!, `other-${n}.adoc`, "= Other\n")),
  ));

Deno.test("publish.feature: An unreachable remote changes nothing (backend)", () =>
  withSetup(async (s) => {
    await saveBoth(s);
    const before = await untouched(s);
    s.f.git(s.f.clone, "remote", "set-url", "origin", `${s.f.dir}/gone.git`);
    const result = await s.service.publish({ message: "W", paths: ["guide.adoc", "intro.adoc"] });
    assertEquals(result, { ok: false, error: "REMOTE_UNREACHABLE" });
    assertEquals(await untouched(s), before);
  }));

Deno.test("publish.feature: A failing signature changes nothing (backend)", () =>
  withSetup(async (s) => {
    await saveBoth(s);
    s.f.git(s.f.clone, "config", "commit.gpgSign", "true");
    // A program only the trusted global configuration may name (BR-132); the clone's is refused.
    await Deno.writeTextFile(`${s.home}/.gitconfig`, "[gpg]\n\tprogram = false\n");
    const before = await untouched(s);
    const result = await s.service.publish({ message: "W", paths: ["guide.adoc", "intro.adoc"] });
    assertEquals(result, {
      ok: false,
      error: "WORKING_COPY_NOT_READY",
      detail: "signing-failed",
    });
    assertEquals(await untouched(s), before);
  }));

Deno.test("publish.feature: A push whose answer is lost counts as done if the remote has the commit (backend)", () =>
  withSetup(
    async (s) => {
      await saveBoth(s);
      const result = await s.service.publish({
        message: "Lost answer",
        paths: ["guide.adoc", "intro.adoc"],
      });
      assert(result.ok, JSON.stringify(result));
      assertEquals(remoteLog(s.f, 1), ["Lost answer"]);
      const list = await s.service.list();
      assert(list.ok);
      assertEquals(list.drafts, []);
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

Deno.test("publish.feature: A clone that cannot take the commit over is behind (backend)", () =>
  withSetup(async (s) => {
    assert((await s.service.save("guide.adoc", s.base, CHANGED)).ok);
    developerPushes(s.f, "intro.adoc", "= Intro\n\nBy a colleague.\n");
    await Deno.writeTextFile(`${s.f.clone}/intro.adoc`, "= Intro\n\nUncommitted.\n");
    const head = s.f.git(s.f.clone, "rev-parse", "HEAD");
    const result = await s.service.publish({ message: "W", paths: ["guide.adoc"] });
    assert(result.ok, JSON.stringify(result));
    assertEquals([result.adopted, result.reason], [false, "behind"]);
    assertEquals(s.f.git(s.f.remote, "rev-parse", "main"), result.commit);
    assertEquals(s.f.git(s.f.clone, "rev-parse", "HEAD"), head);
    assertEquals(await read(s.f, "intro.adoc"), "= Intro\n\nUncommitted.\n");
    assertEquals(await read(s.f, "guide.adoc"), GUIDE, "back to HEAD (BR-120)");
    const list = await s.service.list();
    assert(list.ok);
    assertEquals(list.drafts, []);
    // Once the developer's own change is out of the way, a pull brings the writer's text.
    s.f.git(s.f.clone, "stash", "--quiet");
    s.f.git(s.f.clone, "pull", "--quiet", "--ff-only");
    assertEquals(await read(s.f, "guide.adoc"), CHANGED);
  }));

Deno.test("publish.feature: Local commits of the developer never go out with a publish (backend)", () =>
  withSetup(async (s) => {
    assert((await s.service.save("guide.adoc", s.base, CHANGED)).ok);
    const tip = s.f.git(s.f.remote, "rev-parse", "main");
    s.f.git(s.f.clone, "commit", "--quiet", "--allow-empty", "-m", "local");
    const result = await s.service.publish({ message: "W", paths: ["guide.adoc"] });
    assert(result.ok, JSON.stringify(result));
    assertEquals([result.adopted, result.reason], [false, "diverged"]);
    assertEquals(s.f.git(s.f.remote, "rev-parse", `${result.commit}~1`), tip);
    assertEquals(remoteLog(s.f, 2), ["W", "add guide"]);
    assertEquals(await read(s.f, "guide.adoc"), GUIDE);
  }));

Deno.test("publish.feature: A draft changed outside the editor is not published (backend)", () =>
  withSetup(async (s) => {
    await saveBoth(s);
    await Deno.writeTextFile(`${s.f.clone}/guide.adoc`, "= Guide\n\nBy the developer.\n");
    const before = await untouched(s);
    assertEquals(await s.service.publish({ message: "W", paths: ["guide.adoc"] }), {
      ok: false,
      error: "DRAFT_CHANGED",
      paths: ["guide.adoc"],
    });
    assertEquals(await untouched(s), before);
  }));

Deno.test("publish.feature: A path without a draft is refused (backend)", () =>
  withSetup(async (s) => {
    await saveBoth(s);
    const before = await untouched(s);
    assertEquals(await s.service.publish({ message: "W", paths: ["notes.txt"] }), {
      ok: false,
      error: "NOT_A_DRAFT",
      path: "notes.txt",
    });
    assertEquals(await untouched(s), before);
  }));

Deno.test("publish.feature: A publish is logged without message, content or credentials (backend)", () =>
  withSetup(async (s) => {
    await saveBoth(s);
    const result = await s.service.publish({ message: "Secret plan", paths: ["guide.adoc"] });
    assert(result.ok);
    const line = s.lines.find((l) => l.startsWith("publish "))!;
    assertEquals(line, `publish guide.adoc on main: ${result.commit} adopted`);
    s.f.git(s.f.clone, "remote", "set-url", "origin", "https://ann:hunter2@127.0.0.1:9/x.git");
    await s.service.publish({ message: "Secret plan", paths: ["intro.adoc"] });
    // The adapter's lines too: the failed fetch names the remote URL.
    const all = s.lines.join("\n");
    assert(all.includes("fetch failed"), all);
    for (const secret of ["Secret plan", "New text", "More.", "hunter2"]) {
      assertFalse(all.includes(secret), secret);
    }
    assert(all.includes("publish intro.adoc on main: REMOTE_UNREACHABLE"), all);
  }));

Deno.test("BR-82, BR-130: a refused push logs the branch and the escaped reason", () =>
  withSetup(async (s) => {
    await saveBoth(s);
    const hook = `${s.f.remote}/hooks/pre-receive`;
    await Deno.writeTextFile(hook, "#!/bin/sh\nprintf 'no \\033[31mway\\r\\n' >&2\nexit 1\n");
    await Deno.chmod(hook, 0o755);
    const result = await s.service.publish({ message: "W", paths: ["guide.adoc"] });
    assertEquals(result.ok ? "ok" : result.error, "REMOTE_REJECTED");
    const all = s.lines.join("\n");
    // deno-lint-ignore no-control-regex
    assertFalse(/[\u0000-\u0009\u000b-\u001f\u007f]/.test(all), JSON.stringify(all));
    assert(all.includes("\\u001b[31mway"), all);
    assert(
      all.includes("publish guide.adoc on main: REMOTE_REJECTED (pre-receive hook declined)"),
      all,
    );
  }));

Deno.test("BR-49: a document the remote changed since its base answers CHANGED_BY_OTHERS", () =>
  withSetup(async (s) => {
    await saveBoth(s);
    developerPushes(s.f, "guide.adoc", "= Guide\n\nBy a colleague.\n");
    const before = await untouched(s);
    const result = await s.service.publish({ message: "W", paths: ["guide.adoc", "intro.adoc"] });
    assert(!result.ok && result.error === "CHANGED_BY_OTHERS", JSON.stringify(result));
    assertEquals(result.more, false);
    assertEquals(result.documents.map((d) => d.path), ["guide.adoc"]);
    const [doc] = result.documents;
    assertEquals(doc.base, { content: GUIDE, revision: await revisionOf(enc(GUIDE)) });
    assertEquals(doc.latest?.content, "= Guide\n\nBy a colleague.\n");
    assertEquals(doc.latest?.commit, s.f.git(s.f.remote, "rev-parse", "main"));
    assertEquals({ ...(await untouched(s)), remote: "" }, { ...before, remote: "" });
  }));

Deno.test("BR-46: a picture changed outside the editor is not published", () =>
  withSetup(async (s) => {
    const guide = `${CHANGED}\nimage::images/a.png[]\n`;
    assert(
      (await s.service.save("guide.adoc", s.base, guide, [{ path: "images/a.png", bytes: PNG }]))
        .ok,
    );
    await Deno.writeFile(`${s.f.clone}/images/a.png`, new Uint8Array([1, 2, 3]));
    const before = await untouched(s);
    assertEquals(await s.service.publish({ message: "W", paths: ["guide.adoc"] }), {
      ok: false,
      error: "DRAFT_CHANGED",
      paths: ["images/a.png"],
    });
    assertEquals(await untouched(s), before);
  }));

Deno.test("BR-139: a remote history rewritten after the save counts as local commits", () =>
  withSetup(async (s) => {
    await saveBoth(s);
    // Same tree, other commit: the base is no ancestor of the tip although no blob differs.
    const other = `${s.f.dir}/rewriter`;
    s.f.git(s.f.dir, "clone", "--quiet", s.f.remote, other);
    s.f.git(
      other,
      "-c",
      "user.name=D",
      "-c",
      "user.email=d@x",
      "commit",
      "-q",
      "--amend",
      "-m",
      "x",
    );
    s.f.git(other, "push", "--quiet", "--force", "origin", "HEAD:main");
    // The remote no longer holds the commits that brought the draft's base: a developer decides.
    const result = await s.service.publish({ message: "W", paths: ["guide.adoc"] });
    assertEquals(result.ok ? "ok" : result.error, "LOCAL_COMMITS");
  }));

Deno.test("BR-49: a remote history that shares no commit with the base counts as changed", () =>
  withSetup(async (s) => {
    await saveBoth(s);
    const other = `${s.f.dir}/rewriter`;
    s.f.git(s.f.dir, "clone", "--quiet", s.f.remote, other);
    s.f.git(other, "checkout", "-q", "--orphan", "fresh");
    s.f.git(other, "-c", "user.name=D", "-c", "user.email=d@x", "commit", "-q", "-m", "fresh");
    s.f.git(other, "push", "--quiet", "--force", "origin", "fresh:main");
    const result = await s.service.publish({ message: "W", paths: ["guide.adoc"] });
    assertEquals(result.ok ? "ok" : result.error, "CHANGED_BY_OTHERS");
  }));

Deno.test("BR-71: a refused push answers REMOTE_REJECTED with the cleaned reason", () =>
  withSetup(async (s) => {
    await saveBoth(s);
    const hook = `${s.f.remote}/hooks/pre-receive`;
    await Deno.writeTextFile(hook, "#!/bin/sh\nexit 1\n");
    await Deno.chmod(hook, 0o755);
    const before = await untouched(s);
    assertEquals(await s.service.publish({ message: "W", paths: ["guide.adoc"] }), {
      ok: false,
      error: "REMOTE_REJECTED",
      reason: "pre-receive hook declined",
    });
    assertEquals(await untouched(s), before);
  }));

Deno.test("VR-25: an invalid message or request is refused before anything runs", () =>
  withSetup(async (s) => {
    for (
      const body of [
        { message: "", paths: ["guide.adoc"] },
        { message: "M", paths: [] },
        { message: "M", paths: [""] },
        { message: "M", paths: ["x".repeat(4097)] },
      ]
    ) {
      const r = await s.service.publish(body);
      assertEquals(r.ok ? "ok" : r.error, "INVALID_REQUEST", JSON.stringify(body));
    }
    const twice = await s.service.publish({ message: "M", paths: ["guide.adoc", "Guide.adoc"] });
    assertEquals(twice.ok ? "ok" : twice.error, "INVALID_REQUEST");
    const many = Array.from({ length: 101 }, (_, i) => `d${i}.adoc`);
    assertEquals(await s.service.publish({ message: "M", paths: many }), {
      ok: false,
      error: "TOO_LARGE",
    });
  }));

Deno.test("#107, S-05: the service stops reading once the change set passes 64 MiB", () =>
  withSetup(async (s) => {
    const names = Array.from({ length: 8 }, (_, i) => `big${i}.adoc`);
    for (const name of names) await Deno.writeTextFile(`${s.f.clone}/${name}`, "= Big\n");
    s.f.git(s.f.clone, "add", ".");
    s.f.git(s.f.clone, "commit", "--quiet", "-m", "big ones");
    s.f.git(s.f.clone, "push", "--quiet");
    // 9.5 MiB each: seven pass the budget, the eighth is never read.
    const text = `= Big\n\n${"x".repeat(9.5 * 1024 * 1024)}\n`;
    for (const name of names) {
      assert((await s.service.save(name, await revisionOf(enc("= Big\n")), text)).ok, name);
    }
    let reads = 0;
    const read = s.wc.readDocument.bind(s.wc);
    s.wc.readDocument = (path, max) => {
      reads++;
      return read(path, max);
    };
    const before = await untouched(s);
    assertEquals(await s.service.publish({ message: "Big", paths: names }), {
      ok: false,
      error: "TOO_LARGE",
    });
    // The reconciliation reads each draft once (BR-97); the change set stops after seven.
    assertEquals(reads, 8 + 7);
    assertEquals(await untouched(s), before);
  }));

Deno.test("#107: a change set of more than 100 paths or 64 MiB is too large", () => {
  assertFalse(overBudget(Array(100).fill(1)));
  assert(overBudget(Array(101).fill(1)));
  assertFalse(overBudget([64 * 1024 * 1024]));
  assert(overBudget([64 * 1024 * 1024, 1]));
});

Deno.test("SUC-16 step 8: the reason loses control and format characters and is cut at 500", () => {
  assertEquals(cleanReason("protected\u202e\u001b[31m branch\u2028"), "protected[31m branch");
  assertEquals([...cleanReason("😀".repeat(600))].length, 500);
  assertEquals(logged("a\u001bb\u202e"), "a\\u001bb\\u202e");
});

Deno.test("BR-89, SUC-16 step 2: a branch switch during the publish never sends the drafts elsewhere", () =>
  withSetup(
    async (s) => {
      fixture = s.f;
      s.f.git(s.f.clone, "push", "--quiet", "origin", "main:release");
      s.f.git(s.f.clone, "branch", "--quiet", "--track", "rel", "origin/release");
      const release = s.f.git(s.f.remote, "rev-parse", "release");
      assert((await s.service.save("guide.adoc", s.base, CHANGED)).ok);
      const result = await s.service.publish({ message: "Explain", paths: ["guide.adoc"] });
      assert(result.ok, JSON.stringify(result));
      assertEquals(result.branch, "main");
      assertEquals(s.f.git(s.f.remote, "rev-parse", "main"), result.commit);
      assertEquals(s.f.git(s.f.remote, "rev-parse", "release"), release);
      assertEquals(s.f.git(s.f.clone, "rev-parse", "rel"), release);
      // The checked-out branch is not the target: the clone does not take the commit over.
      assertEquals(result.adopted, false);
    },
    (wc) => {
      const fetchUpstream = wc.fetchUpstream.bind(wc);
      let switched = false;
      wc.fetchUpstream = (...args) => {
        if (!switched) {
          switched = true;
          fixture!.git(fixture!.clone, "switch", "--quiet", "rel");
        }
        return fetchUpstream(...args);
      };
      return wc;
    },
  ));

const listed = async (s: Setup) => {
  const list = await s.service.list();
  assert(list.ok);
  return list.drafts.map((d) => d.path);
};

Deno.test("BR-97, QS-30: entries a publish could not remove after the push count as published", () =>
  withSetup(async (s) => {
    await saveBoth(s);
    const before = await Deno.readTextFile(s.recordPath);
    const result = await s.service.publish({ message: "Explain", paths: ["guide.adoc"] });
    assert(result.ok && result.adopted);
    // Killed after the push: the record still names guide.adoc.
    await Deno.writeTextFile(s.recordPath, before);
    assertEquals(await listed(s), ["intro.adoc"]);
    assertEquals((await s.record()).map((e) => e.path), ["intro.adoc"]);
  }));

Deno.test("BR-97, UC-14 5c: a lost answer whose check failed is found published at the next publish", () =>
  withSetup(
    async (s) => {
      fixture = s.f;
      await saveBoth(s);
      const lost = await s.service.publish({ message: "Explain", paths: ["guide.adoc"] });
      assertEquals(lost, { ok: false, error: "REMOTE_UNREACHABLE" });
      const landed = s.f.git(s.f.remote, "rev-parse", "main");
      assertEquals(await listed(s), ["guide.adoc", "intro.adoc"]);
      const again = await s.service.publish({
        message: "More",
        paths: ["guide.adoc", "intro.adoc"],
      });
      assert(again.ok, JSON.stringify(again));
      // guide.adoc is on the remote already: the new commit brings intro.adoc only.
      assertEquals(s.f.git(s.f.remote, "rev-parse", "main~1"), landed);
      assertEquals(
        s.f.git(s.f.remote, "diff", "--name-only", landed, again.commit),
        "intro.adoc",
      );
      assertEquals(await listed(s), []);
    },
    (wc) => {
      const push = wc.push.bind(wc);
      const fetchUpstream = wc.fetchUpstream.bind(wc);
      let pushes = 0;
      let fetches = 0;
      // The first push lands, but the clone never learns of it: its tracking branch stays.
      // (Newer Git moves the tracking branch even for a push by the remote's address.)
      wc.push = (commit, target) => {
        if (pushes++ > 0) return push(commit, target);
        const tracking = fixture!.git(fixture!.clone, "rev-parse", "refs/remotes/origin/main");
        fixture!.git(
          fixture!.clone,
          "push",
          "--quiet",
          fixture!.remote,
          `${commit}:refs/heads/main`,
        );
        fixture!.git(fixture!.clone, "update-ref", "refs/remotes/origin/main", tracking);
        return Promise.resolve({ kind: "unreachable" });
      };
      // The check after the lost answer cannot reach the remote either.
      wc.fetchUpstream = (target) =>
        fetches++ === 1 ? Promise.resolve({ kind: "unreachable" }) : fetchUpstream(target);
      return wc;
    },
  ));

Deno.test("BR-97: a draft saved back to its original text is no draft any more", () =>
  withSetup(async (s) => {
    const saved = await s.service.save("guide.adoc", s.base, CHANGED);
    assert(saved.ok);
    assert((await s.service.save("guide.adoc", saved.revision, GUIDE)).ok);
    assertEquals(await listed(s), []);
    assertEquals(
      await s.service.publish({ message: "Nothing", paths: ["guide.adoc"] }),
      { ok: false, error: "NOT_A_DRAFT", path: "guide.adoc" },
    );
    assertEquals(remoteLog(s.f, 1), ["add guide"]);
  }));

Deno.test("BR-81: a record that cannot be written after the push still answers published", () =>
  withSetup(async (s) => {
    await saveBoth(s);
    const store = (s.service as unknown as { store: { write: () => Promise<never> } }).store;
    const write = store.write.bind(store);
    let writes = 0;
    store.write = (...args: Parameters<typeof write>) => {
      // The removal of the published entries is the last write of a publish.
      if (writes++ === 0 && args.length > 0) throw new Error("disk full");
      return write(...args);
    };
    const result = await s.service.publish({ message: "Explain", paths: ["guide.adoc"] });
    assert(result.ok, JSON.stringify(result));
    assertEquals(await listed(s), ["intro.adoc"]);
  }));

Deno.test("BR-97, QS-30: a backend killed between push and adoption leaves no draft behind", () =>
  withSetup(
    async (s) => {
      await saveBoth(s);
      const head = s.f.git(s.f.clone, "rev-parse", "HEAD");
      const result = await s.service.publish({ message: "Explain", paths: ["guide.adoc"] });
      assertFalse(result.ok);
      // The remote and the clone's tracking branch have the commit; the clone was not adopted.
      assertEquals(s.f.git(s.f.clone, "rev-parse", "HEAD"), head);
      assertEquals(await listed(s), ["intro.adoc"]);
      // QS-30: the next status reports the clone behind its upstream, never diverged.
      assertEquals((await s.wc.gitState()).workingCopy, "behind");
    },
    (wc) => {
      const push = wc.push.bind(wc);
      wc.push = async (commit, target) => {
        await push(commit, target);
        throw new Error("killed");
      };
      return wc;
    },
  ));

Deno.test("BR-97: a draft the developer committed in the clone is no draft any more", () =>
  withSetup(async (s) => {
    await saveBoth(s);
    s.f.git(s.f.clone, "commit", "--quiet", "-m", "by hand", "--", "guide.adoc");
    assertEquals(await listed(s), ["intro.adoc"]);
  }));

Deno.test("SUC-16 step 6, VR-24: a picture name another clone took meanwhile answers NAME_TAKEN", () =>
  withSetup(async (s) => {
    const guide = `${CHANGED}\nimage::images/photo.png[]\n`;
    assert(
      (await s.service.save("guide.adoc", s.base, guide, [
        { path: "images/photo.png", bytes: PNG },
      ])).ok,
    );
    const other = `${s.f.dir}/dev`;
    s.f.git(s.f.dir, "clone", "--quiet", s.f.remote, other);
    await Deno.mkdir(`${other}/images`);
    await Deno.writeFile(`${other}/images/Photo.png`, PNG.slice(0, 40));
    s.f.git(other, "add", ".");
    s.f.git(other, "-c", "user.name=D", "-c", "user.email=d@x", "commit", "-qm", "photo");
    s.f.git(other, "push", "--quiet", "origin", "HEAD:main");
    const remote = s.f.git(s.f.remote, "rev-parse", "main");
    assertEquals(
      await s.service.publish({ message: "Pictures", paths: ["guide.adoc"] }),
      { ok: false, error: "NAME_TAKEN", path: "images/photo.png" },
    );
    assertEquals(s.f.git(s.f.remote, "rev-parse", "main"), remote);
    assertEquals(await listed(s), ["guide.adoc", "images/photo.png"]);
  }));

Deno.test("BR-68: the commit message ends with a line end, as git commit writes it", () =>
  withSetup(async (s) => {
    await saveBoth(s);
    const result = await s.service.publish({ message: "Explain\n\nWhy.", paths: ["guide.adoc"] });
    assert(result.ok);
    const object = s.f.git(s.f.clone, "cat-file", "commit", result.commit);
    assert(object.endsWith("\n\nExplain\n\nWhy."), object);
    const raw = new TextDecoder().decode(
      new Deno.Command("git", { args: ["cat-file", "commit", result.commit], cwd: s.f.clone })
        .outputSync().stdout,
    );
    assert(raw.endsWith("Why.\n"), JSON.stringify(raw.slice(-10)));
  }));

Deno.test("BR-107, BR-120: a picture another draft refers to stays when the clone keeps its version", () =>
  withSetup(async (s) => {
    const guide = `${CHANGED}\nimage::images/p.png[]\n`;
    const intro = `${INTRO}\nimage::images/p.png[]\n`;
    assert(
      (await s.service.save("guide.adoc", s.base, guide, [{ path: "images/p.png", bytes: PNG }]))
        .ok,
    );
    assert((await s.service.save("intro.adoc", await revisionOf(enc(INTRO)), intro)).ok);
    // A local commit of the developer: the clone diverges and keeps its version (D-R3-11).
    s.f.git(s.f.clone, "commit", "--quiet", "--allow-empty", "-m", "local");
    const result = await s.service.publish({ message: "Pictures", paths: ["guide.adoc"] });
    assert(result.ok && !result.adopted, JSON.stringify(result));
    assertEquals(await read(s.f, "guide.adoc"), GUIDE);
    assert(await Deno.stat(`${s.f.clone}/images/p.png`));
    const list = await s.service.list();
    assert(list.ok);
    // The branch holds the picture now, so it is no draft any more (BR-97).
    assertEquals(list.drafts.map((d) => d.path), ["intro.adoc"]);
  }));
