/** API Client: implements the DocumentStore port with /api/v1. The only browser module that sees DTOs. */
import type {
  ConflictDto,
  DiscardResultDto,
  DocumentDto,
  DocumentListDto,
  DraftListDto,
  ErrorDto,
  HandoverRequestDto,
  HandoverResultDto,
  ImageListDto,
  NewFileCheckDto,
  PublishErrorDto,
  PublishRequestDto,
  PublishResultDto,
  SaveRequestDto,
  SaveResultDto,
  StatusDto,
} from "../../shared/api.ts";
import {
  type ChangedDocument,
  type Connection,
  type DiscardOutcome,
  type DocumentStore,
  type DraftsOutcome,
  type DraftState,
  type HandoverOutcome,
  IMAGE_TYPES,
  type ImageListOutcome,
  type ImageOutcome,
  type ImageType,
  type InvalidFile,
  type ListedDraft,
  type ListOutcome,
  type LoadOutcome,
  MAX_IMAGE_BYTES,
  type NewFile,
  type NewFileCheck,
  type PublishOutcome,
  type SaveOutcome,
  type StoredDocument,
  type StoredVersion,
} from "./document-store.ts";

const REVISION = /^sha256:[0-9a-f]{64}$/;
/** REQ-079: more paths than the backend may send means the answer is not ours. */
const MAX_LISTED = 10_000;

export class ApiClient implements DocumentStore {
  constructor(
    private readonly token: string,
    // Wrapped: native fetch throws "Illegal invocation" when called as a method of another object.
    private readonly fetchFn: typeof fetch = (input, init) => fetch(input, init),
  ) {}

  async connect(): Promise<Connection> {
    const res = await this.get("/api/v1/status");
    if (res === null) return { ok: false, reason: "unreachable" };
    if (res.status === 401 || res.status === 403) return { ok: false, reason: "rejected" };
    if (!res.ok) return { ok: false, reason: "unreachable" };
    const dto = await json<StatusDto>(res);
    if (typeof dto?.project?.name !== "string") return { ok: false, reason: "unreachable" };
    if (dto.mode !== "git") return { ok: true, projectName: dto.project.name, mode: dto.mode };
    // SUC-02-R3: a Git-mode status always carries the Git state; without it the answer is broken.
    if (dto.git === undefined) return { ok: false, reason: "unreachable" };
    const { branch, upstream, publish, workingCopy } = dto.git;
    return {
      ok: true,
      projectName: dto.project.name,
      mode: "git",
      git: { branch, upstream, publish, workingCopy },
    };
  }

  async load(path: string): Promise<LoadOutcome> {
    const res = await this.get(`/api/v1/document?path=${encodeURIComponent(path)}`);
    if (res === null) return { ok: false, reason: "unreachable" };
    if (res.status === 400 || res.status === 404) return { ok: false, reason: "not-found" };
    if (res.status === 401 || res.status === 403) return { ok: false, reason: "rejected" };
    if (!res.ok) return { ok: false, reason: "unreadable" };
    const dto = await json<DocumentDto>(res);
    if (typeof dto?.content !== "string" || typeof dto.revision !== "string") {
      return { ok: false, reason: "unreadable" };
    }
    const document: StoredDocument = {
      path: dto.path,
      content: dto.content,
      revision: dto.revision,
    };
    if (dto.draft === "none" || dto.draft === "saved" || dto.draft === "changed-outside") {
      document.draft = dto.draft;
    }
    return { ok: true, document };
  }

  async save(
    path: string,
    baseRevision: string,
    content: string,
    files: readonly NewFile[] = [],
    mergedWith?: string,
  ): Promise<SaveOutcome> {
    const body: SaveRequestDto = { baseRevision, content };
    if (files.length > 0) body.files = files.map((f) => ({ path: f.path, data: base64(f.bytes) }));
    if (mergedWith !== undefined) body.mergedWith = mergedWith;
    const res = await this.request(`/api/v1/document?path=${encodeURIComponent(path)}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res === null) return { ok: false, reason: "unreachable" };
    if (res.status === 503) {
      // A full save queue is no connection problem: M-09 asks to try again later.
      const dto = await json<ErrorDto>(res);
      return { ok: false, reason: dto?.code === "BUSY" ? "failed" : "unreachable" };
    }
    if (res.ok) {
      // Fagan F-08: an answer that is not ours (a proxy page) leaves the text unsaved and editable.
      const dto = await json<SaveResultDto>(res);
      if (typeof dto?.revision !== "string") return { ok: false, reason: "failed" };
      return dto.draft === "saved" || dto.draft === "none"
        ? { ok: true, revision: dto.revision, draft: dto.draft }
        : { ok: true, revision: dto.revision };
    }
    if (res.status === 401 || res.status === 403) return { ok: false, reason: "rejected" };
    if (res.status === 404) return { ok: false, reason: "not-found" };
    if (res.status === 413) return { ok: false, reason: "too-large" };
    if (res.status === 422) {
      const dto = await json<ErrorDto>(res);
      if (dto?.code === "INVALID_FILE" && INVALID_FILES.includes(dto.reason as InvalidFile)) {
        const file = dto.reason as InvalidFile;
        return typeof dto.path === "string"
          ? { ok: false, reason: "invalid-file", path: dto.path, file }
          : { ok: false, reason: "invalid-file", file };
      }
    }
    if (res.status === 409) {
      const dto = await json<ConflictDto>(res);
      if (dto?.code === "WORKING_COPY_NOT_READY") return { ok: false, reason: "not-ready" };
      if (dto?.code === "DOCUMENT_NOT_CLEAN") return { ok: false, reason: "not-clean" };
      if (dto?.code === "LFS") return { ok: false, reason: "lfs" };
      if (dto?.code === "NAME_TAKEN" && typeof dto.path === "string") {
        return { ok: false, reason: "name-taken", path: dto.path };
      }
      if (dto?.code === "CHANGED_ON_DISK" || dto?.code === "CHANGED_BY_OTHERS") {
        const latest = versionOf(dto.latest);
        return latest
          ? { ok: false, reason: "conflict", latest }
          : { ok: false, reason: "conflict" };
      }
    }
    return { ok: false, reason: "failed" };
  }

  list(): Promise<ListOutcome> {
    return this.paths("/api/v1/documents", (dto: DocumentListDto | null) => dto?.documents);
  }

  listImages(): Promise<ImageListOutcome> {
    return this.paths("/api/v1/images", (dto: ImageListDto | null) => dto?.images);
  }

  async readImage(path: string): Promise<ImageOutcome> {
    const res = await this.get(`/api/v1/image?path=${encodeURIComponent(path)}`);
    if (res === null) return { ok: false, reason: "unreachable" };
    if (res.status === 400 || res.status === 404) return { ok: false, reason: "not-found" };
    if (res.status === 401 || res.status === 403) return { ok: false, reason: "rejected" };
    if (res.status === 413) return { ok: false, reason: "too-large" };
    if (res.status === 415) return { ok: false, reason: "unsupported" };
    if (res.status === 503) return { ok: false, reason: "busy" };
    if (!res.ok) return { ok: false, reason: "failed" };
    // Only the five image types are shown; an answer of another type is not ours (VR-19).
    const type = res.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (!IMAGE_TYPES.includes(type as ImageType)) return { ok: false, reason: "unsupported" };
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await res.arrayBuffer());
    } catch {
      return { ok: false, reason: "unreachable" };
    }
    if (bytes.length > MAX_IMAGE_BYTES) return { ok: false, reason: "too-large" };
    return { ok: true, bytes, type: type as ImageType };
  }

  async checkNewFile(path: string): Promise<NewFileCheck> {
    const res = await this.get(`/api/v1/new-file?path=${encodeURIComponent(path)}`);
    if (res === null) return "unavailable";
    if (res.status === 400) return "invalid";
    if (!res.ok) return "unavailable";
    const dto = await json<NewFileCheckDto>(res);
    if (dto?.free === true) return "free";
    if (dto?.free === false && (dto.reason === "taken" || dto.reason === "lfs")) return dto.reason;
    return "unavailable";
  }

  /** SUC-06, SUC-10: a sorted list of paths under `items` of the answer. */
  async drafts(): Promise<DraftsOutcome> {
    const res = await this.get("/api/v1/drafts");
    if (res === null) return { ok: false, reason: "unreachable" };
    if (res.status === 401 || res.status === 403) return { ok: false, reason: "rejected" };
    if (!res.ok) return { ok: false, reason: "failed" };
    const dto = await json<DraftListDto>(res);
    if (!Array.isArray(dto?.drafts) || dto.drafts.length > MAX_DRAFTS) {
      return { ok: false, reason: "failed" };
    }
    const drafts: ListedDraft[] = [];
    for (const d of dto.drafts) {
      const draft = listedDraft(d);
      if (draft === null) return { ok: false, reason: "failed" };
      drafts.push(draft);
    }
    return { ok: true, drafts };
  }

  async discard(path: string, revision: string): Promise<DiscardOutcome> {
    const query = `path=${encodeURIComponent(path)}&revision=${encodeURIComponent(revision)}`;
    const res = await this.request(`/api/v1/draft?${query}`, { method: "DELETE" });
    if (res === null) return { ok: false, reason: "unreachable" };
    if (res.status === 401 || res.status === 403) return { ok: false, reason: "rejected" };
    if (res.ok) {
      const dto = await json<DiscardResultDto>(res);
      if (typeof dto?.restored !== "boolean") return { ok: false, reason: "failed" };
      return { ok: true, restored: dto.restored };
    }
    const code = (await json<ErrorDto>(res))?.code;
    // BR-106: the list the writer saw is out of date; the editor reloads only the list.
    if (code === "NO_DRAFT" || code === "DRAFT_CHANGED" || code === "PICTURE_IN_USE") {
      return { ok: false, reason: "stale" };
    }
    return { ok: false, reason: code === "BUSY" ? "busy" : "failed" };
  }

  /** SUC-16: maps every answer of POST /api/v1/publish; one that is not ours is `failed`. */
  async publish(
    paths: readonly string[],
    message: string,
    branch?: string,
  ): Promise<PublishOutcome> {
    const body: PublishRequestDto = { message, paths: [...paths] };
    if (branch !== undefined) body.branch = branch;
    const res = await this.request("/api/v1/publish", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res === null) return { kind: "unreachable" };
    if (res.status === 401 || res.status === 403) return { kind: "rejected" };
    if (res.ok) {
      const dto = await json<PublishResultDto>(res);
      if (
        typeof dto?.commit !== "string" || typeof dto.branch !== "string" ||
        typeof dto.adopted !== "boolean"
      ) return { kind: "failed" };
      const published: PublishOutcome = {
        kind: "published",
        commit: dto.commit,
        branch: dto.branch,
        adopted: dto.adopted,
      };
      if (dto.reason === "behind" || dto.reason === "diverged") published.reason = dto.reason;
      if (typeof dto.remote === "string") published.remote = dto.remote;
      return published;
    }
    return publishError(await json<PublishErrorDto>(res));
  }

  /** SUC-17: M-08 for a failed connection or remote, `failed` (M-09) for every other answer. */
  async handover(
    path: string,
    baseRevision: string,
    content: string,
    files: readonly NewFile[] = [],
  ): Promise<HandoverOutcome> {
    const body: HandoverRequestDto = { path, baseRevision, content };
    if (files.length > 0) body.files = files.map((f) => ({ path: f.path, data: base64(f.bytes) }));
    const res = await this.request("/api/v1/handover", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res === null) return { kind: "unreachable" };
    if (res.ok) {
      const dto = await json<HandoverResultDto>(res);
      if (
        typeof dto?.branch !== "string" || typeof dto.commit !== "string" ||
        typeof dto.parentFound !== "boolean" || typeof dto.remote !== "string"
      ) return { kind: "failed" };
      return {
        kind: "handed-over",
        branch: dto.branch,
        commit: dto.commit,
        parentFound: dto.parentFound,
        remote: dto.remote,
      };
    }
    const code = (await json<ErrorDto>(res))?.code;
    return { kind: code === "REMOTE_UNREACHABLE" ? "unreachable" : "failed" };
  }

  private async paths<T extends { truncated: boolean }>(
    url: string,
    items: (dto: T | null) => unknown,
  ): Promise<ListOutcome> {
    const res = await this.get(url);
    if (res === null) return { ok: false, reason: "unreachable" };
    if (res.status === 401 || res.status === 403) return { ok: false, reason: "rejected" };
    if (res.status === 503) return { ok: false, reason: "busy" };
    if (!res.ok) return { ok: false, reason: "failed" };
    const dto = await json<T>(res);
    const listed = items(dto);
    if (
      !Array.isArray(listed) || listed.length > MAX_LISTED || typeof dto?.truncated !== "boolean"
    ) {
      return { ok: false, reason: "failed" };
    }
    const paths: string[] = [];
    for (const d of listed) {
      if (typeof d?.path !== "string") return { ok: false, reason: "failed" };
      paths.push(d.path);
    }
    return { ok: true, paths, truncated: dto.truncated };
  }

  private get(url: string): Promise<Response | null> {
    return this.request(url, {});
  }

  private async request(url: string, init: RequestInit): Promise<Response | null> {
    const headers = {
      ...init.headers as Record<string, string>,
      authorization: `Bearer ${this.token}`,
    };
    try {
      return await this.fetchFn(url, { ...init, headers });
    } catch {
      return null;
    }
  }
}

/** At most 1,000 draft entries exist (VR-27). */
const MAX_DRAFTS = 1000;
const DRAFT_STATES: readonly string[] = ["saved", "changed-outside", "missing"];

/** SUC-14: a draft entry from the backend, or null if it is not well formed (it is not trusted). */
function listedDraft(dto: unknown): ListedDraft | null {
  if (typeof dto !== "object" || dto === null) return null;
  const d = dto as Record<string, unknown>;
  const strings = (v: unknown) => Array.isArray(v) && v.every((p) => typeof p === "string");
  if (
    (d.kind !== "document" && d.kind !== "picture") || typeof d.path !== "string" ||
    !DRAFT_STATES.includes(d.state as string) || typeof d.revision !== "string" ||
    !REVISION.test(d.revision) || (d.branch !== null && typeof d.branch !== "string") ||
    (d.pictures !== undefined && !strings(d.pictures)) ||
    (d.unused !== undefined && typeof d.unused !== "boolean")
  ) {
    return null;
  }
  return {
    kind: d.kind,
    path: d.path,
    state: d.state as DraftState,
    revision: d.revision,
    branch: d.branch as string | null,
    pictures: d.kind === "document" ? [...(d.pictures as string[] | undefined ?? [])] : [],
    unused: d.kind === "picture" && d.unused === true,
  };
}

/** A `latest` from the backend, or null if it is missing or not well formed (it is not trusted). */
function versionOf(dto: unknown): StoredVersion | null {
  if (typeof dto !== "object" || dto === null) return null;
  const { content, revision } = dto as Record<string, unknown>;
  if (typeof content !== "string" || typeof revision !== "string" || !REVISION.test(revision)) {
    return null;
  }
  return { content, revision };
}

const INVALID_FILES: readonly InvalidFile[] = [
  "name",
  "content",
  "duplicate",
  "folder",
  "ignored",
  "attributes",
];

/** Base64 of `bytes`, in chunks, so that 20 MiB do not overflow the argument list. */
function base64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(text);
}

/** The body as JSON, or null if it is none. */
const strings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length <= 1000 && v.every((x) => typeof x === "string");

/** SUC-16: an error answer of a publish as an outcome; fields it should carry must be there. */
function publishError(dto: PublishErrorDto | null): PublishOutcome {
  switch (dto?.code) {
    case "TARGET_CHANGED":
      return strings(dto.paths) && typeof dto.branch === "string"
        ? { kind: "target-changed", paths: dto.paths, branch: dto.branch }
        : { kind: "failed" };
    case "DRAFT_CHANGED":
      return strings(dto.paths) ? { kind: "draft-changed", paths: dto.paths } : { kind: "failed" };
    case "LOCAL_COMMITS":
      return strings(dto.paths) ? { kind: "local-commits", paths: dto.paths } : { kind: "failed" };
    case "CHANGED_BY_OTHERS": {
      const documents = Array.isArray(dto.documents) && dto.documents.length <= 10
        ? dto.documents.map(changedDocument)
        : [null];
      return documents.every((d) => d !== null) && typeof dto.more === "boolean"
        ? { kind: "changed-by-others", documents: documents as ChangedDocument[], more: dto.more }
        : { kind: "failed" };
    }
    case "NAME_TAKEN":
    case "NOT_A_DRAFT":
      return typeof dto.path === "string"
        ? { kind: dto.code === "NAME_TAKEN" ? "name-taken" : "not-a-draft", path: dto.path }
        : { kind: "failed" };
    case "REMOTE_REJECTED":
      return { kind: "refused", reason: typeof dto.reason === "string" ? dto.reason : "" };
    case "BRANCH_TAKEN":
      return { kind: "branch-taken" };
    case "NO_BRANCH":
      return { kind: "no-branch" };
    case "TOO_LARGE":
      return { kind: "too-large" };
    case "WORKING_COPY_NOT_READY":
      return { kind: "not-ready" };
    case "REMOTE_UNREACHABLE":
      return { kind: "unreachable" };
    case "BUSY":
      return { kind: "busy" };
    case "INVALID_REQUEST":
      return { kind: "invalid" };
    default:
      return { kind: "failed" };
  }
}

function changedDocument(d: unknown): ChangedDocument | null {
  if (typeof d !== "object" || d === null) return null;
  const { path, base, latest } = d as Record<string, unknown>;
  const version = (v: unknown) => {
    if (typeof v !== "object" || v === null) return null;
    const { content, revision } = v as Record<string, unknown>;
    return typeof content === "string" && typeof revision === "string" && REVISION.test(revision)
      ? { content, revision }
      : null;
  };
  const b = version(base);
  if (typeof path !== "string" || b === null) return null;
  if (latest === undefined) return { path, base: b };
  const l = version(latest);
  const commit = (latest as Record<string, unknown> | null)?.commit;
  if (l === null || typeof commit !== "string") return null;
  return { path, base: b, latest: { ...l, commit } };
}

async function json<T>(res: Response): Promise<T | null> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}
