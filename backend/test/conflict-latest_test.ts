// SUC-04 in R1, REQ-078, ADR-009: a conflict answer carries the latest version when it is safe to merge.
import { assertEquals } from "@std/assert";
import {
  DocumentService,
  MAX_MERGE_BYTES,
  revisionOf,
  type SaveResult,
} from "../src/domain/document-service.ts";
import { FakeWorkingCopy } from "./fake-working-copy.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const LOADED = "= Guide\n\nAlpha.\n\nBeta.\n";
const MINE = "= Guide\n\nAlpha changed.\n\nBeta.\n";
const THEIRS = "= Guide\n\nAlpha.\n\nBeta changed.\n";

async function setup(disk = LOADED) {
  const wc = new FakeWorkingCopy(new Map([["guide.adoc", enc(disk)]]));
  return { wc, base: await revisionOf(enc(LOADED)), service: new DocumentService(wc) };
}

async function latestOf(content: string) {
  return { content, revision: await revisionOf(enc(content)) };
}

function latest(r: SaveResult) {
  return r.ok ? "saved" : r.latest;
}

Deno.test("auto-merge.feature: The conflict answer carries the latest version", async () => {
  const { wc, base, service } = await setup(THEIRS);
  wc.history[0].files.set("guide.adoc", enc(THEIRS)); // committed by someone else, so clean
  const r = await service.save("guide.adoc", base, MINE);
  assertEquals(r.ok ? "saved" : r.error, "CHANGED_ON_DISK");
  assertEquals(latest(r), await latestOf(THEIRS));
  assertEquals(wc.pushed, []);
});

Deno.test("auto-merge.feature: No latest version while the working copy has other changes", async (t) => {
  await t.step("the document itself has uncommitted changes (A-09)", async () => {
    const { wc, service, base } = await setup(THEIRS);
    wc.history[0].files.set("guide.adoc", enc(LOADED)); // a developer's edit, not committed
    const r = await service.save("guide.adoc", base, MINE);
    assertEquals(r.ok ? "saved" : r.error, "CHANGED_ON_DISK");
    assertEquals(latest(r), undefined);
  });
  await t.step("the branch has unshared commits", async () => {
    const { wc, service, base } = await setup(THEIRS);
    wc.history[0].files.set("guide.adoc", enc(THEIRS));
    wc.unshared = true;
    const r = await service.save("guide.adoc", base, MINE);
    assertEquals(latest(r), undefined);
  });
});

Deno.test("SUC-04 in R1: after a fast-forward, latest is the document others pushed", async () => {
  const { wc, base, service } = await setup();
  wc.incomingCommits = 1;
  wc.incomingTouches = true;
  wc.incomingFiles.set("guide.adoc", enc(THEIRS));
  const r = await service.save("guide.adoc", base, MINE);
  assertEquals(r.ok ? "saved" : r.error, "CHANGED_BY_OTHERS");
  assertEquals(latest(r), await latestOf(THEIRS));
});

Deno.test("SUC-04 in R1: a failed fast-forward gives no latest", async () => {
  const { wc, base, service } = await setup();
  wc.incomingCommits = 1;
  wc.incomingTouches = true;
  wc.incomingFiles.set("guide.adoc", enc(THEIRS));
  wc.fastForwardWorks = false;
  const r = await service.save("guide.adoc", base, MINE);
  assertEquals(r.ok ? "saved" : r.error, "CHANGED_BY_OTHERS");
  assertEquals(latest(r), undefined);
});

Deno.test("SUC-04 in R1: a change committed during the fetch carries latest too", async () => {
  const { wc, base, service } = await setup();
  wc.afterFetch = () => {
    wc.files.set("guide.adoc", enc(THEIRS));
    wc.history[0].files.set("guide.adoc", enc(THEIRS));
  };
  const r = await service.save("guide.adoc", base, MINE);
  assertEquals(r.ok ? "saved" : r.error, "CHANGED_ON_DISK");
  assertEquals(latest(r), await latestOf(THEIRS));
});

Deno.test("REQ-086: a latest version above 2 MiB is left out", async () => {
  assertEquals(MAX_MERGE_BYTES, 2 * 1024 * 1024);
  const big = "a".repeat(MAX_MERGE_BYTES + 1);
  const { wc, base, service } = await setup(big);
  wc.history[0].files.set("guide.adoc", enc(big));
  const r = await service.save("guide.adoc", base, MINE);
  assertEquals(r.ok ? "saved" : r.error, "CHANGED_ON_DISK");
  assertEquals(latest(r), undefined);
});

Deno.test("SUC-04 in R1: a latest version that is not UTF-8 is left out", async () => {
  const latin1 = new Uint8Array([0x47, 0x72, 0xf6, 0xdf, 0x65]);
  const wc = new FakeWorkingCopy(new Map([["guide.adoc", latin1]]));
  const r = await new DocumentService(wc).save("guide.adoc", await revisionOf(enc(LOADED)), MINE);
  assertEquals(r.ok ? "saved" : r.error, "CHANGED_ON_DISK");
  assertEquals(latest(r), undefined);
});

Deno.test("SUC-04 in R1, Fagan C-07: a conflict stays a conflict when reading the latest version fails", async (t) => {
  await t.step("the status check after a fast-forward throws", async () => {
    const { wc, base, service } = await setup();
    wc.incomingCommits = 1;
    wc.incomingTouches = true;
    wc.incomingFiles.set("guide.adoc", enc(THEIRS));
    const status = wc.documentStatus.bind(wc);
    let calls = 0;
    wc.documentStatus = (path: string) => {
      if (++calls > 1) return Promise.reject(new Error("index.lock"));
      return status(path);
    };
    const r = await service.save("guide.adoc", base, MINE);
    assertEquals(r.ok ? "saved" : r.error, "CHANGED_BY_OTHERS");
    assertEquals(latest(r), undefined);
  });
  await t.step("reading the latest version throws", async () => {
    const { wc, base, service } = await setup(THEIRS);
    wc.history[0].files.set("guide.adoc", enc(THEIRS));
    const read = wc.readDocument.bind(wc);
    let calls = 0;
    wc.readDocument = (path: string, max: number) => {
      if (++calls > 1) return Promise.reject(new Error("EIO"));
      return read(path, max);
    };
    const r = await service.save("guide.adoc", base, MINE);
    assertEquals(r.ok ? "saved" : r.error, "CHANGED_ON_DISK");
    assertEquals(latest(r), undefined);
  });
});
