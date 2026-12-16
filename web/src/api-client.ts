/** API Client: implements the DocumentStore port with /api/v1. The only browser module that sees DTOs. */
import type {
  DocumentDto,
  ErrorDto,
  SaveRequestDto,
  SaveResultDto,
  StatusDto,
} from "../../shared/api.ts";
import type { Connection, DocumentStore, LoadOutcome, SaveOutcome } from "./document-store.ts";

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
    return { ok: true, projectName: dto.project.name, mode: dto.mode };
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
    return { ok: true, document: { path: dto.path, content: dto.content, revision: dto.revision } };
  }

  async save(path: string, baseRevision: string, content: string): Promise<SaveOutcome> {
    const body: SaveRequestDto = { baseRevision, content };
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
      return typeof dto?.revision === "string"
        ? { ok: true, revision: dto.revision }
        : { ok: false, reason: "failed" };
    }
    if (res.status === 401 || res.status === 403) return { ok: false, reason: "rejected" };
    if (res.status === 404) return { ok: false, reason: "not-found" };
    if (res.status === 413) return { ok: false, reason: "too-large" };
    if (res.status === 409) {
      const dto = await json<ErrorDto>(res);
      if (dto?.code === "WORKING_COPY_NOT_READY") return { ok: false, reason: "not-ready" };
      if (dto?.code === "CHANGED_ON_DISK" || dto?.code === "CHANGED_BY_OTHERS") {
        return { ok: false, reason: "conflict" };
      }
    }
    return { ok: false, reason: "failed" };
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

/** The body as JSON, or null if it is none. */
async function json<T>(res: Response): Promise<T | null> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}
