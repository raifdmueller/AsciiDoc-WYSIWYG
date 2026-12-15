/** API Client: implements the DocumentStore port with /api/v1. The only browser module that sees DTOs. */
import type { StatusDto } from "../../shared/api.ts";
import type { Connection, DocumentStore } from "./document-store.ts";

export class ApiClient implements DocumentStore {
  constructor(
    private readonly token: string,
    // Wrapped: native fetch throws "Illegal invocation" when called as a method of another object.
    private readonly fetchFn: typeof fetch = (input, init) => fetch(input, init),
  ) {}

  async connect(): Promise<Connection> {
    let res: Response;
    try {
      res = await this.fetchFn("/api/v1/status", {
        headers: { authorization: `Bearer ${this.token}` },
      });
    } catch {
      return { ok: false, reason: "unreachable" };
    }
    if (res.status === 401 || res.status === 403) return { ok: false, reason: "rejected" };
    if (!res.ok) return { ok: false, reason: "unreachable" };
    const dto: StatusDto = await res.json();
    return { ok: true, projectName: dto.project.name, mode: dto.mode };
  }
}
