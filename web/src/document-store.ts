/**
 * DocumentStore port, owned by the Session (arc42 chapter 5, ADR-006).
 * The API Client implements it with the local backend; R6 adds a Git host implementation.
 * Load and save follow in #5 and #8.
 */

export type Connection =
  | { ok: true; projectName: string; mode: "wiki" }
  | { ok: false; reason: "unreachable" | "rejected" };

export interface DocumentStore {
  connect(): Promise<Connection>;
}
