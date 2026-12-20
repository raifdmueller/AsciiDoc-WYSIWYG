// SUC-01, SUC-02, BR-14, REQ-032, REQ-040: the HTTP API, tested behind its Request -> Response interface.
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import {
  BodyBudget,
  createHandler,
  type HandlerConfig,
  MAX_BODY_BYTES,
  MAX_BODY_WITH_FILES_BYTES,
  MAX_PUBLISH_BODY_BYTES,
} from "../src/http/handler.ts";
import type { PublishResult } from "../src/domain/publish.ts";
import type { HandoverRequest, HandoverResult } from "../src/domain/handover.ts";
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
    images: {
      list: () => Promise.resolve({ ok: true, paths: [], truncated: false }),
      read: () => Promise.resolve({ ok: false, error: "NOT_FOUND" }),
      checkNewFile: () => Promise.resolve({ ok: true, free: true }),
    },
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

Deno.test("SUC-02-R3: in Git mode the status adds branch, upstream, publish and the clone's state", async () => {
  const git = {
    branch: "feature/a",
    upstream: null,
    publish: "no-upstream" as const,
    workingCopy: "ready" as const,
  };
  const { handler } = setup({
    status: { version: "0.1.0", mode: "git", projectName: "my-docs" },
    gitState: () => Promise.resolve(git),
  });
  const res = await handler(request("/api/v1/status"));
  assertEquals(await res.json(), {
    version: "0.1.0",
    mode: "git",
    project: { name: "my-docs" },
    git: { branch: "feature/a", upstream: null, publish: "no-upstream", workingCopy: "ready" },
  });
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
        // REQ-127 replaces REQ-040 for the editor page itself; errors keep REQ-040.
        const page = path === "/" && res.status === 200;
        assertEquals(
          res.headers.get("content-security-policy"),
          page
            ? "default-src 'self'; script-src 'self'; img-src 'self' blob:; object-src 'none'; form-action 'none'; worker-src 'none'; base-uri 'none'; frame-ancestors 'none'"
            : "default-src 'self'; base-uri 'none'; frame-ancestors 'none'",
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
  const del = await handler(request("/api/v1/document?path=index.adoc", { method: "DELETE" }));
  assertEquals(del.status, 405);
  assertEquals(del.headers.get("allow"), "GET, PUT");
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

/** A save request; like a browser, it declares the body's length unless `length` is null. */
function put(path: string, body: string, extra: { length?: string | null } = {}) {
  const r = request(`/api/v1/document?path=${encodeURIComponent(path)}`, { method: "PUT" });
  const headers = new Headers(r.headers);
  headers.set("content-type", "application/json");
  const length = extra.length === undefined
    ? String(new TextEncoder().encode(body).length)
    : extra.length;
  if (length !== null) headers.set("content-length", length);
  return new Request(r.url, { method: "PUT", headers, body });
}

const INDEX_REVISION = async () => {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode("= Title\n")),
  );
  return "sha256:" + [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
};

Deno.test("SUC-04: PUT /api/v1/document saves and returns the new revision", async () => {
  const { handler, log } = setup();
  const content = "= Title\n\nNew.\n";
  const res = await handler(
    put("index.adoc", JSON.stringify({ baseRevision: await INDEX_REVISION(), content })),
  );
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.unchanged, false);
  assert(/^sha256:[0-9a-f]{64}$/.test(body.revision));
  assertEquals(log.length, 1);
  assert(/^save "index\.adoc" 200 SAVED \d+ms$/.test(log[0]), log[0]);
});

Deno.test("SUC-11: a save the working copy did not take over answers 200 with adopted false", async () => {
  const fake = new FakeWorkingCopy(
    new Map([["index.adoc", new TextEncoder().encode("= Title\n")]]),
  );
  fake.beforeAdopt = () => fake.commitByOthers("colleague");
  const { handler, log } = setup({ documents: new DocumentService(fake) });
  const res = await handler(
    put("index.adoc", JSON.stringify({ baseRevision: await INDEX_REVISION(), content: "= T\n" })),
  );
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals([body.unchanged, body.adopted], [false, false]);
  assertEquals(log[1], 'save "index.adoc" detail: the working copy changed during the save');
});

Deno.test("api-security.feature: Every save attempt is logged", async () => {
  const { handler, log } = setup();
  const base = await INDEX_REVISION();
  for (
    const body of [JSON.stringify({ baseRevision: base, content: "= Title\n\nx\n" }), "{", "[]"]
  ) {
    await (await handler(put("index.adoc", body))).body?.cancel();
  }
  assertEquals(log.map((l) => l.replace(/\d+ms$/, "")), [
    'save "index.adoc" 200 SAVED ',
    'save "index.adoc" 400 INVALID_REQUEST ',
    'save "index.adoc" 400 INVALID_REQUEST ',
  ]);
});

Deno.test("api-security.feature: Token and contents never appear in the log", async () => {
  const fake = new FakeWorkingCopy(
    new Map([["index.adoc", new TextEncoder().encode("= Title\n")]]),
  );
  fake.failOn = "push";
  const { handler, log } = setup({ documents: new DocumentService(fake) });
  const secret = "Secret paragraph text";
  await handler(request("/api/v1/document?path=index.adoc"));
  const res = await handler(
    put("index.adoc", JSON.stringify({ baseRevision: await INDEX_REVISION(), content: secret })),
  );
  assertEquals(res.status, 500);
  assertEquals(await errorCode(res), "INTERNAL");
  assertEquals(log.length, 2);
  assertStringIncludes(log[1], "detail: push failed");
  assert(!log.join("\n").includes(secret));
  assert(!log.join("\n").includes(TOKEN));
});

Deno.test("SUC-04: save errors map to status codes", async (t) => {
  const base = await INDEX_REVISION();
  const cases: [string, string, string, number, string][] = [
    [
      "bad path",
      "../x.adoc",
      JSON.stringify({ baseRevision: base, content: "x" }),
      400,
      "INVALID_PATH",
    ],
    ["bad JSON", "index.adoc", "not json", 400, "INVALID_REQUEST"],
    ["missing field", "index.adoc", JSON.stringify({ content: "x" }), 400, "INVALID_REQUEST"],
    [
      // SUC-11: a new file whose bytes are no image is refused, not saved without it.
      "new file that is no image",
      "index.adoc",
      JSON.stringify({
        baseRevision: base,
        content: "x",
        files: [{ path: "a.png", data: "AA==" }],
      }),
      422,
      "INVALID_FILE",
    ],
    [
      "new file data no base64",
      "index.adoc",
      JSON.stringify({ baseRevision: base, content: "x", files: [{ path: "a.png", data: "A" }] }),
      400,
      "INVALID_REQUEST",
    ],
    [
      "new file with an unknown field",
      "index.adoc",
      JSON.stringify({
        baseRevision: base,
        content: "x",
        files: [{ path: "a.png", data: "AA==", mode: "755" }],
      }),
      400,
      "INVALID_REQUEST",
    ],
    [
      "new file path no string",
      "index.adoc",
      JSON.stringify({ baseRevision: base, content: "x", files: [{ path: 1, data: "AA==" }] }),
      400,
      "INVALID_REQUEST",
    ],
    [
      "files no list",
      "index.adoc",
      JSON.stringify({ baseRevision: base, content: "x", files: {} }),
      400,
      "INVALID_REQUEST",
    ],
    [
      "unknown field",
      "index.adoc",
      JSON.stringify({ baseRevision: base, content: "x", extra: 1 }),
      400,
      "INVALID_REQUEST",
    ],
    [
      "bad revision",
      "index.adoc",
      JSON.stringify({ baseRevision: "x", content: "x" }),
      400,
      "INVALID_REQUEST",
    ],
    [
      "missing file",
      "nope.adoc",
      JSON.stringify({ baseRevision: base, content: "x" }),
      404,
      "NOT_FOUND",
    ],
    [
      "outdated base",
      "index.adoc",
      JSON.stringify({ baseRevision: "sha256:" + "0".repeat(64), content: "x" }),
      409,
      "CHANGED_ON_DISK",
    ],
  ];
  for (const [name, path, body, status, code] of cases) {
    await t.step(name, async () => {
      const { handler } = setup();
      const res = await handler(put(path, body));
      assertEquals(res.status, status);
      assertEquals(await errorCode(res), code);
    });
  }
});

Deno.test("SEC-11: a body above the cap is refused before it is read", async () => {
  const { handler } = setup();
  const length = String(MAX_BODY_WITH_FILES_BYTES + 1);
  const res = await handler(put("index.adoc", "{}", { length }));
  assertEquals(res.status, 413);
  assertEquals(await errorCode(res), "TOO_LARGE");
});

Deno.test("SEC-11, SUC-11: only a save with new files may use the larger body limit", async () => {
  const { handler } = setup();
  const base = await INDEX_REVISION();
  const length = String(MAX_BODY_BYTES + 1);
  for (const files of [undefined, []]) {
    const body = JSON.stringify({ baseRevision: base, content: "x", files });
    const res = await handler(put("index.adoc", body, { length }));
    assertEquals(res.status, 413);
    assertEquals(await errorCode(res), "TOO_LARGE");
  }
  // With a file the body is read and judged: here the file is no image.
  const body = JSON.stringify({
    baseRevision: base,
    content: "x",
    files: [{ path: "a.png", data: "AA==" }],
  });
  const res = await handler(put("index.adoc", body, { length }));
  assertEquals(res.status, 422);
});

Deno.test("SUC-11, BR-42: a save with a new picture writes its decoded bytes", async () => {
  const fake = new FakeWorkingCopy(
    new Map([["index.adoc", new TextEncoder().encode("= Title\n")]]),
  );
  const { handler } = setup({ documents: new DocumentService(fake) });
  const png = new Uint8Array([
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
    0xff,
    0x00,
  ]);
  const data = btoa(String.fromCharCode(...png));
  const res = await handler(put(
    "index.adoc",
    JSON.stringify({
      baseRevision: await INDEX_REVISION(),
      content: "= Title\n\nimage::a.png[]\n",
      files: [{ path: "images/a.png", data }],
    }),
  ));
  assertEquals(res.status, 200);
  assertEquals(fake.history.at(-1)?.files.get("images/a.png"), png);
});

Deno.test("SUC-11: a taken name answers 409 NAME_TAKEN with the path, never the content", async () => {
  const png = new Uint8Array([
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
    0xff,
    0x00,
  ]);
  const fake = new FakeWorkingCopy(
    new Map([["index.adoc", new TextEncoder().encode("= Title\n")], ["images/A.png", png]]),
  );
  const { handler, log } = setup({ documents: new DocumentService(fake) });
  const res = await handler(put(
    "index.adoc",
    JSON.stringify({
      baseRevision: await INDEX_REVISION(),
      content: "= Title\n\nimage::a.png[]\n",
      files: [{ path: "images/a.png", data: btoa(String.fromCharCode(...png, 1)) }],
    }),
  ));
  assertEquals(res.status, 409);
  const body = await res.json();
  assertEquals([body.code, body.path], ["NAME_TAKEN", "images/a.png"]);
  assertEquals(log.some((l) => l.includes("images/a.png")), false);
});

Deno.test("add-image.feature: The backend refuses unsafe new paths", async (t) => {
  const cases: [string, number, string][] = [
    ["docs./a.png", 422, "INVALID_FILE"],
    ["docs/con/a.png", 422, "INVALID_FILE"],
    ["docs/IMAGES~1/a.png", 422, "INVALID_FILE"],
    ["docs/images/a.png:x", 400, "INVALID_REQUEST"],
    ["Docs/images/logo.png", 409, "NAME_TAKEN"],
  ];
  const png = new Uint8Array([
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
    0xff,
    0x00,
  ]);
  for (const [path, status, code] of cases) {
    await t.step(path, async () => {
      const fake = new FakeWorkingCopy(
        new Map([
          ["index.adoc", new TextEncoder().encode("= Title\n")],
          ["docs/images/logo.png", new Uint8Array([...png, 1])],
        ]),
      );
      const { handler } = setup({ documents: new DocumentService(fake) });
      const res = await handler(put(
        "index.adoc",
        JSON.stringify({
          baseRevision: await INDEX_REVISION(),
          content: "= Title\n\nimage::a.png[]\n",
          files: [{ path, data: btoa(String.fromCharCode(...png)) }],
        }),
      ));
      assertEquals(res.status, status);
      const body = await res.json();
      assertEquals(body.code, code);
      if (status !== 400) assertEquals(body.path, path);
      if (status === 422) assertEquals(body.reason, "folder");
      assertEquals(fake.pushed, []);
    });
  }
});

Deno.test("SUC-12: GET /api/v1/new-file answers the check", async (t) => {
  const answers = {
    free: { ok: true, free: true },
    taken: { ok: true, free: false, reason: "taken" },
    invalid: { ok: false, error: "INVALID_PATH" },
    busy: { ok: false, error: "BUSY" },
    broken: { ok: false, error: "INTERNAL", detail: "boom" },
  } as const;
  const cases: [keyof typeof answers, number, unknown][] = [
    ["free", 200, { free: true }],
    ["taken", 200, { free: false, reason: "taken" }],
    ["invalid", 400, "INVALID_PATH"],
    ["busy", 503, "BUSY"],
    ["broken", 500, "INTERNAL"],
  ];
  for (const [name, status, want] of cases) {
    await t.step(name, async () => {
      const asked: string[] = [];
      const { handler, log } = setup({
        images: {
          list: () => Promise.reject(new Error("unused")),
          read: () => Promise.reject(new Error("unused")),
          checkNewFile: (path) => {
            asked.push(path);
            return Promise.resolve(answers[name]);
          },
        },
      });
      const res = await handler(request("/api/v1/new-file?path=images%2Fneu.png"));
      assertEquals(res.status, status);
      assertEquals(asked, ["images/neu.png"]);
      const body = await res.json();
      assertEquals(typeof want === "string" ? body.code : body, want);
      assertEquals(res.headers.get("retry-after"), name === "busy" ? "5" : null);
      assertEquals(log.some((l) => l.includes("neu.png")), false);
    });
  }
});

Deno.test("OWASP review F-5: a full save queue answers 503 BUSY before reading the body", async () => {
  let bodyRead = false;
  const busy = {
    load: () => Promise.reject(new Error("unused")),
    save: () => Promise.reject(new Error("must not be called")),
    list: () => Promise.reject(new Error("unused")),
    isBusy: true,
  };
  const { handler } = setup({ documents: busy });
  const stream = new ReadableStream({
    pull(c) {
      bodyRead = true;
      c.close();
    },
  }, { highWaterMark: 0 });
  const r = put("index.adoc", "");
  const res = await handler(
    new Request(r.url, { method: "PUT", headers: r.headers, body: stream }),
  );
  assertEquals(res.status, 503);
  assertEquals(res.headers.get("retry-after"), "5");
  assertEquals(await errorCode(res), "BUSY");
  assert(!bodyRead);
});

Deno.test("epic-review-r3.feature: A full queue refuses a publish before reading it", async () => {
  // Fagan suspicion S-06 of the epic #137 review: the publish read its body first.
  let bodyRead = false;
  const busy = {
    load: () => Promise.reject(new Error("unused")),
    save: () => Promise.reject(new Error("unused")),
    list: () => Promise.reject(new Error("unused")),
    isBusy: true,
  };
  const { handler } = setup({
    status: { version: "0.1.0", mode: "git", projectName: "my-docs" },
    documents: busy,
    drafts: {
      list: () => Promise.reject(new Error("unused")),
      discard: () => Promise.reject(new Error("unused")),
      publish: () => Promise.reject(new Error("must not be called")),
    },
  });
  const stream = new ReadableStream({
    pull(c) {
      bodyRead = true;
      c.enqueue(new TextEncoder().encode("{}"));
      c.close();
    },
  }, { highWaterMark: 0 });
  const r = post("/api/v1/publish", "{}");
  const res = await handler(
    new Request(r.url, { method: "POST", headers: r.headers, body: stream }),
  );
  assertEquals([res.status, await errorCode(res)], [503, "BUSY"]);
  assertEquals(res.headers.get("retry-after"), "5");
  assert(!bodyRead);
});

/** A body that sends `chunks`, one every `everyMs`, then never ends; records whether it was read. */
function slowBody(chunks: string[], everyMs: number) {
  const state = { read: false, cancelled: false };
  let i = 0;
  const stream = new ReadableStream<Uint8Array>({
    async pull(c) {
      state.read = true;
      if (i < chunks.length) {
        await new Promise((r) => setTimeout(r, everyMs));
        c.enqueue(new TextEncoder().encode(chunks[i++]));
      } else await new Promise(() => {}); // stalls
    },
    cancel() {
      state.cancelled = true;
    },
  }, { highWaterMark: 0 });
  return { stream, state };
}

const withBody = (length: string, body: ReadableStream<Uint8Array>) => {
  const r = put("index.adoc", "", { length });
  return new Request(r.url, { method: "PUT", headers: r.headers, body });
};

Deno.test("add-image.feature: Saves without a declared length are refused (backend)", async () => {
  const { handler, log } = setup();
  const res = await handler(put("index.adoc", "{}", { length: null }));
  assertEquals(res.status, 411);
  assertEquals(await errorCode(res), "LENGTH_REQUIRED");
  assertEquals(log[0].replace(/\d+ms$/, ""), 'save "index.adoc" 411 LENGTH_REQUIRED ');
  const bad = await handler(put("index.adoc", "{}", { length: "-1" }));
  assertEquals([bad.status, await errorCode(bad)], [400, "INVALID_REQUEST"]);
});

Deno.test("REQ-128: declared lengths beyond the budget get 503 BUSY before reading", async () => {
  const budget = new BodyBudget(100);
  const { handler } = setup({ body: { budget } });
  const big = slowBody(["x"], 1);
  const res = await handler(withBody("101", big.stream));
  assertEquals(res.status, 503);
  assertEquals(res.headers.get("retry-after"), "5");
  assertEquals(await errorCode(res), "BUSY");
  assert(!big.state.read);
  // A save holds its reservation until it ends; then the budget is free again.
  const fake = new FakeWorkingCopy(
    new Map([["index.adoc", new TextEncoder().encode("= Title\n")]]),
  );
  let release = () => {};
  fake.beforePush = () => new Promise((r) => (release = r));
  const held = setup({
    documents: new DocumentService(fake),
    body: { budget: new BodyBudget(200) },
  });
  const content = JSON.stringify({ baseRevision: await INDEX_REVISION(), content: "= T\n\nx\n" });
  assert(content.length > 100 && content.length <= 200, String(content.length));
  const first = held.handler(put("index.adoc", content));
  await new Promise((r) => setTimeout(r, 20));
  const second = await held.handler(put("index.adoc", content));
  assertEquals(second.status, 503);
  release();
  assertEquals((await first).status, 200);
  const third = await held.handler(put("index.adoc", content));
  assertEquals(third.status, 200);
});

Deno.test("REQ-128: a body that stalls or takes too long is aborted", async () => {
  const { handler, log } = setup({ body: { idleMs: 50, totalMs: 10_000 } });
  const stalled = slowBody(['{"base'], 1);
  const res = await handler(withBody("100", stalled.stream));
  assertEquals([res.status, await errorCode(res)], [400, "INVALID_REQUEST"]);
  assert(stalled.state.cancelled);
  assertEquals(log[1], 'save "index.adoc" detail: body stalled');
  const slow = setup({ body: { idleMs: 1_000, totalMs: 100 } });
  const trickle = slowBody(Array(50).fill("x"), 20);
  const late = await slow.handler(withBody("100", trickle.stream));
  assertEquals(late.status, 400);
  assertEquals(slow.log[1], 'save "index.adoc" detail: body too slow');
});

Deno.test("REQ-128: no more than the declared length is read", async () => {
  const { handler } = setup();
  const res = await handler(withBody("3", slowBody(["{}", "{}"], 1).stream));
  assertEquals([res.status, await errorCode(res)], [413, "TOO_LARGE"]);
});

Deno.test("OWASP review F-4: a Host header that is no valid authority gets 403, not 500", async () => {
  const { handler, log } = setup();
  const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen: () => {} }, handler);
  try {
    const conn = await Deno.connect({ hostname: "127.0.0.1", port: server.addr.port });
    await conn.write(
      new TextEncoder().encode(
        `GET /api/v1/status HTTP/1.1\r\nHost: 127.0.0.1:${PORT}.\r\nConnection: close\r\n\r\n`,
      ),
    );
    let answer = "";
    const buf = new Uint8Array(4096);
    for (let n; (n = await conn.read(buf)) !== null;) {
      answer += new TextDecoder().decode(buf.subarray(0, n));
    }
    conn.close();
    assertStringIncludes(answer.split("\r\n")[0], "403");
    assertStringIncludes(answer, "FORBIDDEN_HOST");
    assert(log.some((l) => l.includes("FORBIDDEN_HOST")));
  } finally {
    await server.shutdown();
  }
});

Deno.test("REQ-078: a 409 conflict answer carries latest; the log never does", async () => {
  const { handler, log } = setup();
  const res = await handler(
    put("index.adoc", JSON.stringify({ baseRevision: "sha256:" + "0".repeat(64), content: "x" })),
  );
  assertEquals(res.status, 409);
  const body = await res.json();
  assertEquals(body.code, "CHANGED_ON_DISK");
  assertEquals(body.latest, { content: "= Title\n", revision: await INDEX_REVISION() });
  assertEquals(Object.keys(body).sort(), ["code", "latest", "message"]);
  assert(!log.join("\n").includes("= Title"), "REQ-037: no content in the log");
});

Deno.test("REQ-079: GET /api/v1/documents lists the documents", async () => {
  const { handler, log } = setup();
  const res = await handler(request("/api/v1/documents"));
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("cache-control"), "no-store");
  assertEquals(await res.json(), {
    documents: [{ path: "index.adoc" }, { path: "latin1.adoc" }],
    truncated: false,
  });
  assert(/^list 200 2 paths \d+ms$/.test(log[0]), log[0]);
});

Deno.test("open-from-tree.feature: The document list needs the access token", async () => {
  const { handler } = setup();
  const res = await handler(request("/api/v1/documents", { auth: null }));
  assertEquals(res.status, 401);
  assertEquals(await errorCode(res), "UNAUTHORIZED");
});

Deno.test("SUC-06: list errors map to 503 BUSY and 500 INTERNAL; other methods are refused", async () => {
  const busy = new FakeWorkingCopy(new Map([["a.adoc", new TextEncoder().encode("x")]]));
  let release = () => {};
  busy.beforeList = () => new Promise((r) => (release = r));
  const one = setup({ documents: new DocumentService(busy) });
  const first = one.handler(request("/api/v1/documents"));
  const second = await one.handler(request("/api/v1/documents"));
  assertEquals([second.status, await errorCode(second)], [503, "BUSY"]);
  assertEquals(second.headers.get("retry-after"), "5");
  release();
  assertEquals((await first).status, 200);

  const broken = new FakeWorkingCopy();
  broken.failOn = "list";
  const two = setup({ documents: new DocumentService(broken) });
  const failed = await two.handler(request("/api/v1/documents"));
  assertEquals([failed.status, await errorCode(failed)], [500, "INTERNAL"]);
  assertStringIncludes(two.log.join("\n"), "list detail: list failed");

  const post = await setup().handler(request("/api/v1/documents", { method: "POST" }));
  assertEquals([post.status, post.headers.get("allow")], [405, "GET"]);
});

Deno.test("SUC-13, SUC-03-R3: the draft mark of a save and a load reaches the answer", async () => {
  const saved: string[] = [];
  const documents = {
    load: (path: string) =>
      Promise.resolve({
        ok: true as const,
        path,
        content: "= T\n",
        revision: "r",
        draft: "changed-outside" as const,
      }),
    save: (path: string) => {
      saved.push(path);
      return Promise.resolve({
        ok: true as const,
        revision: "r2",
        unchanged: false,
        draft: "saved" as const,
      });
    },
    list: () => Promise.resolve({ ok: true as const, paths: [], truncated: false }),
    isBusy: false,
  };
  const { handler } = setup({
    status: { version: "0.1.0", mode: "git", projectName: "my-docs" },
    documents,
  });
  const res = await handler(
    put("index.adoc", JSON.stringify({ baseRevision: await INDEX_REVISION(), content: "= T\n" })),
  );
  assertEquals([res.status, await res.json()], [200, {
    revision: "r2",
    unchanged: false,
    draft: "saved",
  }]);
  assertEquals(saved, ["index.adoc"]);
  const loaded = await handler(request("/api/v1/document?path=index.adoc"));
  assertEquals((await loaded.json()).draft, "changed-outside");
});

Deno.test("SUC-13, BR-113: mergedWith reaches the Draft Service in Git mode only", async () => {
  const tip = "c".repeat(40);
  const received: (string | undefined)[] = [];
  const documents = {
    load: () => Promise.resolve({ ok: false as const, error: "NOT_FOUND" as const }),
    save: (_p: string, _b: string, _c: string, _f?: unknown, mergedWith?: string) => {
      received.push(mergedWith);
      return Promise.resolve({ ok: true as const, revision: "r2", unchanged: false });
    },
    list: () => Promise.resolve({ ok: true as const, paths: [], truncated: false }),
    isBusy: false,
  };
  const body = async (extra: Record<string, unknown>) =>
    JSON.stringify({ baseRevision: await INDEX_REVISION(), content: "= T\n", ...extra });
  const git = setup({
    status: { version: "0.1.0", mode: "git", projectName: "my-docs" },
    documents,
  });
  assertEquals((await git.handler(put("index.adoc", await body({ mergedWith: tip })))).status, 200);
  assertEquals((await git.handler(put("index.adoc", await body({})))).status, 200);
  for (const wrong of [42, null, ["x"]]) {
    const res = await git.handler(put("index.adoc", await body({ mergedWith: wrong })));
    assertEquals([res.status, await errorCode(res)], [400, "INVALID_REQUEST"], String(wrong));
  }
  assertEquals(received, [tip, undefined]);
  const wiki = setup({ documents });
  const res = await wiki.handler(put("index.adoc", await body({ mergedWith: tip })));
  assertEquals([res.status, await errorCode(res)], [400, "INVALID_REQUEST"]);
  assertEquals(received, [tip, undefined]);
});

Deno.test("SUC-13, BR-54: DOCUMENT_NOT_CLEAN answers 409", async () => {
  const documents = {
    load: () => Promise.resolve({ ok: false as const, error: "NOT_FOUND" as const }),
    save: () => Promise.resolve({ ok: false as const, error: "DOCUMENT_NOT_CLEAN" as const }),
    list: () => Promise.resolve({ ok: true as const, paths: [], truncated: false }),
    isBusy: false,
  };
  const { handler } = setup({
    status: { version: "0.1.0", mode: "git", projectName: "my-docs" },
    documents,
  });
  const res = await handler(
    put("index.adoc", JSON.stringify({ baseRevision: await INDEX_REVISION(), content: "= T\n" })),
  );
  assertEquals([res.status, await errorCode(res)], [409, "DOCUMENT_NOT_CLEAN"]);
});

const LISTING = {
  kind: "document" as const,
  path: "guide.adoc",
  state: "saved" as const,
  revision: "sha256:" + "a".repeat(64),
  branch: "main",
  savedAt: "2026-12-19T10:00:00.000Z",
  pictures: ["images/new.png"],
};

Deno.test("SUC-14, SUC-15: Wiki mode has no draft routes", async () => {
  const { handler } = setup();
  for (
    const [path, method] of [
      ["/api/v1/drafts", "GET"],
      ["/api/v1/draft?path=a.adoc", "DELETE"],
      ["/api/v1/publish", "POST"],
    ]
  ) {
    const res = await handler(request(path, { method }));
    assertEquals([res.status, await errorCode(res)], [404, "NOT_FOUND"], `${method} ${path}`);
  }
});

Deno.test("SUC-14: GET /api/v1/drafts answers the list as DTOs", async () => {
  const { handler } = setup({
    status: { version: "0.1.0", mode: "git", projectName: "my-docs" },
    drafts: {
      list: () =>
        Promise.resolve({
          ok: true,
          drafts: [LISTING, {
            kind: "picture",
            path: "images/new.png",
            state: "saved",
            revision: "sha256:" + "b".repeat(64),
            branch: null,
            savedAt: "2026-12-19T10:00:00.000Z",
            unused: false,
          }],
        }),
      discard: () => Promise.resolve({ ok: true, restored: true }),
      publish: () => Promise.resolve({ ok: false, error: "INTERNAL" }),
    },
  });
  const res = await handler(request("/api/v1/drafts"));
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.drafts[0], LISTING);
  assertEquals(body.drafts[1].branch, null);
  assertEquals(body.drafts[1].unused, false);
});

Deno.test("BR-138, SUC-14: GET /api/v1/drafts answers a full queue with 503 BUSY", async () => {
  const { handler } = setup({
    status: { version: "0.1.0", mode: "git", projectName: "my-docs" },
    drafts: {
      list: () => Promise.resolve({ ok: false, error: "BUSY" }),
      discard: () => Promise.resolve({ ok: true, restored: true }),
      publish: () => Promise.resolve({ ok: false, error: "INTERNAL" }),
    },
  });
  const res = await handler(request("/api/v1/drafts"));
  assertEquals([res.status, await errorCode(res)], [503, "BUSY"]);
  assertEquals(res.headers.get("retry-after"), "5");
});

Deno.test("SUC-15: DELETE /api/v1/draft passes path and revision and maps every error", async () => {
  const seen: [string, string][] = [];
  let answer: Awaited<ReturnType<NonNullable<HandlerConfig["drafts"]>["discard"]>> = {
    ok: true,
    restored: true,
  };
  const { handler, log } = setup({
    status: { version: "0.1.0", mode: "git", projectName: "my-docs" },
    drafts: {
      list: () => Promise.resolve({ ok: true, drafts: [] }),
      discard: (path, revision) => {
        seen.push([path, revision]);
        return Promise.resolve(answer);
      },
      publish: () => Promise.resolve({ ok: false, error: "INTERNAL" }),
    },
  });
  const revision = "sha256:" + "c".repeat(64);
  const url = `/api/v1/draft?path=guide.adoc&revision=${revision}`;
  let res = await handler(request(url, { method: "DELETE", origin: ORIGIN }));
  assertEquals([res.status, await res.json()], [200, { restored: true }]);
  assertEquals(seen, [["guide.adoc", revision]]);
  assertStringIncludes(log.join("\n"), 'discard "guide.adoc" 200');
  const cases = [
    ["INVALID_PATH", 400],
    ["INVALID_REQUEST", 400],
    ["NO_DRAFT", 404],
    ["DRAFT_CHANGED", 409],
    ["PICTURE_IN_USE", 409],
    ["WORKING_COPY_NOT_READY", 409],
    ["INTERNAL", 500],
    ["BUSY", 503],
  ] as const;
  for (const [code, status] of cases) {
    answer = { ok: false, error: code };
    res = await handler(request(url, { method: "DELETE" }));
    assertEquals([res.status, await errorCode(res)], [status, code]);
  }
  // Other methods on the draft routes are refused.
  res = await handler(request(url, { method: "POST" }));
  assertEquals([res.status, res.headers.get("allow")], [405, "DELETE"]);
  await res.body?.cancel();
});

/** A POST with a JSON body and its declared length; `length: null` leaves the header out. */
function post(path: string, body: string, length: string | null = String(body.length)) {
  const req = request(path, { method: "POST", origin: ORIGIN });
  const headers = new Headers(req.headers);
  headers.set("content-type", "application/json");
  if (length !== null) headers.set("content-length", length);
  return new Request(req.url, { method: "POST", headers, body });
}

Deno.test("SUC-16: POST /api/v1/publish passes the body and maps every answer", async () => {
  const seen: unknown[] = [];
  let answer: PublishResult = { ok: true, commit: "c1", branch: "main", adopted: true };
  const { handler, log } = setup({
    status: { version: "0.1.0", mode: "git", projectName: "my-docs" },
    drafts: {
      list: () => Promise.resolve({ ok: true, drafts: [] }),
      discard: () => Promise.resolve({ ok: true, restored: true }),
      publish: (body) => {
        seen.push(body);
        return Promise.resolve(answer);
      },
    },
  });
  const body = JSON.stringify({ message: "Secret plan", paths: ["guide.adoc"] });
  let res = await handler(post("/api/v1/publish", body));
  assertEquals([res.status, await res.json()], [200, {
    commit: "c1",
    branch: "main",
    adopted: true,
  }]);
  assertEquals(seen, [{ message: "Secret plan", paths: ["guide.adoc"] }]);
  assertStringIncludes(log.join("\n"), "publish 200 ADOPTED");
  assert(!log.join("\n").includes("Secret plan"), "BR-129: never the message");
  answer = { ok: true, commit: "c1", branch: "main", adopted: false, reason: "diverged" };
  res = await handler(post("/api/v1/publish", body));
  assertEquals((await res.json()).reason, "diverged");
  // UC-14 extension 5a: the branch reaches the Draft Service; the answer names the remote.
  const branch = "asciidoc-editor/2026-12-19-guide";
  answer = { ok: true, commit: "c2", branch, adopted: false, remote: "a local folder" };
  res = await handler(
    post("/api/v1/publish", JSON.stringify({ message: "M", paths: ["guide.adoc"], branch })),
  );
  assertEquals([res.status, await res.json()], [200, {
    commit: "c2",
    branch,
    adopted: false,
    remote: "a local folder",
  }]);
  assertEquals(seen.at(-1), { message: "M", paths: ["guide.adoc"], branch });
  const cases: [PublishResult, number, Record<string, unknown>][] = [
    [{ ok: false, error: "INVALID_REQUEST" }, 400, {}],
    [{ ok: false, error: "NO_BRANCH" }, 409, {}],
    [{ ok: false, error: "TARGET_CHANGED", paths: ["a.adoc"], branch: "release" }, 409, {
      paths: ["a.adoc"],
      branch: "release",
    }],
    [{ ok: false, error: "DRAFT_CHANGED", paths: ["a.adoc"] }, 409, { paths: ["a.adoc"] }],
    [{ ok: false, error: "LOCAL_COMMITS", paths: ["a.adoc"] }, 409, { paths: ["a.adoc"] }],
    [{ ok: false, error: "CHANGED_BY_OTHERS", documents: [], more: true }, 409, {
      documents: [],
      more: true,
    }],
    [{ ok: false, error: "NAME_TAKEN", path: "images/a.png" }, 409, { path: "images/a.png" }],
    [{ ok: false, error: "WORKING_COPY_NOT_READY" }, 409, {}],
    [{ ok: false, error: "TOO_LARGE" }, 413, {}],
    [{ ok: false, error: "NOT_A_DRAFT", path: "notes.txt" }, 422, { path: "notes.txt" }],
    [{ ok: false, error: "INTERNAL" }, 500, {}],
    [{ ok: false, error: "REMOTE_REJECTED", reason: "protected" }, 502, { reason: "protected" }],
    [{ ok: false, error: "BRANCH_TAKEN" }, 409, {}],
    [{ ok: false, error: "REMOTE_UNREACHABLE" }, 503, {}],
    [{ ok: false, error: "BUSY" }, 503, {}],
  ];
  for (const [result, status, fields] of cases) {
    answer = result;
    res = await handler(post("/api/v1/publish", body));
    const json = await res.json();
    const code = result.ok ? "" : result.error;
    assertEquals([res.status, json.code], [status, code]);
    for (const [key, value] of Object.entries(fields)) {
      assertEquals(json[key], value, `${code} ${key}`);
    }
    if (code === "BUSY") assertEquals(res.headers.get("retry-after"), "5");
  }
});

Deno.test("SUC-16: POST /api/v1/publish refuses a body before the Draft Service sees it", async () => {
  let calls = 0;
  const { handler } = setup({
    status: { version: "0.1.0", mode: "git", projectName: "my-docs" },
    drafts: {
      list: () => Promise.resolve({ ok: true, drafts: [] }),
      discard: () => Promise.resolve({ ok: true, restored: true }),
      publish: () => {
        calls++;
        return Promise.resolve({ ok: false, error: "INTERNAL" });
      },
    },
  });
  let res = await handler(post("/api/v1/publish", "{}", null));
  assertEquals([res.status, await errorCode(res)], [411, "LENGTH_REQUIRED"]);
  res = await handler(post("/api/v1/publish", "{}", String(MAX_PUBLISH_BODY_BYTES + 1)));
  assertEquals([res.status, await errorCode(res)], [413, "TOO_LARGE"]);
  res = await handler(post("/api/v1/publish", "{not json"));
  assertEquals([res.status, await errorCode(res)], [400, "INVALID_REQUEST"]);
  // The shape of the DTO, before the Draft Service sees a command (A-05).
  for (
    const body of [
      null,
      [],
      {},
      { message: "M" },
      { message: 1, paths: ["guide.adoc"] },
      { message: "M", paths: "guide.adoc" },
      { message: "M", paths: [1] },
      { message: "M", paths: ["guide.adoc"], branch: 1 },
      { message: "M", paths: ["guide.adoc"], branch: null },
    ]
  ) {
    res = await handler(post("/api/v1/publish", JSON.stringify(body)));
    assertEquals(
      [res.status, await errorCode(res)],
      [400, "INVALID_REQUEST"],
      JSON.stringify(body),
    );
  }
  res = await handler(request("/api/v1/publish"));
  assertEquals([res.status, res.headers.get("allow")], [405, "POST"]);
  await res.body?.cancel();
  assertEquals(calls, 0);
});

const BASE = `sha256:${"a".repeat(64)}`;

Deno.test("SUC-17: POST /api/v1/handover passes the body and maps every answer", async () => {
  const seen: HandoverRequest[] = [];
  let answer: HandoverResult = {
    ok: true,
    branch: "asciidoc-editor/handover/2026-12-19-index",
    commit: "c1",
    parentFound: true,
    remote: "git.example/team/docs.git",
  };
  const { handler, log } = setup({
    handovers: {
      isBusy: false,
      handover: (request) => {
        seen.push(request);
        return Promise.resolve(answer);
      },
    },
  });
  const png = { path: "images/a.png", data: btoa("\x89PNG") };
  const body = JSON.stringify({
    path: "index.adoc",
    baseRevision: BASE,
    content: "Secret text",
    files: [png],
  });
  let res = await handler(post("/api/v1/handover", body));
  assertEquals([res.status, await res.json()], [200, {
    branch: "asciidoc-editor/handover/2026-12-19-index",
    commit: "c1",
    parentFound: true,
    remote: "git.example/team/docs.git",
  }]);
  assertEquals(seen.map((r) => [r.path, r.baseRevision, r.content, r.files[0].path]), [
    ["index.adoc", BASE, "Secret text", "images/a.png"],
  ]);
  assertEquals([...seen[0].files[0].bytes], [0x89, 0x50, 0x4e, 0x47]);
  assertStringIncludes(log.join("\n"), "handover 200 HANDED_OVER");
  assert(!log.join("\n").includes("Secret text"), "REQ-037: never the content");
  const cases: [HandoverResult, number, Record<string, unknown>][] = [
    [{ ok: false, error: "INVALID_PATH" }, 400, {}],
    [{ ok: false, error: "INVALID_REQUEST" }, 400, {}],
    [{ ok: false, error: "NOT_FOUND" }, 404, {}],
    [{ ok: false, error: "NO_BRANCH" }, 409, {}],
    [{ ok: false, error: "NAME_TAKEN", path: "images/a.png" }, 409, { path: "images/a.png" }],
    [{ ok: false, error: "LFS", path: "images/a.png" }, 409, { path: "images/a.png" }],
    [{ ok: false, error: "WORKING_COPY_NOT_READY", detail: "filtered" }, 409, {}],
    [{ ok: false, error: "TOO_LARGE" }, 413, {}],
    [{ ok: false, error: "INVALID_FILE", path: "images/a.png", reason: "ignored" }, 422, {
      path: "images/a.png",
      reason: "ignored",
    }],
    [{ ok: false, error: "INTERNAL" }, 500, {}],
    [{ ok: false, error: "REMOTE_REJECTED", remoteReason: "protected" }, 502, {
      reason: "protected",
    }],
    [{ ok: false, error: "REMOTE_UNREACHABLE" }, 503, {}],
    [{ ok: false, error: "BUSY" }, 503, {}],
  ];
  for (const [result, status, fields] of cases) {
    answer = result;
    res = await handler(post("/api/v1/handover", body));
    const json = await res.json();
    const code = result.ok ? "" : result.error;
    assertEquals([res.status, json.code], [status, code]);
    for (const [key, value] of Object.entries(fields)) {
      assertEquals(json[key], value, `${code} ${key}`);
    }
    if (code === "BUSY") assertEquals(res.headers.get("retry-after"), "5");
  }
  assertStringIncludes(log.join("\n"), "handover detail: filtered");
});

Deno.test("SUC-17: POST /api/v1/handover refuses a body before the service sees it", async () => {
  let calls = 0;
  let busy = false;
  const { handler } = setup({
    handovers: {
      get isBusy() {
        return busy;
      },
      handover: () => {
        calls++;
        return Promise.resolve({ ok: false, error: "INTERNAL" });
      },
    },
  });
  let res = await handler(post("/api/v1/handover", "{}", null));
  assertEquals([res.status, await errorCode(res)], [411, "LENGTH_REQUIRED"]);
  res = await handler(post("/api/v1/handover", "{}", String(MAX_BODY_WITH_FILES_BYTES + 1)));
  assertEquals([res.status, await errorCode(res)], [413, "TOO_LARGE"]);
  const valid = { path: "index.adoc", baseRevision: BASE, content: "x" };
  // SUC-11: only a body with new files may use the larger limit.
  res = await handler(
    post("/api/v1/handover", JSON.stringify(valid), String(MAX_BODY_BYTES + 1)),
  );
  assertEquals([res.status, await errorCode(res)], [413, "TOO_LARGE"]);
  res = await handler(post("/api/v1/handover", "{not json"));
  assertEquals([res.status, await errorCode(res)], [400, "INVALID_REQUEST"]);
  for (
    const body of [
      null,
      [],
      {},
      { ...valid, path: 1 },
      { ...valid, baseRevision: null },
      { ...valid, content: 1 },
      { ...valid, extra: true },
      { ...valid, files: "a" },
      { ...valid, files: [{ path: "images/a.png", data: "not base64!" }] },
      { ...valid, files: [{ path: "images/a.png", data: "AA==", more: 1 }] },
    ]
  ) {
    res = await handler(post("/api/v1/handover", JSON.stringify(body)));
    assertEquals(
      [res.status, await errorCode(res)],
      [400, "INVALID_REQUEST"],
      JSON.stringify(body),
    );
  }
  // OWASP review F-5: a full queue refuses before the body is read.
  busy = true;
  res = await handler(post("/api/v1/handover", JSON.stringify(valid)));
  assertEquals([res.status, await errorCode(res)], [503, "BUSY"]);
  res = await handler(request("/api/v1/handover"));
  assertEquals([res.status, res.headers.get("allow")], [405, "POST"]);
  await res.body?.cancel();
  assertEquals(calls, 0);
});

Deno.test("SUC-17: without a hand-over service the route does not exist", async () => {
  const { handler } = setup();
  const res = await handler(post("/api/v1/handover", "{}"));
  assertEquals([res.status, await errorCode(res)], [404, "NOT_FOUND"]);
});
