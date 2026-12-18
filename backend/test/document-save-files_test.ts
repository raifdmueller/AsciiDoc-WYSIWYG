// SUC-11, BR-38, BR-42, VR-24: a save with new image files, behind the DocumentService (fake
// working copy). New files and the document go into one commit; a name is never changed by the
// backend; nothing is written before the remote accepted the commit.
import { assertEquals } from "@std/assert";
import { DocumentService, revisionOf } from "../src/domain/document-service.ts";
import { ImageService, MAX_IMAGE_BYTES, RequestQueue } from "../src/domain/image-service.ts";
import { FakeWorkingCopy } from "./fake-working-copy.ts";
import { comparisonKey } from "../../shared/new-file-path.ts";
import type { DocumentFile } from "../src/domain/working-copy.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const ORIGINAL = "= Guide\n\nOld text.\n";
const CHANGED = "= Guide\n\nimage::new.png[New]\n";
const PNG = new Uint8Array([
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a,
  0,
  0,
  0,
  13,
  0x49,
  0x48,
  0x44,
  0x52,
  0,
  0,
  0,
  1,
  0,
  0,
  0,
  1,
  1,
  2,
  3,
]);
const OTHER_PNG = new Uint8Array([...PNG, 9]);
const png = (size: number) => {
  const bytes = new Uint8Array(size);
  bytes.set(PNG);
  return bytes;
};

async function setup(extra: Record<string, Uint8Array<ArrayBuffer>> = {}) {
  const wc = new FakeWorkingCopy(
    new Map([["guide.adoc", enc(ORIGINAL)], ...Object.entries(extra)]),
  );
  const base = await revisionOf(enc(ORIGINAL));
  return { wc, base, service: new DocumentService(wc) };
}

const file = (path: string, bytes: Uint8Array = PNG) => ({ path, bytes });

Deno.test("SUC-11, BR-42: the document and its new files are one commit", async () => {
  const { wc, base, service } = await setup();
  const r = await service.save("guide.adoc", base, CHANGED, [file("images/new.png")]);
  assertEquals(r, { ok: true, revision: await revisionOf(enc(CHANGED)), unchanged: false });
  assertEquals(wc.pushed, ["Update guide.adoc"]);
  const head = wc.history[wc.history.length - 1].files;
  assertEquals(head.get("images/new.png"), PNG);
  assertEquals(wc.files.get("images/new.png"), PNG);
});

Deno.test("SUC-11: new files alone make a save; the same save again is unchanged", async () => {
  const { wc, base, service } = await setup();
  const r = await service.save("guide.adoc", base, ORIGINAL, [file("images/new.png")]);
  assertEquals(r.ok && r.unchanged, false);
  assertEquals(wc.pushed.length, 1);
  // BR-12: identical bytes already stored count as stored.
  const again = await service.save("guide.adoc", base, ORIGINAL, [file("images/new.png")]);
  assertEquals(again, { ok: true, revision: base, unchanged: true });
  assertEquals(wc.pushed.length, 1);
});

Deno.test("BR-38: a taken name is refused with its path, also by the comparison key", async () => {
  for (const existing of ["images/new.png", "images/New.PNG", "Images/new.png", "images"]) {
    const { wc, base, service } = await setup({ [existing]: OTHER_PNG });
    const r = await service.save("guide.adoc", base, CHANGED, [file("images/new.png")]);
    assertEquals(r, { ok: false, error: "NAME_TAKEN", path: "images/new.png" }, existing);
    assertEquals(wc.pushed, []);
    assertEquals(wc.files.get("guide.adoc"), enc(ORIGINAL));
  }
});

Deno.test("BR-38: identical bytes under another spelling are taken, not stored", async () => {
  // On Windows and macOS, reading `images/new.png` finds `images/New.png`.
  class CaseFolding extends FakeWorkingCopy {
    override readImage(path: string, maxBytes: number): Promise<DocumentFile> {
      const key = comparisonKey(path);
      const found = [...this.files.keys()].find((p) => comparisonKey(p) === key);
      return super.readImage(found ?? path, maxBytes);
    }
  }
  const wc = new CaseFolding(new Map([["guide.adoc", enc(ORIGINAL)], ["images/New.png", PNG]]));
  const service = new DocumentService(wc);
  const r = await service.save("guide.adoc", await revisionOf(enc(ORIGINAL)), CHANGED, [
    file("images/new.png"),
  ]);
  assertEquals(r, { ok: false, error: "NAME_TAKEN", path: "images/new.png" });
  assertEquals(wc.pushed, []);
});

Deno.test("SUC-11: a file that arrived with the fast-forward counts as taken", async () => {
  const { wc, base, service } = await setup();
  wc.incomingCommits = 1;
  wc.incomingFiles.set("images/new.png", OTHER_PNG);
  const r = await service.save("guide.adoc", base, CHANGED, [file("images/new.png")]);
  assertEquals(r, { ok: false, error: "NAME_TAKEN", path: "images/new.png" });
  assertEquals(wc.pushed, []);
});

Deno.test("SUC-11: a taken name with identical bytes counts as stored", async () => {
  const { wc, base, service } = await setup({ "images/new.png": PNG });
  const r = await service.save("guide.adoc", base, CHANGED, [file("images/new.png")]);
  assertEquals(r.ok && !r.unchanged, true);
  assertEquals(wc.pushed, ["Update guide.adoc"]);
});

Deno.test("SUC-11, BR-38: identical bytes that are not committed are taken, not stored", async () => {
  // The commit must carry every picture the document names: a file that only sits in the working
  // tree, untracked or changed, is not in the repository.
  const cases: [string, (wc: FakeWorkingCopy) => void][] = [
    ["untracked", (wc) => wc.untracked.add("images/new.png")],
    ["modified", (wc) => wc.history[0].files.set("images/new.png", OTHER_PNG)],
  ];
  for (const [name, prepare] of cases) {
    for (const content of [CHANGED, ORIGINAL]) {
      const { wc, base, service } = await setup({ "images/new.png": PNG });
      prepare(wc);
      const r = await service.save("guide.adoc", base, content, [file("images/new.png")]);
      assertEquals(r, { ok: false, error: "NAME_TAKEN", path: "images/new.png" }, name);
      assertEquals(wc.pushed, [], name);
    }
  }
});

Deno.test("SUC-11: LFS, ignored paths, attributes and linked folders are refused", async () => {
  const cases: [(wc: FakeWorkingCopy) => void, Record<string, string>][] = [
    [(wc) => wc.lfs.add("images/new.png"), { error: "LFS", path: "images/new.png" }],
    [(wc) => wc.ignored.add("images/new.png"), { reason: "ignored" }],
    [(wc) => wc.attributes.add("images/new.png"), { reason: "attributes" }],
    [(wc) => wc.linkedFolders.add("images"), { reason: "folder" }],
  ];
  for (const [prepare, expected] of cases) {
    const { wc, base, service } = await setup();
    prepare(wc);
    const r = await service.save("guide.adoc", base, CHANGED, [file("images/new.png")]);
    const want = "error" in expected
      ? expected
      : { error: "INVALID_FILE", path: "images/new.png", ...expected };
    assertEquals(r as unknown, { ok: false, ...want });
    assertEquals(wc.pushed, []);
  }
});

Deno.test("REQ-047: an unsafe setting that appeared after the start refuses a save with files", async () => {
  const { wc, base, service } = await setup();
  wc.unsafeSetting = "core.sshcommand";
  const r = await service.save("guide.adoc", base, CHANGED, [file("images/new.png")]);
  assertEquals(r.ok ? "" : r.error, "WORKING_COPY_NOT_READY");
  assertEquals(wc.pushed, []);
});

Deno.test("SUC-11: the files are validated completely before any Git work", async () => {
  const { wc, base, service } = await setup();
  const save = (files: { path: string; bytes: Uint8Array }[]) =>
    service.save("guide.adoc", base, CHANGED, files);
  const many = Array.from({ length: 21 }, (_, i) => file(`images/a${i}.png`));
  assertEquals(await save(many), { ok: false, error: "INVALID_REQUEST" });
  assertEquals(await save([file("images/a.png", png(MAX_IMAGE_BYTES + 1))]), {
    ok: false,
    error: "TOO_LARGE",
  });
  const big = png(8 * 1024 * 1024);
  assertEquals(await save([file("a.png", big), file("b.png", big), file("c.png", big)]), {
    ok: false,
    error: "TOO_LARGE",
  });
  assertEquals(await save([file("images/a.jpg")]), {
    ok: false,
    error: "INVALID_FILE",
    path: "images/a.jpg",
    reason: "content",
  });
  // #104, REQ-109: a header that declares 60,000 × 60,000 pixels.
  const huge = new Uint8Array([...PNG.subarray(0, 16), 0, 0, 0xea, 0x60, 0, 0, 0xea, 0x60]);
  assertEquals(await save([file("images/huge.png", huge)]), {
    ok: false,
    error: "INVALID_FILE",
    path: "images/huge.png",
    reason: "content",
  });
  for (const path of ["images/Logo.png", "images/con.png", "images/a b.png"]) {
    assertEquals(await save([file(path)]), {
      ok: false,
      error: "INVALID_FILE",
      path,
      reason: "name",
    });
  }
  // VR-01 to VR-03 belong to the request: a path outside them is no file to report.
  for (const path of ["../a.png", ".git/a.png", "images/a.png:x", "images/a.txt"]) {
    assertEquals(await save([file(path)]), { ok: false, error: "INVALID_REQUEST" }, path);
  }
  for (const path of ["aux/a.png", "x./a.png", "x /a.png", "IMAGES~1/a.png"]) {
    assertEquals(await save([file(path)]), {
      ok: false,
      error: "INVALID_FILE",
      path,
      reason: "folder",
    }, path);
  }
  assertEquals(await save([file("images/a.png"), file("Images/a.png")]), {
    ok: false,
    error: "INVALID_FILE",
    path: "Images/a.png",
    reason: "duplicate",
  });
  assertEquals(await save([file("images/a.png"), file("images/a.png/b.png")]), {
    ok: false,
    error: "INVALID_FILE",
    path: "images/a.png/b.png",
    reason: "duplicate",
  });
  assertEquals(wc.pushed, []);
});

Deno.test("SUC-11: a file that appears in the working tree meanwhile is kept; adopted is false", async () => {
  const { wc, base, service } = await setup();
  wc.beforeAdopt = () => wc.files.set("images/new.png", OTHER_PNG);
  const r = await service.save("guide.adoc", base, CHANGED, [file("images/new.png")]);
  assertEquals(r.ok && r.adopted, false);
  assertEquals(wc.pushed, ["Update guide.adoc"]);
  assertEquals(wc.files.get("images/new.png"), OTHER_PNG);
});

Deno.test("SUC-12: the new-file check answers free, taken, lfs or unavailable", async () => {
  const { wc } = await setup({ "images/logo.png": PNG });
  const service = new ImageService(wc, new RequestQueue());
  wc.lfs.add("images/big.png");
  wc.ignored.add("build/out.png");
  assertEquals(await service.checkNewFile("images/new.png"), { ok: true, free: true });
  assertEquals(await service.checkNewFile("images/LOGO.png"), {
    ok: false,
    error: "INVALID_PATH",
  });
  assertEquals(await service.checkNewFile("images/logo.png"), {
    ok: true,
    free: false,
    reason: "taken",
  });
  assertEquals(await service.checkNewFile("images/big.png"), {
    ok: true,
    free: false,
    reason: "lfs",
  });
  assertEquals(await service.checkNewFile("build/out.png"), {
    ok: true,
    free: false,
    reason: "unavailable",
  });
  assertEquals(await service.checkNewFile("../out.png"), { ok: false, error: "INVALID_PATH" });
});
