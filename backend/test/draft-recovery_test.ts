// R3 epic review (Fagan F-01, F-02, F-03, F-06): drafts survive a stopped backend, a published
// file does not lock the writer out, and a developer's hidden change is never taken for clean.
import { assert, assertEquals } from "@std/assert";
import { FileDraftStore } from "../src/adapters/file-draft-store.ts";
import { revisionOf } from "../src/domain/document-service.ts";
import { DraftService } from "../src/domain/draft-service.ts";
import { CHANGED, enc, GUIDE, PNG, read, type Setup, withSetup } from "./draft-fixture.ts";

const NEWER = "= Guide\n\nNewer text.\n";

async function until(check: () => Promise<boolean>) {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("condition not reached");
}

/** A backend that starts again on the same clone: a new service over the same record. */
const restarted = (s: Setup) => new DraftService(s.wc, new FileDraftStore(s.recordPath));

Deno.test("epic-review-r3.feature: A backend stopped while it saves keeps the earlier draft", () =>
  withSetup(async (s) => {
    assert((await s.service.save("guide.adoc", s.base, CHANGED)).ok);
    // The second save stops after its pending entry, before the file is renamed.
    const write = s.wc.writeDraft.bind(s.wc);
    s.wc.writeDraft = () => new Promise(() => {});
    void s.service.save("guide.adoc", await revisionOf(enc(CHANGED)), NEWER);
    await until(async () => (await s.record()).some((e) => e.pending === true));
    s.wc.writeDraft = write;
    assertEquals(await read(s.f, "guide.adoc"), CHANGED);
    const next = restarted(s);
    const list = await next.list();
    assert(list.ok, JSON.stringify(list));
    assertEquals(list.drafts.map((d) => [d.path, d.state]), [["guide.adoc", "saved"]]);
    // The earlier draft can still be saved again and published.
    assert((await next.save("guide.adoc", await revisionOf(enc(CHANGED)), NEWER)).ok);
    assert((await next.publish({ message: "W", paths: ["guide.adoc"] })).ok);
  }));

Deno.test("epic-review-r3.feature: A publish the clone did not take over before a stop returns the file", () =>
  withSetup(
    async (s) => {
      assert((await s.service.save("guide.adoc", s.base, CHANGED)).ok);
      assert(!(await s.service.publish({ message: "W", paths: ["guide.adoc"] })).ok);
      const list = await restarted(s).list();
      assert(list.ok);
      assertEquals(list.drafts, []);
      // The published file has the bytes of HEAD again: the developer's pull and the writer's
      // next save both work.
      assertEquals(await read(s.f, "guide.adoc"), GUIDE);
      assertEquals(s.f.git(s.f.clone, "status", "--porcelain"), "");
      s.f.git(s.f.clone, "merge", "--ff-only", "--quiet", "@{upstream}");
      assertEquals(await read(s.f, "guide.adoc"), CHANGED);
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

Deno.test("epic-review-r3.feature: A change hidden from Git is not a clean file", async (t) => {
  for (const flag of ["--assume-unchanged", "--skip-worktree"]) {
    await t.step(flag, () =>
      withSetup(async (s) => {
        const developers = "= Guide\n\nThe developer's private change.\n";
        await Deno.writeTextFile(`${s.f.clone}/guide.adoc`, developers);
        s.f.git(s.f.clone, "update-index", flag, "guide.adoc");
        const result = await s.service.save(
          "guide.adoc",
          await revisionOf(enc(developers)),
          CHANGED,
        );
        assertEquals(result.ok ? "saved" : result.error, "DOCUMENT_NOT_CLEAN");
        assertEquals(await read(s.f, "guide.adoc"), developers);
        assertEquals(await s.record(), []);
      }));
  }
});

Deno.test("epic-review-r3.feature: A publish the remote accepted counts when a later step fails", () =>
  withSetup(async (s) => {
    const guide = `${CHANGED}\nimage::images/p.png[]\n`;
    assert(
      (await s.service.save("guide.adoc", s.base, guide, [{ path: "images/p.png", bytes: PNG }]))
        .ok,
    );
    assert(
      (await s.service.save("intro.adoc", await revisionOf(enc("= Intro\n")), "= Intro\n\nMore.\n"))
        .ok,
    );
    const pushed = { done: false };
    const push = s.wc.push.bind(s.wc);
    s.wc.push = async (commit, target) => {
      const r = await push(commit, target);
      pushed.done = true;
      return r;
    };
    const readDocument = s.wc.readDocument.bind(s.wc);
    s.wc.readDocument = (path, limit) =>
      pushed.done && path === "intro.adoc"
        ? Promise.reject(new Error("read failed"))
        : readDocument(path, limit);
    const result = await s.service.publish({ message: "W", paths: ["guide.adoc"] });
    assert(result.ok, JSON.stringify(result));
    assertEquals(s.f.git(s.f.remote, "show", "main:guide.adoc") + "\n", guide);
  }));

Deno.test("epic-review-r3.feature: A document that is a link is not a draft", () =>
  withSetup(async (s) => {
    // A colleague committed `link.adoc -> guide.adoc`; a draft of the link would publish as
    // a change to `guide.adoc` (security re-check of epic #137, S-06).
    await Deno.symlink("guide.adoc", `${s.f.clone}/link.adoc`);
    s.f.git(s.f.clone, "add", "link.adoc");
    s.f.git(s.f.clone, "commit", "--quiet", "-m", "link");
    s.f.git(s.f.clone, "push", "--quiet", "origin", "HEAD:main");
    const result = await s.service.save("link.adoc", s.base, CHANGED);
    assertEquals(result.ok ? "saved" : result.error, "DOCUMENT_NOT_CLEAN");
    assertEquals(await read(s.f, "guide.adoc"), GUIDE);
    assertEquals(await s.record(), []);
  }));
