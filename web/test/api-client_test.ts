// SUC-02: the API Client maps HTTP outcomes to connections; DTOs stay inside.
import { assertEquals } from "@std/assert";
import { ApiClient } from "../src/api-client.ts";
import type { SaveOutcome } from "../src/document-store.ts";

const respond = (status: number, body: unknown = {}): typeof fetch => (_input, init) => {
  assertEquals(new Headers(init?.headers).get("authorization"), "Bearer tok");
  return Promise.resolve(new Response(JSON.stringify(body), { status }));
};

Deno.test("SUC-02: 200 maps the status DTO", async () => {
  const client = new ApiClient(
    "tok",
    respond(200, { version: "0.1.0", mode: "wiki", project: { name: "my-docs" } }),
  );
  assertEquals(await client.connect(), { ok: true, projectName: "my-docs", mode: "wiki" });
});

Deno.test("SUC-02-R3: a Git-mode status maps the Git state, and only its known fields", async () => {
  const git = {
    branch: "main",
    upstream: "origin/main",
    publish: "possible",
    workingCopy: "behind",
  } as const;
  const client = new ApiClient(
    "tok",
    respond(200, { mode: "git", project: { name: "d" }, git: { ...git, extra: "dropped" } }),
  );
  assertEquals(await client.connect(), { ok: true, projectName: "d", mode: "git", git });
});

Deno.test("SUC-02-R3: a Git-mode status without the Git state counts as unreachable", async () => {
  const client = new ApiClient("tok", respond(200, { mode: "git", project: { name: "d" } }));
  assertEquals(await client.connect(), { ok: false, reason: "unreachable" });
});

Deno.test("SUC-02: 401 and 403 mean the link was rejected", async () => {
  for (const status of [401, 403]) {
    assertEquals(await new ApiClient("tok", respond(status)).connect(), {
      ok: false,
      reason: "rejected",
    });
  }
});

Deno.test("SUC-02: network failure and 5xx mean unreachable", async () => {
  const failing: typeof fetch = () => Promise.reject(new TypeError("network"));
  assertEquals(await new ApiClient("tok", failing).connect(), { ok: false, reason: "unreachable" });
  assertEquals(await new ApiClient("tok", respond(500)).connect(), {
    ok: false,
    reason: "unreachable",
  });
});

Deno.test("SUC-03: load maps the document DTO and the error codes", async () => {
  const doc = { path: "a.adoc", content: "Text.", revision: "sha256:" + "1".repeat(64) };
  assertEquals(await new ApiClient("tok", respond(200, doc)).load("a.adoc"), {
    ok: true,
    document: doc,
  });
  const cases: [number, "not-found" | "rejected" | "unreadable"][] = [
    [400, "not-found"],
    [404, "not-found"],
    [401, "rejected"],
    [403, "rejected"],
    [413, "unreadable"],
    [422, "unreadable"],
    [500, "unreadable"],
  ];
  for (const [status, reason] of cases) {
    assertEquals(
      await new ApiClient("tok", respond(status)).load("a.adoc"),
      { ok: false, reason },
      String(status),
    );
  }
  const failing: typeof fetch = () => Promise.reject(new TypeError("network"));
  assertEquals(await new ApiClient("tok", failing).load("a.adoc"), {
    ok: false,
    reason: "unreachable",
  });
});

Deno.test("SUC-03: the path is sent URL-encoded", async () => {
  let url = "";
  const capture: typeof fetch = (input) => {
    url = String(input);
    return Promise.resolve(new Response("{}", { status: 404 }));
  };
  await new ApiClient("tok", capture).load("a b/ä&x.adoc");
  assertEquals(url, "/api/v1/document?path=a%20b%2F%C3%A4%26x.adoc");
});

Deno.test("SUC-04: save sends PUT with the DTO and maps the new revision", async () => {
  let seen: { url: string; method?: string; type: string | null; body: unknown } | null = null;
  const fetchFn: typeof fetch = (input, init) => {
    const headers = new Headers(init?.headers);
    assertEquals(headers.get("authorization"), "Bearer tok");
    seen = {
      url: String(input),
      method: init?.method,
      type: headers.get("content-type"),
      body: JSON.parse(String(init?.body)),
    };
    return Promise.resolve(
      new Response(JSON.stringify({ revision: "sha256:r", unchanged: false })),
    );
  };
  const outcome = await new ApiClient("tok", fetchFn).save("docs/a b.adoc", "sha256:b", "text");
  assertEquals(outcome, { ok: true, revision: "sha256:r" });
  assertEquals(seen, {
    url: "/api/v1/document?path=docs%2Fa%20b.adoc",
    method: "PUT",
    type: "application/json",
    body: { baseRevision: "sha256:b", content: "text" },
  });
});

Deno.test("SUC-04, SPEC-07: save errors map to outcomes for M-02, M-03 and M-07 to M-12", async (t) => {
  type Reason = Exclude<
    Extract<SaveOutcome, { ok: false }>["reason"],
    "name-taken" | "invalid-file"
  >;
  const cases: [number, unknown, Reason][] = [
    [409, { code: "CHANGED_ON_DISK" }, "conflict"],
    [409, { code: "CHANGED_BY_OTHERS" }, "conflict"],
    [409, { code: "WORKING_COPY_NOT_READY" }, "not-ready"],
    [503, { code: "REMOTE_UNREACHABLE" }, "unreachable"],
    [503, { code: "BUSY" }, "failed"],
    [502, { code: "REMOTE_REJECTED" }, "failed"],
    [500, { code: "INTERNAL" }, "failed"],
    [401, { code: "UNAUTHORIZED" }, "rejected"],
    [403, { code: "FORBIDDEN" }, "rejected"],
    [404, { code: "NOT_FOUND" }, "not-found"],
    [413, { code: "TOO_LARGE" }, "too-large"],
    [400, { code: "INVALID_REQUEST" }, "failed"],
  ];
  for (const [status, body, reason] of cases) {
    await t.step(`${status} ${JSON.stringify(body)}`, async () => {
      assertEquals(await new ApiClient("tok", respond(status, body)).save("a.adoc", "r", "c"), {
        ok: false,
        reason,
      });
    });
  }
  const failing: typeof fetch = () => Promise.reject(new TypeError("network"));
  assertEquals(await new ApiClient("tok", failing).save("a.adoc", "r", "c"), {
    ok: false,
    reason: "unreachable",
  });
});

Deno.test("Fagan F-08: a 200 answer that is not JSON maps to a failure, not an exception", async () => {
  const html: typeof fetch = () =>
    Promise.resolve(new Response("<html>proxy</html>", { status: 200 }));
  const client = new ApiClient("tok", html);
  assertEquals(await client.connect(), { ok: false, reason: "unreachable" });
  assertEquals(await client.load("a.adoc"), { ok: false, reason: "unreadable" });
  assertEquals(await client.save("a.adoc", "r", "c"), { ok: false, reason: "failed" });
});

const REV = "sha256:" + "a".repeat(64);

Deno.test("REQ-078: a conflict maps latest when it is well formed", async (t) => {
  const latest = { content: "= Theirs\n", revision: REV };
  for (const code of ["CHANGED_ON_DISK", "CHANGED_BY_OTHERS"]) {
    await t.step(code, async () => {
      const client = new ApiClient("tok", respond(409, { code, message: "m", latest }));
      assertEquals(await client.save("a.adoc", "r", "c"), {
        ok: false,
        reason: "conflict",
        latest,
      });
    });
  }
  await t.step("malformed latest is dropped, the conflict stays", async () => {
    for (
      const bad of [
        { content: 1, revision: REV },
        { content: "x", revision: "sha1:abc" },
        { content: "x" },
        "x",
        null,
      ]
    ) {
      const client = new ApiClient(
        "tok",
        respond(409, { code: "CHANGED_ON_DISK", message: "m", latest: bad }),
      );
      assertEquals(await client.save("a.adoc", "r", "c"), { ok: false, reason: "conflict" });
    }
  });
  await t.step("WORKING_COPY_NOT_READY never carries latest", async () => {
    const client = new ApiClient(
      "tok",
      respond(409, { code: "WORKING_COPY_NOT_READY", message: "m", latest }),
    );
    assertEquals(await client.save("a.adoc", "r", "c"), { ok: false, reason: "not-ready" });
  });
});

Deno.test("SUC-06: list maps the document list DTO", async () => {
  let url = "";
  const client = new ApiClient("tok", (input, init) => {
    url = String(input);
    return respond(200, {
      documents: [{ path: "README.adoc" }, { path: "docs/guide.adoc" }],
      truncated: true,
    })(input, init);
  });
  assertEquals(await client.list(), {
    ok: true,
    paths: ["README.adoc", "docs/guide.adoc"],
    truncated: true,
  });
  assertEquals(url, "/api/v1/documents");
});

Deno.test("SUC-06: list errors and answers that are not ours map to outcomes", async (t) => {
  type Reason = Extract<Awaited<ReturnType<ApiClient["list"]>>, { ok: false }>["reason"];
  const cases: [number, unknown, Reason][] = [
    [401, { code: "UNAUTHORIZED" }, "rejected"],
    [403, { code: "FORBIDDEN_HOST" }, "rejected"],
    [503, { code: "BUSY" }, "busy"],
    [500, { code: "INTERNAL" }, "failed"],
    [200, { documents: "x", truncated: false }, "failed"],
    [200, { documents: [{ path: 1 }], truncated: false }, "failed"],
    [200, { documents: [], truncated: "no" }, "failed"],
    [200, {
      documents: Array.from({ length: 10_001 }, (_, i) => ({ path: `${i}.adoc` })),
      truncated: true,
    }, "failed"],
  ];
  for (const [status, body, reason] of cases) {
    await t.step(`${status} ${JSON.stringify(body).slice(0, 60)}`, async () => {
      assertEquals(await new ApiClient("tok", respond(status, body)).list(), { ok: false, reason });
    });
  }
  const failing: typeof fetch = () => Promise.reject(new TypeError("network"));
  assertEquals(await new ApiClient("tok", failing).list(), { ok: false, reason: "unreachable" });
});

Deno.test("SUC-11: save sends new files in base64 with the document", async () => {
  let body: unknown = null;
  const fetchFn: typeof fetch = (_input, init) => {
    body = JSON.parse(String(init?.body));
    return Promise.resolve(
      new Response(JSON.stringify({ revision: "sha256:r", unchanged: false })),
    );
  };
  // 100,000 bytes: more than one chunk of the encoder, every byte value.
  const bytes = Uint8Array.from({ length: 100_000 }, (_, i) => (i * 7) % 256);
  await new ApiClient("tok", fetchFn).save("a.adoc", "sha256:b", "text", [
    { path: "images/a.png", bytes },
  ]);
  const files = (body as { files: { path: string; data: string }[] }).files;
  assertEquals(files.map((f) => f.path), ["images/a.png"]);
  assertEquals(Uint8Array.from(atob(files[0].data), (c) => c.charCodeAt(0)), bytes);
});

Deno.test("SUC-11: refused new files map to their outcomes, malformed answers to failed", async (t) => {
  const cases: [number, unknown, SaveOutcome][] = [
    [409, { code: "NAME_TAKEN", path: "images/a.png" }, {
      ok: false,
      reason: "name-taken",
      path: "images/a.png",
    }],
    [409, { code: "NAME_TAKEN" }, { ok: false, reason: "failed" }],
    [409, { code: "LFS" }, { ok: false, reason: "lfs" }],
    [422, { code: "INVALID_FILE", path: "images/a.png", reason: "content" }, {
      ok: false,
      reason: "invalid-file",
      path: "images/a.png",
      file: "content",
    }],
    [422, { code: "INVALID_FILE", reason: "duplicate" }, {
      ok: false,
      reason: "invalid-file",
      file: "duplicate",
    }],
    [422, { code: "INVALID_FILE", reason: "other" }, { ok: false, reason: "failed" }],
    [422, { code: "UNSUPPORTED_ENCODING" }, { ok: false, reason: "failed" }],
  ];
  for (const [status, body, outcome] of cases) {
    await t.step(`${status} ${JSON.stringify(body)}`, async () => {
      assertEquals(
        await new ApiClient("tok", respond(status, body)).save("a.adoc", "r", "c"),
        outcome,
      );
    });
  }
});

Deno.test("SUC-10: listImages maps the image list like the document list", async () => {
  const list = { images: [{ path: "a.png" }, { path: "b/c.svg" }], truncated: true };
  assertEquals(await new ApiClient("tok", respond(200, list)).listImages(), {
    ok: true,
    paths: ["a.png", "b/c.svg"],
    truncated: true,
  });
  for (
    const [status, body, reason] of [
      [200, { documents: [], truncated: false }, "failed"],
      [200, { images: [{ path: 1 }], truncated: false }, "failed"],
      [401, {}, "rejected"],
      [503, { code: "BUSY" }, "busy"],
      [500, {}, "failed"],
    ] as const
  ) {
    assertEquals(await new ApiClient("tok", respond(status, body)).listImages(), {
      ok: false,
      reason,
    });
  }
});

const image =
  (status: number, body: Uint8Array<ArrayBuffer> | string, type: string): typeof fetch => () =>
    Promise.resolve(new Response(body, { status, headers: { "content-type": type } }));

Deno.test("SUC-10: readImage returns the bytes of the five image types only", async () => {
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  let url = "";
  const fetchFn: typeof fetch = (input) => {
    url = String(input);
    return image(200, bytes, "image/png")(input);
  };
  assertEquals(await new ApiClient("tok", fetchFn).readImage("a b/c.png"), {
    ok: true,
    bytes,
    type: "image/png",
  });
  assertEquals(url, "/api/v1/image?path=a%20b%2Fc.png");
  assertEquals(
    (await new ApiClient("tok", image(200, "<svg/>", "image/svg+xml; charset=utf-8")).readImage(
      "a.svg",
    )).ok,
    true,
  );
  for (const type of ["text/html", "application/json", ""]) {
    assertEquals(await new ApiClient("tok", image(200, bytes, type)).readImage("a.png"), {
      ok: false,
      reason: "unsupported",
    }, type);
  }
  const big = new Uint8Array(10 * 1024 * 1024 + 1);
  assertEquals(await new ApiClient("tok", image(200, big, "image/png")).readImage("a.png"), {
    ok: false,
    reason: "too-large",
  });
});

Deno.test("SUC-10: readImage maps the error codes", async () => {
  for (
    const [status, reason] of [
      [400, "not-found"],
      [404, "not-found"],
      [401, "rejected"],
      [403, "rejected"],
      [413, "too-large"],
      [415, "unsupported"],
      [503, "busy"],
      [500, "failed"],
    ] as const
  ) {
    assertEquals(await new ApiClient("tok", respond(status)).readImage("a.png"), {
      ok: false,
      reason,
    }, String(status));
  }
  const failing: typeof fetch = () => Promise.reject(new TypeError("network"));
  assertEquals(await new ApiClient("tok", failing).readImage("a.png"), {
    ok: false,
    reason: "unreachable",
  });
});

Deno.test("SUC-12: checkNewFile maps the advice; anything else is unavailable", async () => {
  let url = "";
  const fetchFn: typeof fetch = (input) => {
    url = String(input);
    return Promise.resolve(new Response(JSON.stringify({ free: true })));
  };
  assertEquals(await new ApiClient("tok", fetchFn).checkNewFile("images/a b.png"), "free");
  assertEquals(url, "/api/v1/new-file?path=images%2Fa%20b.png");
  for (
    const [status, body, check] of [
      [200, { free: false, reason: "taken" }, "taken"],
      [200, { free: false, reason: "lfs" }, "lfs"],
      [200, { free: false, reason: "unavailable" }, "unavailable"],
      [200, { free: false }, "unavailable"],
      [200, { free: "yes" }, "unavailable"],
      [400, { code: "INVALID_PATH" }, "invalid"],
      [401, {}, "unavailable"],
      [500, {}, "unavailable"],
    ] as const
  ) {
    assertEquals(await new ApiClient("tok", respond(status, body)).checkNewFile("a.png"), check);
  }
  const failing: typeof fetch = () => Promise.reject(new TypeError("network"));
  assertEquals(await new ApiClient("tok", failing).checkNewFile("a.png"), "unavailable");
});
