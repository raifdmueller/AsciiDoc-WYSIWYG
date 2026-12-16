/**
 * DocumentStore port, owned by the Session (arc42 chapter 5, ADR-006).
 * The API Client implements it with the local backend; R6 adds a Git host implementation.
 */

export type Connection =
  | { ok: true; projectName: string; mode: "wiki" }
  | { ok: false; reason: "unreachable" | "rejected" };

export interface StoredDocument {
  path: string;
  content: string;
  revision: string;
}

export type LoadOutcome =
  | { ok: true; document: StoredDocument }
  | { ok: false; reason: "not-found" | "rejected" | "unreadable" | "unreachable" };

export type SaveOutcome =
  | { ok: true; revision: string }
  | {
    ok: false;
    reason:
      | "conflict"
      | "not-ready"
      | "unreachable"
      | "rejected"
      | "not-found"
      | "too-large"
      | "failed";
  };

export interface DocumentStore {
  connect(): Promise<Connection>;
  load(path: string): Promise<LoadOutcome>;
  /** SUC-04: saves `content`, written against `baseRevision`. */
  save(path: string, baseRevision: string, content: string): Promise<SaveOutcome>;
}
