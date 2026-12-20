/**
 * HTTP API (arc42 chapter 5): serves the editor page and /api/v1.
 * Access checks run before routing (REQ-032); every response carries the security headers (REQ-040);
 * the editor page carries the stricter page policy of REQ-127.
 * DTOs are created here and never leave this module.
 */
import type {
  ConflictDto,
  DiscardResultDto,
  DocumentDto,
  DocumentListDto,
  DraftDto,
  DraftListDto,
  ErrorCode,
  ErrorDto,
  GitStatusDto,
  HandoverErrorDto,
  HandoverRequestDto,
  HandoverResultDto,
  ImageListDto,
  NewFileCheckDto,
  NewFileDto,
  PublishErrorDto,
  PublishRequestDto,
  PublishResultDto,
  SaveRequestDto,
  SaveResultDto,
  StatusDto,
} from "../../../shared/api.ts";
import {
  type ListResult,
  type LoadError,
  type LoadResult,
  MAX_DOCUMENT_BYTES,
  type SaveError,
  type SaveResult,
} from "../domain/document-service.ts";
import type { ImageListResult, ImageResult, NewFileResult } from "../domain/image-service.ts";
import type { DiscardError, DiscardResult, DraftListResult } from "../domain/draft-service.ts";
import type { PublishRequest, PublishResult } from "../domain/publish.ts";
import type { HandoverError, HandoverRequest, HandoverResult } from "../domain/handover.ts";
import type { GitState, NewFile } from "../domain/working-copy.ts";
import type { Mode } from "../../../shared/mode.ts";
import { checkAccess } from "./access.ts";

export interface Asset {
  body: Uint8Array<ArrayBuffer>;
  contentType: string;
}

/** The files of the editor page; only names in STATIC_ROUTES are ever requested. */
export interface AssetSource {
  get(name: string): Promise<Asset | null>;
}

export interface BackendStatus {
  version: string;
  mode: Mode;
  projectName: string;
}

/** The part of the Document Service the HTTP API uses. */
export interface Documents {
  load(path: string): Promise<LoadResult>;
  save(
    path: string,
    baseRevision: string,
    content: string,
    files?: readonly NewFile[],
    mergedWith?: string,
  ): Promise<SaveResult>;
  list(): Promise<ListResult>;
  /** No further save fits into the queue (ARCH-12). */
  readonly isBusy: boolean;
}

/** The part of the Draft Service the HTTP API uses; only in Git mode (SUC-14, SUC-15). */
export interface Drafts {
  list(): Promise<DraftListResult>;
  discard(path: string, revision: string): Promise<DiscardResult>;
  /** SUC-16: validates the body itself (VR-25). */
  publish(request: PublishRequest): Promise<PublishResult>;
}

/** The part of the Hand-over Service the HTTP API uses (SUC-17), in both modes. */
export interface Handovers {
  handover(request: HandoverRequest): Promise<HandoverResult>;
  /** No further request fits into the save queue the hand-over shares (ARCH-12). */
  readonly isBusy: boolean;
}

/** The part of the Image Service the HTTP API uses (SUC-10). */
export interface Images {
  list(): Promise<ImageListResult>;
  read(path: string): Promise<ImageResult>;
  checkNewFile(path: string): Promise<NewFileResult>;
}

/** SEC-11: JSON escaping can make the body up to six times the content (`\u0000`). */
export const MAX_BODY_BYTES = 6 * MAX_DOCUMENT_BYTES + 64 * 1024;
/** SUC-11: with new files, their 20 MiB in base64 (under 27 MiB) fit into 28 MiB more. */
export const MAX_BODY_WITH_FILES_BYTES = MAX_BODY_BYTES + 28 * 1024 * 1024;

/** REQ-128: the declared lengths of all saves being read or waiting together. */
export const BODY_BUDGET_BYTES = 64 * 1024 * 1024;
/** REQ-128: a body that sends no byte for this long, or takes longer in total, is aborted. */
export const BODY_IDLE_MS = 30_000;
export const BODY_TOTAL_MS = 120_000;

/** REQ-128: reserves declared body lengths against one budget, atomically (one event loop). */
export class BodyBudget {
  private used = 0;
  constructor(private readonly limit = BODY_BUDGET_BYTES) {}
  /** True and reserved if `bytes` fit; false and nothing reserved otherwise. */
  reserve(bytes: number): boolean {
    if (this.used + bytes > this.limit) return false;
    this.used += bytes;
    return true;
  }
  release(bytes: number): void {
    this.used -= bytes;
  }
}

export interface HandlerConfig {
  port: number;
  token: string;
  status: BackendStatus;
  /** SUC-02-R3: read at every status request in Git mode; never fetches. */
  gitState?: () => Promise<GitState>;
  assets: AssetSource;
  documents: Documents;
  images: Images;
  /** SUC-14, SUC-15: Git mode only; without it the draft routes answer 404 NOT_FOUND. */
  drafts?: Drafts;
  /** SUC-17; without it the hand-over answers 404 NOT_FOUND. */
  handovers?: Handovers;
  log: (line: string) => void;
  /** REQ-128; defaults to a budget of BODY_BUDGET_BYTES and the timeouts above. */
  body?: { budget?: BodyBudget; idleMs?: number; totalMs?: number };
}

const SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy": "default-src 'self'; base-uri 'none'; frame-ancestors 'none'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

/**
 * REQ-127, T-020: the editor page shows pictures only from `blob:` addresses it made itself, and
 * runs no script but its own; COOP keeps other windows away from it.
 */
const PAGE_HEADERS: Record<string, string> = {
  "content-security-policy": "default-src 'self'; script-src 'self'; img-src 'self' blob:; " +
    "object-src 'none'; form-action 'none'; worker-src 'none'; base-uri 'none'; " +
    "frame-ancestors 'none'",
  "cross-origin-opener-policy": "same-origin",
};

/** SUC-10: headers of an image answer; an SVG also gets a policy of its own (T-020). */
const IMAGE_HEADERS: Record<string, string> = {
  "cross-origin-resource-policy": "same-origin",
  "cache-control": "no-store",
};
const SVG_POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";

const IMAGE_STATUS: Record<Exclude<ImageResult, { ok: true }>["error"], number> = {
  INVALID_PATH: 400,
  NOT_FOUND: 404,
  TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  BUSY: 503,
};

const STATIC_ROUTES: Record<string, string> = {
  "/": "index.html",
  "/app.js": "app.js",
  "/app.css": "app.css",
  "/favicon.svg": "favicon.svg",
};

export function createHandler(cfg: HandlerConfig): (req: Request) => Promise<Response> {
  return async (req) => {
    let url: URL;
    try {
      url = new URL(req.url);
    } catch {
      // OWASP review F-4: a Host header that is no valid authority cannot be ours (REQ-032).
      cfg.log(`rejected ${req.method} (invalid host) 403 FORBIDDEN_HOST`);
      return error(403, "FORBIDDEN_HOST", "access denied");
    }
    const isApi = url.pathname.startsWith("/api/");
    const access = checkAccess(
      {
        host: req.headers.get("host"),
        origin: req.headers.get("origin"),
        authorization: req.headers.get("authorization"),
      },
      cfg,
      isApi,
    );
    if (!access.ok) {
      cfg.log(`rejected ${req.method} ${url.pathname} ${access.status} ${access.code}`);
      return error(access.status, access.code, "access denied");
    }
    if (url.pathname === "/api/v1/document" && req.method === "PUT") {
      return await save(req, url, cfg);
    }
    if (url.pathname === "/api/v1/draft") return await discard(req, url, cfg);
    if (url.pathname === "/api/v1/publish") return await publish(req, cfg);
    if (url.pathname === "/api/v1/handover") return await handover(req, cfg);
    if (req.method !== "GET" && req.method !== "HEAD") {
      const allow = url.pathname === "/api/v1/document" ? "GET, PUT" : "GET";
      return error(405, "INVALID_REQUEST", "method not allowed", { allow });
    }
    if (isApi) return await api(url, cfg);
    return await staticFile(url, cfg.assets);
  };
}

const LOAD_STATUS: Record<LoadError, number> = {
  INVALID_PATH: 400,
  NOT_FOUND: 404,
  TOO_LARGE: 413,
  UNSUPPORTED_ENCODING: 422,
};

const SAVE_STATUS: Record<SaveError, number> = {
  INVALID_PATH: 400,
  INVALID_REQUEST: 400,
  LENGTH_REQUIRED: 411,
  NOT_FOUND: 404,
  TOO_LARGE: 413,
  CHANGED_ON_DISK: 409,
  CHANGED_BY_OTHERS: 409,
  WORKING_COPY_NOT_READY: 409,
  NAME_TAKEN: 409,
  LFS: 409,
  INVALID_FILE: 422,
  DOCUMENT_NOT_CLEAN: 409,
  INTERNAL: 500,
  REMOTE_REJECTED: 502,
  REMOTE_UNREACHABLE: 503,
  BUSY: 503,
};

/** SUC-04; logs one line per attempt with path, status, code and duration (REQ-036, never content, REQ-037). */
async function save(req: Request, url: URL, cfg: HandlerConfig): Promise<Response> {
  const started = performance.now();
  const path = url.searchParams.get("path") ?? "";
  const result = await saveRequest(req, path, cfg);
  const status = result.ok ? 200 : SAVE_STATUS[result.error];
  const code = result.ok ? (result.unchanged ? "UNCHANGED" : "SAVED") : result.error;
  const ms = Math.round(performance.now() - started);
  cfg.log(`save ${JSON.stringify(path)} ${status} ${code} ${ms}ms`);
  if (result.detail) cfg.log(`save ${JSON.stringify(path)} detail: ${result.detail}`);
  if (!result.ok && result.error === "BUSY") {
    return error(status, result.error, "document not saved", { "retry-after": "5" });
  }
  if (!result.ok && result.latest) {
    const dto: ConflictDto = {
      code: result.error,
      message: "document not saved",
      latest: result.latest,
    };
    return json(status, dto);
  }
  if (!result.ok && result.path !== undefined) {
    // SUC-11: the new file the answer is about, and for INVALID_FILE why.
    const dto: ErrorDto = { code: result.error, message: "document not saved", path: result.path };
    if (result.reason !== undefined) dto.reason = result.reason;
    return json(status, dto);
  }
  if (!result.ok) return error(status, result.error, "document not saved");
  const dto: SaveResultDto = { revision: result.revision, unchanged: result.unchanged };
  if (result.adopted === false) dto.adopted = false;
  if (result.draft !== undefined) dto.draft = result.draft;
  return json(200, dto);
}

/** A body the budget or the reading refused, before any service saw it. */
type BodyRefusal = {
  ok: false;
  error: "LENGTH_REQUIRED" | "INVALID_REQUEST" | "TOO_LARGE" | "BUSY";
  detail?: string;
};

/**
 * REQ-128, SUC-11 step "Reserve": the declared length decides before a byte is read; the
 * reservation holds until `handle` ends. `busy`: the queue the request would join is full.
 */
async function budgeted<T>(
  req: Request,
  cfg: HandlerConfig,
  busy: boolean,
  handle: (text: string, declared: number) => Promise<T | BodyRefusal>,
): Promise<T | BodyRefusal> {
  const header = req.headers.get("content-length");
  if (header === null) return { ok: false, error: "LENGTH_REQUIRED" };
  if (!/^\d{1,15}$/.test(header)) return { ok: false, error: "INVALID_REQUEST" };
  const declared = Number(header);
  if (declared > MAX_BODY_WITH_FILES_BYTES) return { ok: false, error: "TOO_LARGE" };
  // OWASP review F-5: a full queue refuses before the body is read.
  if (busy) return { ok: false, error: "BUSY" };
  const budget = cfg.body?.budget ?? defaultBudget;
  if (!budget.reserve(declared)) return { ok: false, error: "BUSY" };
  try {
    const read = await readDeclared(
      req,
      declared,
      cfg.body?.idleMs ?? BODY_IDLE_MS,
      cfg.body?.totalMs ?? BODY_TOTAL_MS,
    );
    if (read.kind === "too-large") return { ok: false, error: "TOO_LARGE" };
    if (read.kind === "timed-out") {
      return { ok: false, error: "INVALID_REQUEST", detail: `body ${read.reason}` };
    }
    return await handle(read.text, declared);
  } finally {
    budget.release(declared);
  }
}

/** JSON, or undefined if the text is none. */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** SUC-04, SUC-11, SUC-13: a save body within the budget, handed to the Document Service. */
function saveRequest(req: Request, path: string, cfg: HandlerConfig): Promise<SaveResult> {
  return budgeted(req, cfg, cfg.documents.isBusy, async (text, declared): Promise<SaveResult> => {
    const body = parsed(text);
    if (!isSaveRequest(body)) return { ok: false, error: "INVALID_REQUEST" };
    // SUC-13: only a draft save in Git mode knows `mergedWith`.
    if (body.mergedWith !== undefined && cfg.status.mode !== "git") {
      return { ok: false, error: "INVALID_REQUEST" };
    }
    // SUC-11: only a body with new files may use the larger limit.
    if ((body.files?.length ?? 0) === 0 && declared > MAX_BODY_BYTES) {
      return { ok: false, error: "TOO_LARGE" };
    }
    const files = newFiles(body.files ?? []);
    if (files === null) return { ok: false, error: "INVALID_REQUEST" };
    return await cfg.documents.save(path, body.baseRevision, body.content, files, body.mergedWith);
  });
}

const defaultBudget = new BodyBudget();

/** The contract is closed (`additionalProperties: false`). */
function isSaveRequest(body: unknown): body is SaveRequestDto {
  if (!isObject(body)) return false;
  const keys = ["baseRevision", "content", "files", "mergedWith"];
  if (!Object.keys(body).every((k) => keys.includes(k))) return false;
  if (typeof body.baseRevision !== "string" || typeof body.content !== "string") return false;
  if (body.mergedWith !== undefined && typeof body.mergedWith !== "string") return false;
  return isNewFileList(body.files);
}

/** SUC-17: the contract is closed, as the save's. */
function isHandoverRequest(body: unknown): body is HandoverRequestDto {
  if (!isObject(body)) return false;
  const keys = ["path", "baseRevision", "content", "files"];
  if (!Object.keys(body).every((k) => keys.includes(k))) return false;
  if (typeof body.path !== "string" || typeof body.baseRevision !== "string") return false;
  return typeof body.content === "string" && isNewFileList(body.files);
}

/** SUC-11: absent, or a list of `{ path, data }` with strings only. */
function isNewFileList(files: unknown): files is NewFileDto[] | undefined {
  if (files === undefined) return true;
  return Array.isArray(files) &&
    files.every((f) =>
      isObject(f) && Object.keys(f).every((k) => k === "path" || k === "data") &&
      typeof f.path === "string" && typeof f.data === "string"
    );
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** SUC-11: the files with their bytes; null if a `data` is no canonical base64. */
function newFiles(dtos: readonly NewFileDto[]): NewFile[] | null {
  const files: NewFile[] = [];
  for (const dto of dtos) {
    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(dto.data)) {
      return null;
    }
    files.push({ path: dto.path, bytes: Uint8Array.from(atob(dto.data), (c) => c.charCodeAt(0)) });
  }
  return files;
}

type BodyRead =
  | { kind: "read"; text: string }
  | { kind: "too-large" }
  | { kind: "timed-out"; reason: "stalled" | "too slow" };

/**
 * REQ-128: reads the body as UTF-8 text, never more than `declared` bytes; gives up when no byte
 * arrives for `idleMs` or the whole body takes longer than `totalMs`.
 */
async function readDeclared(
  req: Request,
  declared: number,
  idleMs: number,
  totalMs: number,
): Promise<BodyRead> {
  if (req.body === null) return { kind: "read", text: "" };
  const reader = req.body.getReader();
  const deadline = Date.now() + totalMs;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const wait = Math.min(idleMs, deadline - Date.now());
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<"late">((
        resolve,
      ) => (timer = setTimeout(() => resolve("late"), wait)));
      const next = await Promise.race([reader.read(), late]).finally(() => clearTimeout(timer));
      if (next === "late") {
        return { kind: "timed-out", reason: Date.now() >= deadline ? "too slow" : "stalled" };
      }
      if (next.done) break;
      size += next.value.length;
      if (size > declared) return { kind: "too-large" };
      chunks.push(next.value);
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    all.set(c, offset);
    offset += c.length;
  }
  return { kind: "read", text: new TextDecoder().decode(all) };
}

async function api(url: URL, cfg: HandlerConfig): Promise<Response> {
  if (url.pathname === "/api/v1/document") {
    const result = await cfg.documents.load(url.searchParams.get("path") ?? "");
    if (!result.ok) return error(LOAD_STATUS[result.error], result.error, "document not loaded");
    const dto: DocumentDto = {
      path: result.path,
      content: result.content,
      revision: result.revision,
    };
    if (result.draft !== undefined) dto.draft = result.draft;
    return json(200, dto);
  }
  if (url.pathname === "/api/v1/documents") return await list(cfg);
  if (url.pathname === "/api/v1/drafts") return await listDrafts(cfg);
  if (url.pathname === "/api/v1/images") return await listImages(cfg);
  if (url.pathname === "/api/v1/image") return await image(url, cfg);
  if (url.pathname === "/api/v1/new-file") return await newFile(url, cfg);
  if (url.pathname === "/api/v1/status") {
    const dto: StatusDto = {
      version: cfg.status.version,
      mode: cfg.status.mode,
      project: { name: cfg.status.projectName },
    };
    if (cfg.status.mode === "git" && cfg.gitState !== undefined) {
      dto.git = gitStatusDto(await cfg.gitState());
    }
    return json(200, dto);
  }
  return error(404, "NOT_FOUND", "no such route");
}

const DISCARD_STATUS: Record<DiscardError, number> = {
  INVALID_PATH: 400,
  INVALID_REQUEST: 400,
  NO_DRAFT: 404,
  DRAFT_CHANGED: 409,
  PICTURE_IN_USE: 409,
  WORKING_COPY_NOT_READY: 409,
  INTERNAL: 500,
  BUSY: 503,
};

const LIST_DRAFTS_STATUS: Record<
  Extract<DraftListResult, { ok: false }>["error"],
  number
> = { WORKING_COPY_NOT_READY: 409, INTERNAL: 500, BUSY: 503 };

/** SUC-14; Git mode only. Logs the number of entries, never their paths. */
async function listDrafts(cfg: HandlerConfig): Promise<Response> {
  if (cfg.drafts === undefined) return error(404, "NOT_FOUND", "no such route");
  const started = performance.now();
  const result = await cfg.drafts.list();
  const ms = Math.round(performance.now() - started);
  if (!result.ok) {
    const status = LIST_DRAFTS_STATUS[result.error];
    cfg.log(`drafts ${status} ${result.error} ${ms}ms`);
    if (result.detail) cfg.log(`drafts detail: ${result.detail}`);
    const extra: Record<string, string> = result.error === "BUSY" ? { "retry-after": "5" } : {};
    return error(status, result.error, "drafts not listed", extra);
  }
  cfg.log(`drafts 200 ${result.drafts.length} entries ${ms}ms`);
  const dto: DraftListDto = {
    drafts: result.drafts.map((d) => {
      const draft: DraftDto = {
        kind: d.kind,
        path: d.path,
        state: d.state,
        revision: d.revision,
        branch: d.branch,
        savedAt: d.savedAt,
      };
      if (d.pictures !== undefined) draft.pictures = [...d.pictures];
      if (d.unused !== undefined) draft.unused = d.unused;
      return draft;
    }),
  };
  return json(200, dto);
}

/** SUC-15; Git mode only. Logs one line per attempt with path, status, code and duration. */
async function discard(req: Request, url: URL, cfg: HandlerConfig): Promise<Response> {
  if (cfg.drafts === undefined) return error(404, "NOT_FOUND", "no such route");
  if (req.method !== "DELETE") {
    return error(405, "INVALID_REQUEST", "method not allowed", { allow: "DELETE" });
  }
  const started = performance.now();
  const path = url.searchParams.get("path") ?? "";
  const result = await cfg.drafts.discard(path, url.searchParams.get("revision") ?? "");
  const status = result.ok ? 200 : DISCARD_STATUS[result.error];
  const code = result.ok ? (result.restored ? "RESTORED" : "KEPT") : result.error;
  const ms = Math.round(performance.now() - started);
  cfg.log(`discard ${JSON.stringify(path)} ${status} ${code} ${ms}ms`);
  if (!result.ok && result.detail) {
    cfg.log(`discard ${JSON.stringify(path)} detail: ${result.detail}`);
  }
  if (!result.ok && result.error === "BUSY") {
    return error(status, result.error, "draft not discarded", { "retry-after": "5" });
  }
  if (!result.ok) return error(status, result.error, "draft not discarded");
  const dto: DiscardResultDto = { restored: result.restored };
  return json(200, dto);
}

/** SUC-16: a publish body holds a message and at most 100 paths; far less than this. */
export const MAX_PUBLISH_BODY_BYTES = 1024 * 1024;

const PUBLISH_STATUS: Record<Exclude<PublishResult, { ok: true }>["error"], number> = {
  INVALID_REQUEST: 400,
  NO_BRANCH: 409,
  TARGET_CHANGED: 409,
  DRAFT_CHANGED: 409,
  LOCAL_COMMITS: 409,
  CHANGED_BY_OTHERS: 409,
  NAME_TAKEN: 409,
  BRANCH_TAKEN: 409,
  WORKING_COPY_NOT_READY: 409,
  TOO_LARGE: 413,
  NOT_A_DRAFT: 422,
  INTERNAL: 500,
  REMOTE_REJECTED: 502,
  REMOTE_UNREACHABLE: 503,
  BUSY: 503,
};

/**
 * SUC-16 input: the DTO mapped to the domain's command, or null if its shape is wrong. The Draft
 * Service checks the branch name (VR-26).
 */
function publishCommand(body: unknown): PublishRequest | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const dto = body as Partial<Record<keyof PublishRequestDto, unknown>>;
  const { message, paths, branch } = dto;
  if (typeof message !== "string" || !Array.isArray(paths)) return null;
  if (!paths.every((p): p is string => typeof p === "string")) return null;
  if (branch === undefined) return { message, paths: [...paths] };
  return typeof branch === "string" ? { message, paths: [...paths], branch } : null;
}

/**
 * SUC-16; Git mode only. Logs status, code and the number of paths; the Draft Service logs the
 * paths, branch and commit (BR-82), never the message (BR-129).
 */
async function publish(req: Request, cfg: HandlerConfig): Promise<Response> {
  if (cfg.drafts === undefined) return error(404, "NOT_FOUND", "no such route");
  if (req.method !== "POST") {
    return error(405, "INVALID_REQUEST", "method not allowed", { allow: "POST" });
  }
  // BR-138, ARCH-12: a full queue answers before the body is read, as a save does (OWASP F-5).
  if (cfg.documents.isBusy) {
    return error(503, "BUSY", "drafts not published", { "retry-after": "5" });
  }
  const started = performance.now();
  const header = req.headers.get("content-length");
  if (header === null) return error(411, "LENGTH_REQUIRED", "drafts not published");
  if (!/^\d{1,15}$/.test(header)) return error(400, "INVALID_REQUEST", "drafts not published");
  const declared = Number(header);
  if (declared > MAX_PUBLISH_BODY_BYTES) return error(413, "TOO_LARGE", "drafts not published");
  const read = await readDeclared(
    req,
    declared,
    cfg.body?.idleMs ?? BODY_IDLE_MS,
    cfg.body?.totalMs ?? BODY_TOTAL_MS,
  );
  if (read.kind !== "read") return error(400, "INVALID_REQUEST", "drafts not published");
  let body: unknown;
  try {
    body = JSON.parse(read.text);
  } catch {
    return error(400, "INVALID_REQUEST", "drafts not published");
  }
  const command = publishCommand(body);
  if (command === null) return error(400, "INVALID_REQUEST", "drafts not published");
  const result = await cfg.drafts.publish(command);
  const status = result.ok ? 200 : PUBLISH_STATUS[result.error];
  const code = result.ok ? (result.adopted ? "ADOPTED" : "NOT_ADOPTED") : result.error;
  const ms = Math.round(performance.now() - started);
  cfg.log(`publish ${status} ${code} ${ms}ms`);
  if (result.ok) {
    const dto: PublishResultDto = {
      commit: result.commit,
      branch: result.branch,
      adopted: result.adopted,
    };
    if (result.reason !== undefined) dto.reason = result.reason;
    if (result.remote !== undefined) dto.remote = result.remote;
    return json(200, dto);
  }
  const dto: PublishErrorDto = { code: result.error, message: "drafts not published" };
  if ("paths" in result) dto.paths = [...result.paths];
  if ("branch" in result) dto.branch = result.branch;
  if ("path" in result) dto.path = result.path;
  if ("reason" in result) dto.reason = result.reason;
  if ("documents" in result) {
    dto.documents = result.documents.map((d) => {
      const doc: NonNullable<PublishErrorDto["documents"]>[number] = {
        path: d.path,
        base: { content: d.base.content, revision: d.base.revision },
      };
      if (d.latest !== undefined) {
        doc.latest = {
          content: d.latest.content,
          revision: d.latest.revision,
          commit: d.latest.commit,
        };
      }
      return doc;
    });
    dto.more = result.more;
  }
  if ("detail" in result && result.detail) cfg.log(`publish detail: ${result.detail}`);
  const extra: Record<string, string> = result.error === "BUSY" ? { "retry-after": "5" } : {};
  return json(status, dto, extra);
}

const HANDOVER_STATUS: Record<HandoverError, number> = {
  INVALID_PATH: 400,
  INVALID_REQUEST: 400,
  LENGTH_REQUIRED: 411,
  NOT_FOUND: 404,
  TOO_LARGE: 413,
  NO_BRANCH: 409,
  NAME_TAKEN: 409,
  LFS: 409,
  WORKING_COPY_NOT_READY: 409,
  INVALID_FILE: 422,
  INTERNAL: 500,
  REMOTE_REJECTED: 502,
  REMOTE_UNREACHABLE: 503,
  BUSY: 503,
};

/**
 * SUC-17, both modes. Logs status, code and duration; the Hand-over Service logs path, branch and
 * commit (BR-82), never the content (REQ-037).
 */
async function handover(req: Request, cfg: HandlerConfig): Promise<Response> {
  const handovers = cfg.handovers;
  if (handovers === undefined) return error(404, "NOT_FOUND", "no such route");
  if (req.method !== "POST") {
    return error(405, "INVALID_REQUEST", "method not allowed", { allow: "POST" });
  }
  const started = performance.now();
  const result: HandoverResult = await budgeted(
    req,
    cfg,
    handovers.isBusy,
    async (text, declared): Promise<HandoverResult> => {
      const body = parsed(text);
      if (!isHandoverRequest(body)) return { ok: false, error: "INVALID_REQUEST" };
      if ((body.files?.length ?? 0) === 0 && declared > MAX_BODY_BYTES) {
        return { ok: false, error: "TOO_LARGE" };
      }
      const files = newFiles(body.files ?? []);
      if (files === null) return { ok: false, error: "INVALID_REQUEST" };
      return await handovers.handover({
        path: body.path,
        baseRevision: body.baseRevision,
        content: body.content,
        files,
      });
    },
  );
  const status = result.ok ? 200 : HANDOVER_STATUS[result.error];
  const ms = Math.round(performance.now() - started);
  cfg.log(`handover ${status} ${result.ok ? "HANDED_OVER" : result.error} ${ms}ms`);
  if (result.ok) {
    const dto: HandoverResultDto = {
      branch: result.branch,
      commit: result.commit,
      parentFound: result.parentFound,
      remote: result.remote,
    };
    return json(200, dto);
  }
  if (result.detail) cfg.log(`handover detail: ${result.detail}`);
  const dto: HandoverErrorDto = { code: result.error, message: "version not handed over" };
  if (result.path !== undefined) dto.path = result.path;
  if (result.reason !== undefined) dto.reason = result.reason;
  if (result.remoteReason !== undefined) dto.reason = result.remoteReason;
  const extra: Record<string, string> = result.error === "BUSY" ? { "retry-after": "5" } : {};
  return json(status, dto, extra);
}

/** SUC-06; logs the number of paths, never the paths themselves. */
async function list(cfg: HandlerConfig): Promise<Response> {
  const started = performance.now();
  const result = await cfg.documents.list();
  const ms = Math.round(performance.now() - started);
  if (!result.ok) {
    const status = result.error === "BUSY" ? 503 : 500;
    cfg.log(`list ${status} ${result.error} ${ms}ms`);
    if (result.detail) cfg.log(`list detail: ${result.detail}`);
    const extra: Record<string, string> = result.error === "BUSY" ? { "retry-after": "5" } : {};
    return error(status, result.error, "documents not listed", extra);
  }
  cfg.log(`list 200 ${result.paths.length} paths ${ms}ms`);
  const dto: DocumentListDto = {
    documents: result.paths.map((path) => ({ path })),
    truncated: result.truncated,
  };
  return json(200, dto);
}

/** SUC-10; logs the number of paths, never the paths themselves. */
async function listImages(cfg: HandlerConfig): Promise<Response> {
  const result = await cfg.images.list();
  if (!result.ok) {
    const status = result.error === "BUSY" ? 503 : 500;
    cfg.log(`images ${status} ${result.error}`);
    if (result.detail) cfg.log(`images detail: ${result.detail}`);
    const extra: Record<string, string> = result.error === "BUSY" ? { "retry-after": "5" } : {};
    return error(status, result.error, "images not listed", extra);
  }
  cfg.log(`images 200 ${result.paths.length} paths`);
  const dto: ImageListDto = {
    images: result.paths.map((path) => ({ path })),
    truncated: result.truncated,
  };
  return json(200, dto);
}

/** SUC-12: advice whether a new image file may be created; the path is never logged. */
async function newFile(url: URL, cfg: HandlerConfig): Promise<Response> {
  const result = await cfg.images.checkNewFile(url.searchParams.get("path") ?? "");
  if (!result.ok) {
    if (result.detail) cfg.log(`new-file detail: ${result.detail}`);
    const status = result.error === "INVALID_PATH" ? 400 : result.error === "BUSY" ? 503 : 500;
    const extra: Record<string, string> = result.error === "BUSY" ? { "retry-after": "5" } : {};
    return error(status, result.error, "path not checked", extra);
  }
  const dto: NewFileCheckDto = result.free
    ? { free: true }
    : { free: false, reason: result.reason };
  return json(200, dto);
}

/** SUC-10: one image for display; the path is never logged. */
async function image(url: URL, cfg: HandlerConfig): Promise<Response> {
  const result = await cfg.images.read(url.searchParams.get("path") ?? "");
  if (!result.ok) {
    const extra: Record<string, string> = result.error === "BUSY" ? { "retry-after": "5" } : {};
    return error(IMAGE_STATUS[result.error], result.error, "image not served", extra);
  }
  const svg: Record<string, string> = result.type === "image/svg+xml"
    ? { "content-security-policy": SVG_POLICY }
    : {};
  return respond(200, result.bytes, { ...IMAGE_HEADERS, "content-type": result.type, ...svg });
}

async function staticFile(url: URL, assets: AssetSource): Promise<Response> {
  const name = Object.hasOwn(STATIC_ROUTES, url.pathname) ? STATIC_ROUTES[url.pathname] : null;
  const asset = name === null ? null : await assets.get(name);
  if (asset === null) return error(404, "NOT_FOUND", "no such route");
  // T-020: the icon is an SVG like the project's pictures, and gets their policy too.
  const page = name === "index.html"
    ? PAGE_HEADERS
    : asset.contentType === "image/svg+xml"
    ? { "content-security-policy": SVG_POLICY }
    : {};
  return respond(200, asset.body, {
    "content-type": asset.contentType,
    "cache-control": "no-cache",
    ...page,
  });
}

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return respond(status, JSON.stringify(body), {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...extra,
  });
}

function error(
  status: number,
  code: ErrorCode,
  message: string,
  extra: Record<string, string> = {},
): Response {
  const dto: ErrorDto = { code, message };
  return json(status, dto, extra);
}

function respond(status: number, body: BodyInit, headers: Record<string, string>): Response {
  return new Response(body, { status, headers: { ...SECURITY_HEADERS, ...headers } });
}

/** SUC-02-R3: explicit mapping at the seam between domain and HTTP. */
function gitStatusDto(state: GitState): GitStatusDto {
  return {
    branch: state.branch,
    upstream: state.upstream,
    publish: state.publish,
    workingCopy: state.workingCopy,
  };
}
