// SUC-01, SUC-02, BR-14, REQ-032, REQ-040: the HTTP API, tested behind its Request -> Response interface.
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { createHandler, type HandlerConfig } from "../src/http/handler.ts";
import { DocumentService } from "../src/domain/document-service.ts";
import { FakeWorkingCopy } from "./fake-working-copy.ts";

const PORT = 50123;
const TOKEN = "t".repeat(43);
const ORIGIN = `http://127.0.0.1:${PORT}`;

function setup(overrides: Partial<HandlerConfig> = {}) {
  const log: string[] = [];
  const handler = createHandler({
    port: PORT,
    token: TOKEN,
    status: { version: "0.1.0", mode: "wiki", projectName: "my-docs" },
    assets: {
      get: (name) =>
        Promise.resolve(
          name === "index.html"
            ? { body: new TextEncoder().encode("<!doctype html>"), contentType: "text/html" }
            : null,
        ),
    },
    documents: new DocumentService(
      new FakeWorkingCopy(
        new Map([
          ["index.adoc", new TextEncoder().encode("= Title\n")],
          ["latin1.adoc", new Uint8Array([0xf6])],
        ]),
      ),
    ),
    log: (line) => log.push(line),
    ...overrides,
  });
  return { handler, log };
}

function request(
  path: string,
  opts: { host?: string | null; origin?: string; auth?: string | null; method?: string } = {},
) {
  const headers = new Headers();
  const host = opts.host === undefined ? `127.0.0.1:${PORT}` : opts.host;
  if (host !== null) headers.set("host", host);
  if (opts.origin) headers.set("origin", opts.origin);
  const auth = opts.auth === undefined ? `Bearer ${TOKEN}` : opts.auth;
  if (auth !== null) headers.set("authorization", auth);
  return new Request(`http://127.0.0.1:${PORT}${path}`, { method: opts.method ?? "GET", headers });
}

async function errorCode(res: Response): Promise<string> {
  return (await res.json()).code;
}

Deno.test("api-security.feature: Requests failing the access checks are rejected", async (t) => {
  const { handler } = setup();
  const path = "/api/v1/document?path=index.adoc";
  const cases: [string, Parameters<typeof request>[1], number, string][] = [
    ["no Authorization header", { auth: null }, 401, "UNAUTHORIZED"],
    ["a wrong token", { auth: "Bearer wrong" }, 401, "UNAUTHORIZED"],
    ['Host header "evil.example:8080"', { host: "evil.example:8080" }, 403, "FORBIDDEN_HOST"],
    [
      'Origin header "https://evil.example"',
      { origin: "https://evil.example" },
      403,
      "FORBIDDEN_ORIGIN",
    ],
  ];
  for (const [variation, opts, status, code] of cases) {
    await t.step(variation, async () => {
      const res = await handler(request(path, opts));
      assertEquals(res.status, status);
      assertEquals(await errorCode(res), code);
    });
  }
});

Deno.test("REQ-032: the Host check comes before the token check", async () => {
  const { handler } = setup();
  const res = await handler(request("/api/v1/status", { host: "evil.example", auth: null }));
  assertEquals(res.status, 403);
  assertEquals(await errorCode(res), "FORBIDDEN_HOST");
});

Deno.test("VR-08: Host must name the backend's own port; localhost is allowed", async (t) => {
  const { handler } = setup();
  const cases: [string | null, number][] = [
    [`localhost:${PORT}`, 200],
    [`LOCALHOST:${PORT}`, 200],
    [`127.0.0.1:${PORT + 1}`, 403],
    ["127.0.0.1", 403],
    [`127.0.0.1.nip.io:${PORT}`, 403],
    [null, 403],
  ];
  for (const [host, status] of cases) {
    await t.step(String(host), async () => {
      const res = await handler(request("/api/v1/status", { host }));
      assertEquals(res.status, status);
      await res.body?.cancel();
    });
  }
});

Deno.test("VR-09: Origin may be absent or the backend's own", async (t) => {
  const { handler } = setup();
  const cases: [string, number][] = [
    [ORIGIN, 200],
    [`http://localhost:${PORT}`, 200],
    ["null", 403],
    [`https://127.0.0.1:${PORT}`, 403],
    [`http://127.0.0.1:${PORT + 1}`, 403],
  ];
  for (const [origin, status] of cases) {
    await t.step(origin, async () => {
      const res = await handler(request("/api/v1/status", { origin }));
      assertEquals(res.status, status);
      await res.body?.cancel();
    });
  }
});

Deno.test("SUC-02: status returns version, mode and project name", async () => {
  const { handler } = setup();
  const res = await handler(request("/api/v1/status"));
  assertEquals(res.status, 200);
  assertStringIncludes(res.headers.get("content-type") ?? "", "application/json");
  assertEquals(await res.json(), { version: "0.1.0", mode: "wiki", project: { name: "my-docs" } });
});

Deno.test("SEC-12: the editor page needs Host and Origin checks but no token", async () => {
  const { handler } = setup();
  const ok = await handler(request("/", { auth: null }));
  assertEquals(ok.status, 200);
  assertEquals(await ok.text(), "<!doctype html>");
  const evil = await handler(request("/", { auth: null, host: "evil.example" }));
  assertEquals(evil.status, 403);
  await evil.body?.cancel();
});

Deno.test("api-security.feature: Every response carries the security headers", async (t) => {
  const { handler } = setup();
  for (
    const path of [
      "/",
      "/api/v1/status",
      "/api/v1/document?path=a.adoc",
      "/nope",
      "/api/v1/status?x",
    ]
  ) {
    for (const opts of [{}, { auth: null }, { host: "evil.example" }]) {
      await t.step(`${path} ${JSON.stringify(opts)}`, async () => {
        const res = await handler(request(path, opts));
        assertEquals(
          res.headers.get("content-security-policy"),
          "default-src 'self'; base-uri 'none'; frame-ancestors 'none'",
        );
        assertEquals(res.headers.get("referrer-policy"), "no-referrer");
        assertEquals(res.headers.get("x-content-type-options"), "nosniff");
        assertEquals(res.headers.get("access-control-allow-origin"), null);
        await res.body?.cancel();
      });
    }
  }
});

Deno.test("SUC-02: unknown routes and methods are answered without detail", async () => {
  const { handler } = setup();
  const unknown = await handler(request("/api/v1/unknown"));
  assertEquals(unknown.status, 404);
  assertEquals(await errorCode(unknown), "NOT_FOUND");
  const post = await handler(request("/api/v1/status", { method: "POST" }));
  assertEquals(post.status, 405);
  assertEquals(await errorCode(post), "INVALID_REQUEST");
  assertEquals(post.headers.get("allow"), "GET");
});

Deno.test("SEC-17: rejected requests are logged with reason, never with the token", async () => {
  const { handler, log } = setup();
  await (await handler(request("/api/v1/status", { auth: `Bearer ${TOKEN}x` }))).body?.cancel();
  assertEquals(log.length, 1);
  assertStringIncludes(log[0], "401 UNAUTHORIZED");
  assertStringIncludes(log[0], "GET /api/v1/status");
  assert(!log.join("\n").includes(TOKEN));
});

Deno.test("SUC-03: GET /api/v1/document returns path, content and revision", async () => {
  const { handler } = setup();
  const res = await handler(request("/api/v1/document?path=index.adoc"));
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("cache-control"), "no-store");
  const body = await res.json();
  assertEquals(body.path, "index.adoc");
  assertEquals(body.content, "= Title\n");
  assert(/^sha256:[0-9a-f]{64}$/.test(body.revision), body.revision);
});

Deno.test("SUC-03: errors map to status codes", async (t) => {
  const { handler } = setup();
  const cases: [string, number, string][] = [
    ["/api/v1/document", 400, "INVALID_PATH"],
    ["/api/v1/document?path=", 400, "INVALID_PATH"],
    ["/api/v1/document?path=..%2Fx.adoc", 400, "INVALID_PATH"],
    ["/api/v1/document?path=missing.adoc", 404, "NOT_FOUND"],
    ["/api/v1/document?path=latin1.adoc", 422, "UNSUPPORTED_ENCODING"],
  ];
  for (const [path, status, code] of cases) {
    await t.step(path, async () => {
      const res = await handler(request(path));
      assertEquals(res.status, status);
      assertEquals(await errorCode(res), code);
    });
  }
});
