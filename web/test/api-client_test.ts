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
  type Reason = Extract<SaveOutcome, { ok: false }>["reason"];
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
