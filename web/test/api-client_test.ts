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

Deno.test("SUC-13: a merged draft's save sends mergedWith; others send none", async () => {
  const bodies: unknown[] = [];
  const fetchFn: typeof fetch = (_input, init) => {
    bodies.push(JSON.parse(String(init?.body)));
    return Promise.resolve(
      new Response(JSON.stringify({ revision: "sha256:r", unchanged: false })),
    );
  };
  const client = new ApiClient("tok", fetchFn);
  await client.save("a.adoc", "sha256:b", "text", [], "c".repeat(40));
  await client.save("a.adoc", "sha256:b", "text");
  assertEquals(bodies, [
    { baseRevision: "sha256:b", content: "text", mergedWith: "c".repeat(40) },
    { baseRevision: "sha256:b", content: "text" },
  ]);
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

Deno.test("SUC-14: drafts maps the draft list; pictures and unused belong to their kind", async () => {
  let url = "";
  const fetchFn: typeof fetch = (input) => {
    url = String(input);
    return Promise.resolve(
      new Response(JSON.stringify({
        drafts: [
          {
            kind: "document",
            path: "guide.adoc",
            state: "saved",
            revision: REV,
            branch: "main",
            savedAt: "2026-12-19T10:00:00Z",
            pictures: ["images/a.png"],
          },
          {
            kind: "picture",
            path: "images/b.png",
            state: "missing",
            revision: REV,
            branch: null,
            unused: true,
          },
        ],
      })),
    );
  };
  assertEquals(await new ApiClient("tok", fetchFn).drafts(), {
    ok: true,
    drafts: [
      {
        kind: "document",
        path: "guide.adoc",
        state: "saved",
        revision: REV,
        branch: "main",
        pictures: ["images/a.png"],
        unused: false,
      },
      {
        kind: "picture",
        path: "images/b.png",
        state: "missing",
        revision: REV,
        branch: null,
        pictures: [],
        unused: true,
      },
    ],
  });
  assertEquals(url, "/api/v1/drafts");
});

Deno.test("SUC-14: drafts maps errors; an entry that is not well formed fails the whole list", async (t) => {
  const entry = { kind: "document", path: "a.adoc", state: "saved", revision: REV, branch: "main" };
  for (
    const [name, status, body, reason] of [
      ["401", 401, {}, "rejected"],
      ["404 in Wiki mode", 404, { code: "NOT_FOUND" }, "failed"],
      ["500", 500, {}, "failed"],
      ["no array", 200, { drafts: "x" }, "failed"],
      ["unknown kind", 200, { drafts: [{ ...entry, kind: "folder" }] }, "failed"],
      ["unknown state", 200, { drafts: [{ ...entry, state: "gone" }] }, "failed"],
      ["bad revision", 200, { drafts: [{ ...entry, revision: "abc" }] }, "failed"],
      ["path not a string", 200, { drafts: [{ ...entry, path: 7 }] }, "failed"],
      ["pictures not strings", 200, { drafts: [{ ...entry, pictures: [1] }] }, "failed"],
      ["unused not boolean", 200, { drafts: [{ ...entry, unused: "no" }] }, "failed"],
      ["too many", 200, { drafts: Array.from({ length: 1001 }, () => entry) }, "failed"],
    ] as const
  ) {
    await t.step(name, async () => {
      assertEquals(await new ApiClient("tok", respond(status, body)).drafts(), {
        ok: false,
        reason,
      });
    });
  }
  const failing: typeof fetch = () => Promise.reject(new TypeError("network"));
  assertEquals(await new ApiClient("tok", failing).drafts(), { ok: false, reason: "unreachable" });
});

Deno.test("SUC-15, BR-65: discard sends DELETE with the path and the listed revision", async () => {
  let url = "";
  let method = "";
  const fetchFn: typeof fetch = (input, init) => {
    url = String(input);
    method = init?.method ?? "";
    return Promise.resolve(new Response(JSON.stringify({ restored: true })));
  };
  assertEquals(await new ApiClient("tok", fetchFn).discard("a b/c.adoc", REV), {
    ok: true,
    restored: true,
  });
  assertEquals(method, "DELETE");
  assertEquals(url, `/api/v1/draft?path=a%20b%2Fc.adoc&revision=${encodeURIComponent(REV)}`);
});

Deno.test("SUC-15, BR-106: NO_DRAFT, DRAFT_CHANGED and PICTURE_IN_USE mean the list is stale", async (t) => {
  for (
    const [status, body, outcome] of [
      [200, { restored: false }, { ok: true, restored: false }],
      [200, { restored: "yes" }, { ok: false, reason: "failed" }],
      [404, { code: "NO_DRAFT" }, { ok: false, reason: "stale" }],
      [409, { code: "DRAFT_CHANGED" }, { ok: false, reason: "stale" }],
      [409, { code: "PICTURE_IN_USE" }, { ok: false, reason: "stale" }],
      [409, { code: "BUSY" }, { ok: false, reason: "busy" }],
      [404, { code: "NOT_FOUND" }, { ok: false, reason: "failed" }],
      [400, { code: "INVALID_PATH" }, { ok: false, reason: "failed" }],
      [403, {}, { ok: false, reason: "rejected" }],
      [500, { code: "INTERNAL" }, { ok: false, reason: "failed" }],
    ] as const
  ) {
    await t.step(`${status} ${JSON.stringify(body)}`, async () => {
      assertEquals(
        await new ApiClient("tok", respond(status, body)).discard("a.adoc", REV),
        outcome,
      );
    });
  }
  const failing: typeof fetch = () => Promise.reject(new TypeError("network"));
  assertEquals(await new ApiClient("tok", failing).discard("a.adoc", REV), {
    ok: false,
    reason: "unreachable",
  });
});

Deno.test("SUC-16: publish posts the message and the paths as JSON", async () => {
  let url = "";
  let init: RequestInit | undefined;
  const fetchFn: typeof fetch = (input, i) => {
    url = String(input);
    init = i;
    return Promise.resolve(
      new Response(JSON.stringify({ commit: "c1", branch: "main", adopted: true })),
    );
  };
  assertEquals(await new ApiClient("tok", fetchFn).publish(["a.adoc"], "Explain"), {
    kind: "published",
    commit: "c1",
    branch: "main",
    adopted: true,
  });
  assertEquals([url, init?.method], ["/api/v1/publish", "POST"]);
  assertEquals(JSON.parse(String(init?.body)), { message: "Explain", paths: ["a.adoc"] });
  // UC-14 extension 5a: the new branch goes in the body only when one was chosen.
  const branch = "asciidoc-editor/2026-12-19-a";
  await new ApiClient("tok", fetchFn).publish(["a.adoc"], "Explain", branch);
  assertEquals(JSON.parse(String(init?.body)), { message: "Explain", paths: ["a.adoc"], branch });
});

Deno.test("SUC-16, ADR-014: every publish answer maps to its outcome; one that is not ours fails", async (t) => {
  const latest = { content: "b", revision: REV, commit: "d1" };
  const changed = { path: "a.adoc", base: { content: "a", revision: REV }, latest };
  for (
    const [status, body, outcome] of [
      [200, { commit: "c", branch: "main", adopted: false, reason: "behind" }, {
        kind: "published",
        commit: "c",
        branch: "main",
        adopted: false,
        reason: "behind",
      }],
      [200, { commit: "c", branch: "main" }, { kind: "failed" }],
      [200, { commit: "c", branch: "asciidoc-editor/x", adopted: false, remote: "h/p" }, {
        kind: "published",
        commit: "c",
        branch: "asciidoc-editor/x",
        adopted: false,
        remote: "h/p",
      }],
      [409, { code: "BRANCH_TAKEN" }, { kind: "branch-taken" }],
      [409, { code: "TARGET_CHANGED", paths: ["a.adoc"], branch: "release" }, {
        kind: "target-changed",
        paths: ["a.adoc"],
        branch: "release",
      }],
      [409, { code: "TARGET_CHANGED", paths: ["a.adoc"] }, { kind: "failed" }],
      [409, { code: "DRAFT_CHANGED", paths: ["a.adoc"] }, {
        kind: "draft-changed",
        paths: ["a.adoc"],
      }],
      [409, { code: "LOCAL_COMMITS", paths: ["a.adoc"] }, {
        kind: "local-commits",
        paths: ["a.adoc"],
      }],
      [409, { code: "LOCAL_COMMITS" }, { kind: "failed" }],
      [409, { code: "CHANGED_BY_OTHERS", documents: [changed], more: true }, {
        kind: "changed-by-others",
        documents: [changed],
        more: true,
      }],
      [409, { code: "CHANGED_BY_OTHERS", documents: [{ path: "a.adoc" }], more: false }, {
        kind: "failed",
      }],
      [409, { code: "NAME_TAKEN", path: "images/a.png" }, {
        kind: "name-taken",
        path: "images/a.png",
      }],
      [422, { code: "NOT_A_DRAFT", path: "n.txt" }, { kind: "not-a-draft", path: "n.txt" }],
      [502, { code: "REMOTE_REJECTED", reason: "protected" }, {
        kind: "refused",
        reason: "protected",
      }],
      [409, { code: "NO_BRANCH" }, { kind: "no-branch" }],
      [413, { code: "TOO_LARGE" }, { kind: "too-large" }],
      [409, { code: "WORKING_COPY_NOT_READY" }, { kind: "not-ready" }],
      [503, { code: "REMOTE_UNREACHABLE" }, { kind: "unreachable" }],
      [503, { code: "BUSY" }, { kind: "busy" }],
      [400, { code: "INVALID_REQUEST" }, { kind: "invalid" }],
      [403, {}, { kind: "rejected" }],
      [500, { code: "INTERNAL" }, { kind: "failed" }],
      [502, "<html>proxy</html>", { kind: "failed" }],
    ] as [number, unknown, unknown][]
  ) {
    await t.step(`${status} ${JSON.stringify(body)}`, async () => {
      assertEquals<unknown>(
        await new ApiClient("tok", respond(status, body)).publish(["a.adoc"], "M"),
        outcome,
      );
    });
  }
  const failing: typeof fetch = () => Promise.reject(new TypeError("network"));
  assertEquals(await new ApiClient("tok", failing).publish(["a.adoc"], "M"), {
    kind: "unreachable",
  });
});

Deno.test("SUC-17: handover posts path, base revision, content and pictures as JSON", async () => {
  let url = "";
  let init: RequestInit | undefined;
  const fetchFn: typeof fetch = (input, i) => {
    url = String(input);
    init = i;
    return Promise.resolve(
      new Response(
        JSON.stringify({ branch: "b", commit: "c", parentFound: false, remote: "a local folder" }),
        { status: 200 },
      ),
    );
  };
  const files = [{ path: "images/a.png", bytes: new Uint8Array([1, 2, 3]) }];
  assertEquals(await new ApiClient("tok", fetchFn).handover("index.adoc", "r1", "Text", files), {
    kind: "handed-over",
    branch: "b",
    commit: "c",
    parentFound: false,
    remote: "a local folder",
  });
  assertEquals([url, init?.method], ["/api/v1/handover", "POST"]);
  assertEquals(JSON.parse(String(init?.body)), {
    path: "index.adoc",
    baseRevision: "r1",
    content: "Text",
    files: [{ path: "images/a.png", data: "AQID" }],
  });
});

Deno.test("SUC-17, BR-126: a failed hand-over is unreachable (M-08) or failed (M-09)", async () => {
  const handover = (fetchFn: typeof fetch) =>
    new ApiClient("tok", fetchFn).handover("index.adoc", "r1", "Text");
  assertEquals(await handover(() => Promise.reject(new TypeError("down"))), {
    kind: "unreachable",
  });
  assertEquals(await handover(respond(503, { code: "REMOTE_UNREACHABLE", message: "x" })), {
    kind: "unreachable",
  });
  for (
    const [status, body] of [
      [503, { code: "BUSY", message: "x" }],
      [502, { code: "REMOTE_REJECTED", message: "x", reason: "protected" }],
      [409, { code: "NO_BRANCH", message: "x" }],
      [500, { code: "INTERNAL", message: "x" }],
      [401, { code: "UNAUTHORIZED", message: "x" }],
      // An answer that is not ours.
      [200, { branch: "b" }],
    ] as const
  ) {
    assertEquals(await handover(respond(status, body)), { kind: "failed" }, JSON.stringify(body));
  }
});
