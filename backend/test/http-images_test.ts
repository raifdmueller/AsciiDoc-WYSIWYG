// SUC-10, REQ-127, T-020: the image routes behind the Request -> Response interface, and the header
// matrix of the editor page, a PNG, an SVG, an error and a static file.
import { assertEquals } from "@std/assert";
import { createHandler } from "../src/http/handler.ts";
import { DocumentService } from "../src/domain/document-service.ts";
import { ImageService, RequestQueue } from "../src/domain/image-service.ts";
import { FakeWorkingCopy } from "./fake-working-copy.ts";

const PORT = 50124;
const TOKEN = "t".repeat(43);
const enc = (s: string) => new TextEncoder().encode(s);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
const SVG = enc('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

const PAGE_POLICY = "default-src 'self'; script-src 'self'; img-src 'self' blob:; " +
  "object-src 'none'; form-action 'none'; worker-src 'none'; base-uri 'none'; " +
  "frame-ancestors 'none'";
const API_POLICY = "default-src 'self'; base-uri 'none'; frame-ancestors 'none'";
const SVG_POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";

function setup(
  wc = new FakeWorkingCopy(
    new Map([
      ["index.adoc", enc("= T\n")],
      ["docs/logo.png", PNG],
      ["docs/evil.svg", SVG],
      ["docs/trick.png", enc("<html>")],
    ]),
  ),
) {
  const log: string[] = [];
  const handler = createHandler({
    port: PORT,
    token: TOKEN,
    status: { version: "0.1.0", mode: "wiki", projectName: "p" },
    assets: {
      get: (name) =>
        Promise.resolve(
          name === "index.html"
            ? { body: enc("<!doctype html>"), contentType: "text/html; charset=utf-8" }
            : name === "app.js"
            ? { body: enc("1"), contentType: "text/javascript; charset=utf-8" }
            : null,
        ),
    },
    documents: new DocumentService(wc),
    images: new ImageService(wc, new RequestQueue()),
    log: (line) => log.push(line),
  });
  return { handler, log, wc };
}

function get(path: string, auth = true) {
  const headers = new Headers({ host: `127.0.0.1:${PORT}` });
  if (auth) headers.set("authorization", `Bearer ${TOKEN}`);
  return new Request(`http://127.0.0.1:${PORT}${path}`, { headers });
}

const image = (path: string) => get(`/api/v1/image?path=${encodeURIComponent(path)}`);

Deno.test("SUC-10: GET /api/v1/images lists the project's images", async () => {
  const { handler } = setup();
  const res = await handler(get("/api/v1/images"));
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("cache-control"), "no-store");
  assertEquals(await res.json(), {
    images: [{ path: "docs/evil.svg" }, { path: "docs/logo.png" }, { path: "docs/trick.png" }],
    truncated: false,
  });
});

Deno.test("SUC-10: GET /api/v1/image serves the bytes with the type of their content", async () => {
  const { handler } = setup();
  const res = await handler(image("docs/logo.png"));
  assertEquals(res.status, 200);
  assertEquals(new Uint8Array(await res.arrayBuffer()), PNG);
  assertEquals(res.headers.get("content-type"), "image/png");
});

Deno.test("SUC-10: image errors answer with their status and code", async () => {
  const { handler } = setup();
  const cases: [string, number, string][] = [
    ["../x.png", 400, "INVALID_PATH"],
    ["docs/none.png", 404, "NOT_FOUND"],
    ["docs/trick.png", 415, "UNSUPPORTED_MEDIA_TYPE"],
  ];
  for (const [path, status, code] of cases) {
    const res = await handler(image(path));
    assertEquals(res.status, status, path);
    assertEquals((await res.json()).code, code, path);
  }
  const anonymous = await handler(get("/api/v1/image?path=docs%2Flogo.png", false));
  assertEquals(anonymous.status, 401);
});

Deno.test("SUC-10: a full image queue answers 503 BUSY with Retry-After", async () => {
  const { handler, wc } = setup();
  const gates: (() => void)[] = [];
  wc.beforeRead = () => new Promise((r) => gates.push(r));
  const held = Array.from({ length: 68 }, () => handler(image("docs/logo.png")));
  await new Promise((r) => setTimeout(r, 0));
  const res = await handler(image("docs/logo.png"));
  assertEquals(res.status, 503);
  assertEquals(res.headers.get("retry-after"), "5");
  assertEquals((await res.json()).code, "BUSY");
  // The four running reads hold a gate; the 64 waiting ones start without one.
  wc.beforeRead = () => Promise.resolve();
  assertEquals(gates.length, 4);
  for (const open of gates.splice(0)) open();
  for (const r of await Promise.all(held)) await r.body?.cancel();
});

Deno.test("REQ-127: the header matrix of page, PNG, SVG, error and static file", async () => {
  const { handler } = setup();
  const page = await handler(get("/", false));
  assertEquals(page.headers.get("content-security-policy"), PAGE_POLICY);
  assertEquals(page.headers.get("cross-origin-opener-policy"), "same-origin");
  assertEquals(page.headers.get("x-content-type-options"), "nosniff");

  const png = await handler(image("docs/logo.png"));
  await png.body?.cancel();
  assertEquals(png.headers.get("content-security-policy"), API_POLICY);
  assertEquals(png.headers.get("x-content-type-options"), "nosniff");
  assertEquals(png.headers.get("cross-origin-resource-policy"), "same-origin");
  assertEquals(png.headers.get("cache-control"), "no-store");

  const svg = await handler(image("docs/evil.svg"));
  await svg.body?.cancel();
  assertEquals(svg.headers.get("content-type"), "image/svg+xml");
  assertEquals(svg.headers.get("content-security-policy"), SVG_POLICY);
  assertEquals(svg.headers.get("cross-origin-resource-policy"), "same-origin");
  assertEquals(svg.headers.get("x-content-type-options"), "nosniff");

  const error = await handler(image("docs/none.png"));
  await error.body?.cancel();
  assertEquals(error.headers.get("content-security-policy"), API_POLICY);
  assertEquals(error.headers.get("cross-origin-opener-policy"), null);

  const script = await handler(get("/app.js", false));
  await script.body?.cancel();
  assertEquals(script.headers.get("content-security-policy"), API_POLICY);
  assertEquals(script.headers.get("cross-origin-opener-policy"), null);
  assertEquals(script.headers.get("x-content-type-options"), "nosniff");
});
