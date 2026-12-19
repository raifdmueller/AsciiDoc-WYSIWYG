// #50: the shared DTOs and the backend's answers against the OpenAPI contract of R2.
import { assertEquals } from "@std/assert";
import type { Mode } from "../../shared/mode.ts";
import {
  type ChangedDocumentDto,
  type ConflictDto,
  type DiscardResultDto,
  type DocumentDto,
  type DocumentListDto,
  type DraftDto,
  type DraftListDto,
  ERROR_CODES,
  type ErrorDto,
  type GitStatusDto,
  type HandoverErrorDto,
  type HandoverRequestDto,
  type HandoverResultDto,
  type ImageListDto,
  type NewFileCheckDto,
  type NewFileDto,
  type PublishErrorDto,
  type PublishRequestDto,
  type PublishResultDto,
  type SaveRequestDto,
  type SaveResultDto,
  type StatusDto,
  type VersionDto,
} from "../../shared/api.ts";
import { createHandler } from "../src/http/handler.ts";
import type { PublishResult } from "../src/domain/publish.ts";
import type { HandoverResult } from "../src/domain/handover.ts";
import { DocumentService, revisionOf } from "../src/domain/document-service.ts";
import { ImageService, RequestQueue } from "../src/domain/image-service.ts";
import { FakeWorkingCopy } from "./fake-working-copy.ts";
import { loadSpec, propertiesOf, resolve, responseSchema, validate } from "./openapi.ts";

const spec = await loadSpec();

/** SUC-16: one answer of each shape, with its status. */
const PUBLISH_CASES: [number, PublishResult][] = [
  [200, { ok: true, commit: "c".repeat(40), branch: "main", adopted: false, reason: "behind" }],
  [409, { ok: false, error: "TARGET_CHANGED", paths: ["guide.adoc"], branch: "release" }],
  [409, {
    ok: false,
    error: "CHANGED_BY_OTHERS",
    documents: [{
      path: "guide.adoc",
      base: { content: "a", revision: "sha256:" + "a".repeat(64) },
      latest: { content: "b", revision: "sha256:" + "b".repeat(64), commit: "d".repeat(40) },
    }],
    more: true,
  }],
  [422, { ok: false, error: "NOT_A_DRAFT", path: "notes.txt" }],
  [502, { ok: false, error: "REMOTE_REJECTED", reason: "protected branch" }],
];
const publishAnswers = PUBLISH_CASES.map(([, answer]) => answer);

/** SUC-17: one answer of each shape, with its status. */
const HANDOVER_CASES: [number, HandoverResult][] = [
  [200, {
    ok: true,
    branch: "asciidoc-editor/handover/2026-12-19-guide",
    commit: "c".repeat(40),
    parentFound: false,
    remote: "a local folder",
  }],
  [404, { ok: false, error: "NOT_FOUND" }],
  [409, { ok: false, error: "NAME_TAKEN", path: "images/a.png" }],
  [411, { ok: false, error: "LENGTH_REQUIRED" }],
  [422, { ok: false, error: "INVALID_FILE", path: "images/a.png", reason: "ignored" }],
  [502, { ok: false, error: "REMOTE_REJECTED", remoteReason: "protected" }],
  [503, { ok: false, error: "BUSY" }],
];

/** The keys a DTO may carry and those it must carry; the compiler holds both lists to the type. */
type RequiredKeys<T> = { [K in keyof T]-?: object extends Pick<T, K> ? never : K }[keyof T];
function dto<T>(all: Record<keyof T, true>, required: Record<RequiredKeys<T>, true>) {
  return { all: Object.keys(all).sort(), required: Object.keys(required).sort() };
}

const DTOS: Record<string, { all: string[]; required: string[] }> = {
  PublishRequest: dto<PublishRequestDto>({ message: true, paths: true, branch: true }, {
    message: true,
    paths: true,
  }),
  PublishResult: dto<PublishResultDto>(
    { commit: true, branch: true, adopted: true, reason: true, remote: true },
    { commit: true, branch: true, adopted: true },
  ),
  HandoverRequest: dto<HandoverRequestDto>(
    { path: true, baseRevision: true, content: true, files: true },
    { path: true, baseRevision: true, content: true },
  ),
  HandoverResult: dto<HandoverResultDto>(
    { branch: true, commit: true, parentFound: true, remote: true },
    { branch: true, commit: true, parentFound: true, remote: true },
  ),
  HandoverError: dto<HandoverErrorDto>(
    { code: true, message: true, path: true, reason: true },
    { code: true, message: true },
  ),
  ChangedDocument: dto<ChangedDocumentDto>({ path: true, base: true, latest: true }, {
    path: true,
    base: true,
  }),
  PublishError: dto<PublishErrorDto>(
    {
      code: true,
      message: true,
      path: true,
      paths: true,
      branch: true,
      documents: true,
      more: true,
      reason: true,
    },
    { code: true, message: true },
  ),
  Status: dto<StatusDto>({ version: true, mode: true, project: true, git: true }, {
    version: true,
    mode: true,
    project: true,
  }),
  GitStatus: dto<GitStatusDto>(
    { branch: true, upstream: true, publish: true, workingCopy: true },
    { branch: true, upstream: true, publish: true, workingCopy: true },
  ),
  Document: dto<DocumentDto>({ path: true, content: true, revision: true, draft: true }, {
    path: true,
    content: true,
    revision: true,
  }),
  SaveRequest: dto<SaveRequestDto>({
    baseRevision: true,
    content: true,
    files: true,
    mergedWith: true,
  }, {
    baseRevision: true,
    content: true,
  }),
  NewFile: dto<NewFileDto>({ path: true, data: true }, { path: true, data: true }),
  SaveResult: dto<SaveResultDto>({ revision: true, unchanged: true, adopted: true, draft: true }, {
    revision: true,
    unchanged: true,
  }),
  DocumentList: dto<DocumentListDto>({ documents: true, truncated: true }, {
    documents: true,
    truncated: true,
  }),
  ImageList: dto<ImageListDto>({ images: true, truncated: true }, {
    images: true,
    truncated: true,
  }),
  NewFileCheck: dto<NewFileCheckDto>({ free: true, reason: true }, { free: true }),
  DraftList: dto<DraftListDto>({ drafts: true }, { drafts: true }),
  Draft: dto<DraftDto>(
    {
      kind: true,
      path: true,
      state: true,
      revision: true,
      branch: true,
      savedAt: true,
      pictures: true,
      unused: true,
    },
    { kind: true, path: true, state: true, revision: true, branch: true, savedAt: true },
  ),
  DiscardResult: dto<DiscardResultDto>({ restored: true }, { restored: true }),
  Version: dto<VersionDto>({ content: true, revision: true }, { content: true, revision: true }),
  Error: dto<ErrorDto>({ code: true, message: true, path: true, reason: true }, {
    code: true,
    message: true,
  }),
  Conflict: dto<ConflictDto>(
    { code: true, message: true, path: true, reason: true, latest: true },
    { code: true, message: true },
  ),
};

Deno.test("SUC-02 to SUC-12: every DTO has the properties of its schema, no more and no fewer", () => {
  const schemas = Object.keys(spec.components.schemas).filter((name) =>
    propertiesOf(spec, { $ref: `#/components/schemas/${name}` }).all.length > 0
  );
  assertEquals(Object.keys(DTOS).sort(), schemas.sort(), "a schema without DTO, or the reverse");
  for (const [name, keys] of Object.entries(DTOS)) {
    assertEquals(propertiesOf(spec, { $ref: `#/components/schemas/${name}` }), keys, name);
  }
});

Deno.test("SUC-02 to SUC-12: the error codes of the DTOs are those of the contract", () => {
  const codes = resolve(spec, { $ref: "#/components/schemas/Error" }).properties.code.enum;
  assertEquals([...ERROR_CODES].sort(), [...codes].sort());
});

Deno.test("SUC-02 to SUC-12: the validator finds a wrong answer", () => {
  const error = { $ref: "#/components/schemas/Error" };
  assertEquals(validate(spec, error, { code: "INTERNAL", message: "x" }), []);
  assertEquals(validate(spec, error, { code: "OOPS", message: "x" }).length, 1);
  assertEquals(validate(spec, error, { code: "INTERNAL" }).length, 1);
  assertEquals(validate(spec, error, { code: "INTERNAL", message: "x", extra: 1 }).length, 1);
  const conflict = { $ref: "#/components/schemas/Conflict" };
  const latest = { content: "x", revision: "sha256:" + "a".repeat(64) };
  assertEquals(validate(spec, conflict, { code: "CHANGED_ON_DISK", message: "x", latest }), []);
  assertEquals(
    validate(spec, conflict, { code: "CHANGED_ON_DISK", message: "x", latest: { content: 1 } })
      .length,
    2,
  );
});

const PORT = 50124;
const TOKEN = "t".repeat(43);

function backend(mode: Mode = "wiki") {
  const working = new FakeWorkingCopy(
    new Map([
      ["index.adoc", new TextEncoder().encode("= Title\n")],
      ["latin1.adoc", new Uint8Array([0xf6])],
      ["logo.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
      ["trick.png", new TextEncoder().encode("<html>")],
    ]),
  );
  return createHandler({
    port: PORT,
    token: TOKEN,
    status: { version: "0.1.0", mode, projectName: "my-docs" },
    gitState: () => working.gitState(),
    assets: { get: () => Promise.resolve(null) },
    documents: new DocumentService(working),
    images: new ImageService(working, new RequestQueue()),
    log: () => {},
  });
}

function call(
  path: string,
  init: { method?: string; body?: string; auth?: boolean; length?: boolean } = {},
): Request {
  const headers = new Headers({ host: `127.0.0.1:${PORT}` });
  if (init.auth !== false) headers.set("authorization", `Bearer ${TOKEN}`);
  if (init.body !== undefined) {
    headers.set("content-type", "application/json");
    if (init.length !== false) {
      headers.set("content-length", String(new TextEncoder().encode(init.body).length));
    }
  }
  return new Request(`http://127.0.0.1:${PORT}/api/v1${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body,
  });
}

Deno.test("SUC-02 to SUC-06, SUC-10 to SUC-12: every JSON answer of the backend fits its schema", async (t) => {
  const handler = backend();
  const base = await revisionOf(new TextEncoder().encode("= Title\n"));
  const save = (body: unknown, length = true) =>
    call("/document?path=index.adoc", { method: "PUT", body: JSON.stringify(body), length });
  const PNG = btoa(
    String.fromCharCode(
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
      1,
    ),
  );
  const withFile = (path: string, data: string) =>
    save({ baseRevision: base, content: "= Title\n", files: [{ path, data }] });
  const cases: [string, string, string, Request, number][] = [
    ["status", "/status", "get", call("/status"), 200],
    ["no token", "/status", "get", call("/status", { auth: false }), 401],
    ["documents", "/documents", "get", call("/documents"), 200],
    ["document", "/document", "get", call("/document?path=index.adoc"), 200],
    ["invalid path", "/document", "get", call("/document?path=../x.adoc"), 400],
    ["missing document", "/document", "get", call("/document?path=none.adoc"), 404],
    ["not UTF-8", "/document", "get", call("/document?path=latin1.adoc"), 422],
    ["images", "/images", "get", call("/images"), 200],
    ["invalid image path", "/image", "get", call("/image?path=../x.png"), 400],
    ["missing image", "/image", "get", call("/image?path=none.png"), 404],
    ["mismatched image", "/image", "get", call("/image?path=trick.png"), 415],
    ["new-file free", "/new-file", "get", call("/new-file?path=images%2Fneu.png"), 200],
    ["new-file taken", "/new-file", "get", call("/new-file?path=logo.png"), 200],
    ["new-file invalid", "/new-file", "get", call("/new-file?path=CON.png"), 400],
    ["name taken", "/document", "put", withFile("logo.png", PNG), 409],
    ["no image", "/document", "put", withFile("a.png", "AA=="), 422],
    ["new file", "/document", "put", withFile("images/new.png", PNG), 200],
    ["unchanged save", "/document", "put", save({ baseRevision: base, content: "= Title\n" }), 200],
    ["save", "/document", "put", save({ baseRevision: base, content: "= Title\n\nText.\n" }), 200],
    ["stale save", "/document", "put", save({ baseRevision: base, content: "= Other\n" }), 409],
    ["bad body", "/document", "put", save({ content: 1 }), 400],
    ["no length", "/document", "put", save({ baseRevision: base, content: "x" }, false), 411],
    [
      "too large",
      "/document",
      "put",
      save({ baseRevision: base, content: "x".repeat(11 * 1024 * 1024) }),
      413,
    ],
  ];
  for (const [name, path, method, request, status] of cases) {
    await t.step(name, async () => {
      const res = await handler(request);
      assertEquals(res.status, status);
      const schema = responseSchema(spec, path, method, status);
      if (schema === null) throw new Error(`the contract has no ${status} for ${method} ${path}`);
      const body = await res.json();
      assertEquals(validate(spec, schema, body), [], JSON.stringify(body).slice(0, 200));
      if (name === "stale save") assertEquals(typeof body.latest?.content, "string");
    });
  }
});

Deno.test("SUC-02-R3: the Git-mode status fits its schema", async () => {
  const res = await backend("git")(call("/status"));
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.git.publish, "possible");
  assertEquals(validate(spec, responseSchema(spec, "/status", "get", 200)!, body), []);
});

const REVISION = `sha256:${"0".repeat(64)}`;

Deno.test("SUC-13, SUC-03-R3: Git-mode save and load answers with a draft mark fit their schemas", async () => {
  const working = new FakeWorkingCopy(new Map([["index.adoc", new TextEncoder().encode("= T\n")]]));
  const handler = createHandler({
    port: PORT,
    token: TOKEN,
    status: { version: "0.1.0", mode: "git", projectName: "my-docs" },
    gitState: () => working.gitState(),
    assets: { get: () => Promise.resolve(null) },
    documents: {
      load: (path) =>
        Promise.resolve({ ok: true, path, content: "= T\n", revision: REVISION, draft: "saved" }),
      save: () =>
        Promise.resolve({ ok: true, revision: REVISION, unchanged: false, draft: "saved" }),
      list: () => Promise.resolve({ ok: true, paths: [], truncated: false }),
      isBusy: false,
    },
    images: new ImageService(working, new RequestQueue()),
    log: () => {},
  });
  const loaded = await handler(call("/document?path=index.adoc"));
  assertEquals(
    validate(spec, responseSchema(spec, "/document", "get", 200)!, await loaded.json()),
    [],
  );
  const body = JSON.stringify({ baseRevision: REVISION, content: "= T\n" });
  const saved = await handler(call("/document?path=index.adoc", { method: "PUT", body }));
  assertEquals(
    validate(spec, responseSchema(spec, "/document", "put", 200)!, await saved.json()),
    [],
  );
});

Deno.test("SUC-14, SUC-15: the draft list and the discard answer fit their schemas", async () => {
  const working = new FakeWorkingCopy(new Map());
  const handler = createHandler({
    port: PORT,
    token: TOKEN,
    status: { version: "0.1.0", mode: "git", projectName: "my-docs" },
    assets: { get: () => Promise.resolve(null) },
    documents: {
      load: () => Promise.resolve({ ok: false, error: "NOT_FOUND" }),
      save: () => Promise.resolve({ ok: false, error: "INTERNAL" }),
      list: () => Promise.resolve({ ok: true, paths: [], truncated: false }),
      isBusy: false,
    },
    images: new ImageService(working, new RequestQueue()),
    drafts: {
      list: () =>
        Promise.resolve({
          ok: true,
          drafts: [
            {
              kind: "document",
              path: "guide.adoc",
              state: "changed-outside",
              revision: REVISION,
              branch: "main",
              savedAt: "2026-12-19T10:00:00.000Z",
              pictures: ["images/new.png"],
            },
            {
              kind: "picture",
              path: "images/new.png",
              state: "missing",
              revision: REVISION,
              branch: null,
              savedAt: "2026-12-19T10:00:00.000Z",
              unused: false,
            },
          ],
        }),
      discard: () => Promise.resolve({ ok: true, restored: false }),
      publish: () => Promise.resolve(publishAnswers.shift()!),
    },
    log: () => {},
  });
  const listed = await handler(call("/drafts"));
  assertEquals(
    validate(spec, responseSchema(spec, "/drafts", "get", 200)!, await listed.json()),
    [],
  );
  const discarded = await handler(
    call(`/draft?path=guide.adoc&revision=${REVISION}`, { method: "DELETE" }),
  );
  assertEquals(
    validate(spec, responseSchema(spec, "/draft", "delete", 200)!, await discarded.json()),
    [],
  );
  for (const [status] of PUBLISH_CASES) {
    const body = JSON.stringify({ message: "M", paths: ["guide.adoc"] });
    const res = await handler(call("/publish", { method: "POST", body }));
    assertEquals(res.status, status);
    assertEquals(
      validate(spec, responseSchema(spec, "/publish", "post", status)!, await res.json()),
      [],
      String(status),
    );
  }
});

Deno.test("SUC-17: every hand-over answer fits its schema", async () => {
  const answers = HANDOVER_CASES.map(([, answer]) => answer);
  const handler = createHandler({
    port: PORT,
    token: TOKEN,
    status: { version: "0.1.0", mode: "wiki", projectName: "my-docs" },
    assets: { get: () => Promise.resolve(null) },
    documents: new DocumentService(new FakeWorkingCopy(new Map())),
    images: new ImageService(new FakeWorkingCopy(new Map()), new RequestQueue()),
    handovers: { isBusy: false, handover: () => Promise.resolve(answers.shift()!) },
    log: () => {},
  });
  const body: HandoverRequestDto = {
    path: "guide.adoc",
    baseRevision: "sha256:" + "a".repeat(64),
    content: "x",
  };
  for (const [status] of HANDOVER_CASES) {
    const res = await handler(call("/handover", { method: "POST", body: JSON.stringify(body) }));
    assertEquals(res.status, status);
    assertEquals(
      validate(spec, responseSchema(spec, "/handover", "post", status)!, await res.json()),
      [],
      String(status),
    );
  }
});
