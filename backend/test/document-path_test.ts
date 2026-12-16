// UC-01, SUC-01, BR-15: path rules VR-01 to VR-03 (syntax only; VR-04 needs the file system).
import { assertEquals } from "@std/assert";
import { checkDocumentPath } from "../src/domain/document-path.ts";

Deno.test("BR-15 VR-01..03: allowed relative document paths", () => {
  for (
    const p of ["index.adoc", "src/docs/index.adoc", "a/b/c.ASCIIDOC", "notes.asc", "über/ä.adoc"]
  ) {
    assertEquals(checkDocumentPath(p), { ok: true, path: p }, p);
  }
});

Deno.test("BR-15 VR-01: syntax violations are rejected as invalid", () => {
  const bad = [
    "",
    "/etc/passwd.adoc",
    "../outside.adoc",
    "a/../b.adoc",
    "./a.adoc",
    "a//b.adoc",
    "a/",
    "a\\b.adoc",
    "C:/x.adoc",
    "c:x.adoc",
    "notes.adoc:stream.adoc",
    "a\u0000b.adoc",
    "a\nb.adoc",
    "a\u007fb.adoc",
    ".g\u200cit/x.adoc",
    "a\u200bb.adoc",
    "\ufeffa.adoc",
    "x".repeat(1020) + ".adoc",
  ];
  for (const p of bad) {
    assertEquals(checkDocumentPath(p), { ok: false, reason: "syntax" }, JSON.stringify(p));
  }
});

Deno.test("BR-15 VR-02: wrong extensions are rejected", () => {
  for (const p of ["docs/readme.txt", "a.adoc.", "a.adoc ", "adoc", "a.md", "a.adoc.bak"]) {
    assertEquals(checkDocumentPath(p), { ok: false, reason: "extension" }, JSON.stringify(p));
  }
});

Deno.test("BR-15 VR-03: paths into .git are rejected, whatever the spelling", () => {
  for (const p of [".git/x.adoc", "sub/.GIT/x.adoc", ".git./x.adoc", ".git /x.adoc"]) {
    assertEquals(checkDocumentPath(p), { ok: false, reason: "git-internals" }, p);
  }
});

Deno.test("BR-15 VR-03: a segment that only starts with .git is allowed", () => {
  assertEquals(checkDocumentPath(".git.adoc/x.adoc"), { ok: true, path: ".git.adoc/x.adoc" });
});

Deno.test("BR-15 VR-01: 1024 characters is the maximum length", () => {
  const p = "x".repeat(1019) + ".adoc";
  assertEquals(p.length, 1024);
  assertEquals(checkDocumentPath(p).ok, true);
});
