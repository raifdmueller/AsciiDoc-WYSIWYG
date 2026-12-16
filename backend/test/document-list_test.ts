// SUC-06, BR-27, REQ-079: the document list, behind the DocumentService (fake working copy).
import { assertEquals } from "@std/assert";
import { DocumentService, MAX_LISTED_DOCUMENTS } from "../src/domain/document-service.ts";
import { FakeWorkingCopy } from "./fake-working-copy.ts";

const enc = (s: string) => new TextEncoder().encode(s);

function project(paths: string[], trackedOnly: string[] = []) {
  const wc = new FakeWorkingCopy(new Map(paths.map((p) => [p, enc("= Doc\n")])));
  for (const p of trackedOnly) wc.trackedOnly.push(enc(p));
  return { wc, service: new DocumentService(wc) };
}

Deno.test("open-from-tree.feature: The list holds tracked documents only", async () => {
  const { service } = project([
    "README.adoc",
    "docs/guide.adoc",
    "docs/notes.txt",
    ".github/hidden.adoc",
  ]);
  assertEquals(await service.list(), {
    ok: true,
    paths: ["README.adoc", "docs/guide.adoc"],
    truncated: false,
  });
});

Deno.test("SUC-06 BR-27: paths that fail the path rules or carry hidden segments are dropped", async () => {
  const { service } = project([
    "ok.adoc",
    "a/.hidden/b.adoc",
    ".git/x.adoc",
    "a:b.adoc",
    "tab\there.adoc",
    "c1\u0085.adoc",
    "line\u2028sep.adoc",
    "para\u2029sep.adoc",
    "bidi\u202e.adoc",
    "upper.ADOC",
    "other.asciidoc",
  ]);
  const r = await service.list();
  assertEquals(r.ok ? r.paths : r.error, ["ok.adoc", "other.asciidoc", "upper.ADOC"]);
});

Deno.test("open-from-tree.feature: Paths that are not valid UTF-8 are not listed", async () => {
  // S-07: decoded with replacement characters, the name collides with a real file "a\uFFFD\uFFFD.adoc".
  const { wc, service } = project(["a\uFFFD\uFFFD.adoc"]);
  wc.trackedOnly.push(new Uint8Array([0x61, 0xff, 0xfe, 0x2e, 0x61, 0x64, 0x6f, 0x63]));
  const r = await service.list();
  assertEquals(r.ok ? r.paths : r.error, ["a\uFFFD\uFFFD.adoc"]);
});

Deno.test("SUC-06 VR-04: tracked paths that do not resolve to a regular file are dropped", async () => {
  const { service } = project(["here.adoc"], ["deleted.adoc", "link-out.adoc"]);
  const r = await service.list();
  assertEquals(r.ok ? r.paths : r.error, ["here.adoc"]);
});

Deno.test("SUC-06: paths are sorted by Unicode code points, not UTF-16 units", async () => {
  // U+1F600 (surrogates D83D DE00) sorts after U+FF5E by code point, before it by UTF-16 unit.
  const { service } = project(["\u{1F600}.adoc", "～.adoc", "B.adoc", "a.adoc"]);
  const r = await service.list();
  assertEquals(r.ok ? r.paths : r.error, ["B.adoc", "a.adoc", "～.adoc", "\u{1F600}.adoc"]);
});

Deno.test("REQ-079: the list holds the first 10,000 documents and says it is truncated", async () => {
  assertEquals(MAX_LISTED_DOCUMENTS, 10_000);
  const names = Array.from({ length: 10_001 }, (_, i) => `d/${String(i).padStart(5, "0")}.adoc`);
  const { wc, service } = project(names, ["d/99999-missing.adoc"]);
  const r = await service.list();
  if (!r.ok) throw new Error(r.error);
  assertEquals(r.paths.length, 10_000);
  assertEquals(r.paths[9_999], "d/09999.adoc");
  assertEquals(r.truncated, true);
  assertEquals(wc.resolveCalls, 10_001, "S-11: VR-04 runs only until 10,001 paths are accepted");
});

Deno.test("SUC-06: exactly 10,000 documents are not truncated", async () => {
  const names = Array.from({ length: 10_000 }, (_, i) => `${String(i).padStart(5, "0")}.adoc`);
  const r = await project(names, ["zzz-missing.adoc"]).service.list();
  assertEquals(r.ok ? [r.paths.length, r.truncated] : r.error, [10_000, false]);
});

Deno.test("SUC-06: one listing at a time; a second one is BUSY", async () => {
  const { wc, service } = project(["a.adoc"]);
  let release = () => {};
  wc.beforeList = () => new Promise((r) => (release = r));
  const first = service.list();
  assertEquals(await service.list(), { ok: false, error: "BUSY" });
  release();
  assertEquals((await first).ok, true);
  wc.beforeList = () => Promise.resolve();
  assertEquals((await service.list()).ok, true, "the next listing runs again");
});

Deno.test("SUC-06: a failing Git listing is INTERNAL with a loggable detail", async () => {
  const { wc, service } = project(["a.adoc"]);
  wc.failOn = "list";
  assertEquals(await service.list(), { ok: false, error: "INTERNAL", detail: "list failed" });
  wc.failOn = null;
  assertEquals((await service.list()).ok, true, "a failure releases the listing");
});
