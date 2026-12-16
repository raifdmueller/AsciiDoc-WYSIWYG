/** API Client: implements the DocumentStore port with /api/v1. The only browser module that sees DTOs. */
import type { DocumentDto, StatusDto } from "../../shared/api.ts";
import type { Connection, DocumentStore, LoadOutcome } from "./document-store.ts";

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
    const dto: StatusDto = await res.json();
    return { ok: true, projectName: dto.project.name, mode: dto.mode };
  }

  async load(path: string): Promise<LoadOutcome> {
    const res = await this.get(`/api/v1/document?path=${encodeURIComponent(path)}`);
    if (res === null) return { ok: false, reason: "unreachable" };
    if (res.status === 400 || res.status === 404) return { ok: false, reason: "not-found" };
    if (res.status === 401 || res.status === 403) return { ok: false, reason: "rejected" };
    if (!res.ok) return { ok: false, reason: "unreadable" };
    const dto: DocumentDto = await res.json();
    return { ok: true, document: { path: dto.path, content: dto.content, revision: dto.revision } };
  }

  private async get(url: string): Promise<Response | null> {
    try {
      return await this.fetchFn(url, { headers: { authorization: `Bearer ${this.token}` } });
    } catch {
      return null;
    }
  }
}
