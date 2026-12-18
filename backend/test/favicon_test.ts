// The editor page's icon: one SVG file served by the backend itself, so the page policy
// (`img-src 'self'`) stays as it is and no other host is asked.
// Reads: web/index.html, web/favicon.svg
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { FileAssets } from "../src/adapters/file-assets.ts";
import { createHandler } from "../src/http/handler.ts";
import { demoPage } from "../../scripts/build-demo.ts";

const PORT = 4711;

Deno.test("SEC-12, favicon: the icon needs no token and carries the SVG policy", async () => {
  const icon = { body: new TextEncoder().encode("<svg/>"), contentType: "image/svg+xml" };
  const handler = createHandler(
    {
      port: PORT,
      token: "t".repeat(43),
      assets: { get: (name: string) => Promise.resolve(name === "favicon.svg" ? icon : null) },
    } as unknown as Parameters<typeof createHandler>[0],
  );
  const r = await handler(
    new Request(`http://127.0.0.1:${PORT}/favicon.svg`, { headers: { host: `127.0.0.1:${PORT}` } }),
  );
  assertEquals(r.status, 200);
  assertEquals(r.headers.get("content-type"), "image/svg+xml");
  assertStringIncludes(r.headers.get("content-security-policy") ?? "", "sandbox");
  assertEquals(await r.text(), "<svg/>");
});

Deno.test("SEC-12, favicon: the page links the icon, and the icon file is plain SVG", async () => {
  const assets = new FileAssets();
  const page = new TextDecoder().decode((await assets.get("index.html"))!.body);
  assertStringIncludes(page, '<link rel="icon" href="/favicon.svg" type="image/svg+xml">');
  const icon = await assets.get("favicon.svg");
  assert(icon !== null);
  assertEquals(icon.contentType, "image/svg+xml");
  const svg = new TextDecoder().decode(icon.body);
  assert(svg.startsWith("<svg "), svg.slice(0, 20));
  // No script, no link to anything outside the file.
  for (const banned of [/<script/i, /href/i, /\son\w+=/i, /url\(/i]) {
    assert(!banned.test(svg), `${banned}`);
  }
});

Deno.test("favicon: the demo page links the icon relatively", () => {
  const page = new TextDecoder().decode(
    Deno.readFileSync(new URL("../../web/index.html", import.meta.url)),
  );
  assertStringIncludes(demoPage(page), '<link rel="icon" href="favicon.svg" type="image/svg+xml">');
});
