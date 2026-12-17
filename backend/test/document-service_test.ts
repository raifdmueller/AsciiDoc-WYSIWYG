// SUC-03: loading a document, behind the DocumentService (with an in-memory working copy).
import { assertEquals } from "@std/assert";
import { DocumentService, MAX_DOCUMENT_BYTES } from "../src/domain/document-service.ts";
import { FakeWorkingCopy } from "./fake-working-copy.ts";

const enc = (s: string) => new TextEncoder().encode(s);

function service(files: Record<string, Uint8Array<ArrayBuffer>>) {
  return new DocumentService(new FakeWorkingCopy(new Map(Object.entries(files))));
}

Deno.test("SUC-03: content is returned unchanged with its revision", async () => {
  const content = "\ufeff= Title\r\n\r\nText.\r\n";
  const r = await service({ "index.adoc": enc(content) }).load("index.adoc");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", enc(content)));
  const hex = [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
  assertEquals(r, { ok: true, path: "index.adoc", content, revision: `sha256:${hex}` });
});

Deno.test("SUC-03 BR-15: syntax errors are INVALID_PATH, without looking at files", async () => {
  for (const p of ["../x.adoc", "/etc/passwd", ".git/config", "docs/readme.txt", ""]) {
    assertEquals(await service({}).load(p), { ok: false, error: "INVALID_PATH" }, p);
  }
});

Deno.test("SUC-03 REQ-033: a file that does not resolve is NOT_FOUND", async () => {
  assertEquals(await service({}).load("missing.adoc"), { ok: false, error: "NOT_FOUND" });
});

Deno.test("SUC-03 VR-05: files above 10 MiB are TOO_LARGE", async () => {
  assertEquals(MAX_DOCUMENT_BYTES, 10 * 1024 * 1024);
  const big = new Uint8Array(MAX_DOCUMENT_BYTES + 1).fill(0x61);
  assertEquals(await service({ "big.adoc": big }).load("big.adoc"), {
    ok: false,
    error: "TOO_LARGE",
  });
});

Deno.test("SUC-03 BR-13: a file that is not UTF-8 is UNSUPPORTED_ENCODING", async () => {
  const latin1 = new Uint8Array([0x47, 0x72, 0xf6, 0xdf, 0x65]); // "Größe" in ISO-8859-1
  assertEquals(await service({ "latin1.adoc": latin1 }).load("latin1.adoc"), {
    ok: false,
    error: "UNSUPPORTED_ENCODING",
  });
});
