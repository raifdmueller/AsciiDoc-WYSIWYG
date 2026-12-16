// SUC-04, AD-03: every branch of the save workflow, behind the DocumentService (fake working copy).
import { assert, assertEquals } from "@std/assert";
import {
  DocumentService,
  MAX_DOCUMENT_BYTES,
  MAX_WAITING_SAVES,
  revisionOf,
} from "../src/domain/document-service.ts";
import { FakeWorkingCopy } from "./fake-working-copy.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const ORIGINAL = "= Guide\n\nOld text.\n";
const CHANGED = "= Guide\n\nNew text.\n";

async function setup() {
  const wc = new FakeWorkingCopy(new Map([["guide.adoc", enc(ORIGINAL)]]));
  const base = await revisionOf(enc(ORIGINAL));
  return { wc, base, service: new DocumentService(wc) };
}

const text = (wc: FakeWorkingCopy) => new TextDecoder().decode(wc.files.get("guide.adoc"));

Deno.test("SUC-04 BR-07: a save writes, commits with 'Update <path>' and pushes", async () => {
  const { wc, base, service } = await setup();
  const r = await service.save("guide.adoc", base, CHANGED);
  assertEquals(r, { ok: true, revision: await revisionOf(enc(CHANGED)), unchanged: false });
  assertEquals(wc.pushed, ["Update guide.adoc"]);
  assertEquals(text(wc), CHANGED);
});

Deno.test("SUC-04: input errors are found before any Git work", async () => {
  const { wc, base, service } = await setup();
  assertEquals(await service.save("../x.adoc", base, CHANGED), {
    ok: false,
    error: "INVALID_PATH",
  });
  assertEquals(await service.save("guide.adoc", "sha256:XYZ", CHANGED), {
    ok: false,
    error: "INVALID_REQUEST",
  });
  assertEquals(await service.save("guide.adoc", base, "a".repeat(MAX_DOCUMENT_BYTES + 1)), {
    ok: false,
    error: "TOO_LARGE",
  });
  assertEquals(await service.save("missing.adoc", base, CHANGED), {
    ok: false,
    error: "NOT_FOUND",
  });
  assertEquals(wc.pushed, []);
});

Deno.test("SUC-04 VR-05: the size limit counts UTF-8 bytes", async () => {
  const { base, service } = await setup();
  const r = await service.save("guide.adoc", base, "ä".repeat(MAX_DOCUMENT_BYTES / 2 + 1));
  assertEquals(r, { ok: false, error: "TOO_LARGE" });
});

Deno.test("SUC-04 BR-10: a file changed on disk since loading stops the save", async () => {
  const { wc, service } = await setup();
  const r = await service.save("guide.adoc", await revisionOf(enc("older")), CHANGED);
  assertEquals(r.ok ? "saved" : r.error, "CHANGED_ON_DISK");
  assertEquals(text(wc), ORIGINAL);
});

Deno.test("SUC-04 BR-11: uncommitted changes, an untracked document or unshared commits block the save", async (t) => {
  await t.step("modified document", async () => {
    const { wc, service } = await setup();
    wc.files.set("guide.adoc", enc("edited by a developer\n"));
    const base = await revisionOf(enc("edited by a developer\n"));
    assertEquals(await service.save("guide.adoc", base, CHANGED), {
      ok: false,
      error: "WORKING_COPY_NOT_READY",
    });
  });
  await t.step("untracked document (SPEC-21)", async () => {
    const { wc, base, service } = await setup();
    wc.untracked.add("guide.adoc");
    assertEquals((await service.save("guide.adoc", base, CHANGED)).ok, false);
  });
  await t.step("unshared commits", async () => {
    const { wc, base, service } = await setup();
    wc.unshared = true;
    assertEquals(await service.save("guide.adoc", base, CHANGED), {
      ok: false,
      error: "WORKING_COPY_NOT_READY",
    });
    assertEquals(wc.pushed, []);
  });
});

Deno.test("SUC-04 BR-12: repeating a save that went through reports success without a commit", async () => {
  const { wc, base, service } = await setup();
  await service.save("guide.adoc", base, CHANGED);
  const again = await service.save("guide.adoc", base, CHANGED);
  assertEquals(again, { ok: true, revision: await revisionOf(enc(CHANGED)), unchanged: true });
  assertEquals(wc.pushed.length, 1);
});

Deno.test("SUC-04 BR-01: saving the loaded content creates no commit", async () => {
  const { wc, base, service } = await setup();
  assertEquals((await service.save("guide.adoc", base, ORIGINAL)).ok, true);
  assertEquals(wc.history.length, 1);
});

Deno.test("SUC-04 BR-10: remote commits to the document stop the save; others are taken over", async () => {
  const touching = await setup();
  touching.wc.incomingCommits = 1;
  touching.wc.incomingTouches = true;
  const touched = await touching.service.save("guide.adoc", touching.base, CHANGED);
  assertEquals(touched.ok ? "saved" : touched.error, "CHANGED_BY_OTHERS");
  assertEquals(touching.wc.incomingCommits, 0, "REQ-019: the newer version is taken over");
  assertEquals(touching.wc.pushed, []);
  const stuck = await setup();
  stuck.wc.incomingCommits = 1;
  stuck.wc.incomingTouches = true;
  stuck.wc.fastForwardWorks = false;
  assertEquals(await stuck.service.save("guide.adoc", stuck.base, CHANGED), {
    ok: false,
    error: "CHANGED_BY_OTHERS",
  });
  const other = await setup();
  other.wc.incomingCommits = 2;
  assertEquals((await other.service.save("guide.adoc", other.base, CHANGED)).ok, true);
  assertEquals(other.wc.incomingCommits, 0);
});

Deno.test("SUC-04: a failed fast-forward means the working copy is not ready", async () => {
  const { wc, base, service } = await setup();
  wc.incomingCommits = 1;
  wc.fastForwardWorks = false;
  assertEquals(await service.save("guide.adoc", base, CHANGED), {
    ok: false,
    error: "WORKING_COPY_NOT_READY",
  });
});

Deno.test("SUC-04 BR-08: an unreachable remote stops the save before or after the commit", async () => {
  const before = await setup();
  before.wc.reachable = false;
  assertEquals(await before.service.save("guide.adoc", before.base, CHANGED), {
    ok: false,
    error: "REMOTE_UNREACHABLE",
  });
  const after = await setup();
  after.wc.pushResults = ["unreachable"];
  assertEquals(await after.service.save("guide.adoc", after.base, CHANGED), {
    ok: false,
    error: "REMOTE_UNREACHABLE",
  });
  assertEquals(after.wc.history.length, 1);
  assertEquals(text(after.wc), ORIGINAL);
});

Deno.test("SUC-04 REQ-034: an outdated push is restored and retried once", async () => {
  const once = await setup();
  once.wc.pushResults = ["outdated"];
  assertEquals((await once.service.save("guide.adoc", once.base, CHANGED)).ok, true);
  assertEquals(once.wc.restores, 1);
  assertEquals(once.wc.pushed, ["Update guide.adoc"]);
  const twice = await setup();
  twice.wc.pushResults = ["outdated", "outdated"];
  assertEquals(await twice.service.save("guide.adoc", twice.base, CHANGED), {
    ok: false,
    error: "REMOTE_REJECTED",
  });
  assertEquals(twice.wc.restores, 2);
  assertEquals(text(twice.wc), ORIGINAL);
});

Deno.test("SUC-04 REQ-035: a refused push restores file and branch", async () => {
  const { wc, base, service } = await setup();
  wc.pushResults = ["rejected"];
  assertEquals(await service.save("guide.adoc", base, CHANGED), {
    ok: false,
    error: "REMOTE_REJECTED",
  });
  assertEquals(wc.history.length, 1);
  assertEquals(text(wc), ORIGINAL);
});

Deno.test("SUC-04: a missing commit identity is a setup problem and restores the file", async () => {
  const { wc, base, service } = await setup();
  wc.identity = false;
  assertEquals(await service.save("guide.adoc", base, CHANGED), {
    ok: false,
    error: "WORKING_COPY_NOT_READY",
  });
  assertEquals(text(wc), ORIGINAL);
});

Deno.test("SUC-04 REQ-035: an unexpected failure restores and reports INTERNAL with a loggable detail", async () => {
  const { wc, base, service } = await setup();
  wc.failOn = "push";
  assertEquals(await service.save("guide.adoc", base, CHANGED), {
    ok: false,
    error: "INTERNAL",
    detail: "push failed",
  });
  assertEquals(text(wc), ORIGINAL);
  assertEquals(wc.history.length, 1);
});

Deno.test("SUC-04 REQ-031: saves run one after the other in arrival order", async () => {
  const { wc, base, service } = await setup();
  const order: string[] = [];
  const first = service.save("guide.adoc", base, CHANGED).then((r) => (order.push("first"), r));
  const second = service.save("guide.adoc", base, "= Guide\n\nOther text.\n")
    .then((r) => (order.push("second"), r));
  assertEquals((await first).ok, true);
  const late = await second;
  assertEquals(late.ok ? "saved" : late.error, "CHANGED_ON_DISK");
  assertEquals(order, ["first", "second"]);
  assertEquals(wc.pushed.length, 1);
});

Deno.test("SUC-04 ARCH-12: the queue of waiting saves is bounded", async () => {
  const { wc, base, service } = await setup();
  let release!: () => void;
  wc.beforePush = () => new Promise((r) => (release = r));
  const running = service.save("guide.adoc", base, CHANGED);
  await new Promise((r) => setTimeout(r, 0));
  const waiting = Array.from(
    { length: MAX_WAITING_SAVES },
    () => service.save("guide.adoc", base, CHANGED),
  );
  const refused = await service.save("guide.adoc", base, CHANGED);
  assert(service.isBusy);
  // OWASP review F-5: a full queue is a temporary condition, not an internal error.
  assertEquals(refused, { ok: false, error: "BUSY" });
  release();
  assert((await running).ok);
  await Promise.all(waiting);
});

Deno.test("Fagan F-02: a hand edit while fetching stops the save before anything is written", async () => {
  const { wc, base, service } = await setup();
  wc.afterFetch = () => wc.files.set("guide.adoc", enc("= Guide\n\nHand edit.\n"));
  assertEquals(await service.save("guide.adoc", base, CHANGED), {
    ok: false,
    error: "CHANGED_ON_DISK",
  });
  assertEquals(wc.history.length, 1);
  assertEquals(wc.pushed, []);
});

Deno.test("Fagan F-02: a local commit while fetching stops the save (BR-11)", async () => {
  const { wc, base, service } = await setup();
  wc.afterFetch = () => (wc.unshared = true);
  assertEquals(await service.save("guide.adoc", base, CHANGED), {
    ok: false,
    error: "WORKING_COPY_NOT_READY",
  });
  assertEquals(wc.pushed, []);
});

Deno.test("Fagan F-02: a commit by others right before ours is neither pushed nor dropped", async () => {
  const { wc, base, service } = await setup();
  wc.beforeCommit = () => wc.commitByOthers("colleague");
  const result = await service.save("guide.adoc", base, CHANGED);
  assertEquals(result.ok ? "saved" : result.error, "WORKING_COPY_NOT_READY");
  assertEquals(wc.pushed, []);
  assertEquals(wc.history.map((c) => c.message), ["init", "colleague"]);
  assertEquals(new TextDecoder().decode(wc.files.get("guide.adoc")), ORIGINAL);
});

Deno.test("Fagan F-02: a commit by others during the push survives the restore", async () => {
  const { wc, base, service } = await setup();
  wc.pushResults = ["outdated"];
  wc.beforePush = () => Promise.resolve(wc.commitByOthers("colleague"));
  const result = await service.save("guide.adoc", base, CHANGED);
  assertEquals(result.ok ? "saved" : result.error, "WORKING_COPY_NOT_READY");
  assertEquals(wc.history.map((c) => c.message), ["init", "Update guide.adoc", "colleague"]);
  assertEquals(wc.pushed, []);
});

Deno.test("Fagan F-02: the push names our commit, not whatever HEAD is", async () => {
  const { wc, base, service } = await setup();
  assert((await service.save("guide.adoc", base, CHANGED)).ok);
  assertEquals(wc.pushedCommits, ["2"]);
});
