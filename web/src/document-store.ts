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

/** SUC-04 in R1: a version of the document, as the backend read it. */
export interface StoredVersion {
  content: string;
  revision: string;
}

export type SaveOutcome =
  | { ok: true; revision: string }
  /** `latest` only when the editor may merge (REQ-078); the Session ignores it until #18. */
  | { ok: false; reason: "conflict"; latest?: StoredVersion }
  | {
    ok: false;
    reason:
      | "not-ready"
      | "unreachable"
      | "rejected"
      | "not-found"
      | "too-large"
      | "failed";
  };

/** SUC-06: the documents the writer may open, sorted, at most 10,000. */
export type ListOutcome =
  | { ok: true; paths: string[]; truncated: boolean }
  | { ok: false; reason: "unreachable" | "rejected" | "busy" | "failed" };

export interface DocumentStore {
  connect(): Promise<Connection>;
  load(path: string): Promise<LoadOutcome>;
  /** SUC-04: saves `content`, written against `baseRevision`. */
  save(path: string, baseRevision: string, content: string): Promise<SaveOutcome>;
  /** SUC-06, REQ-079. */
  list(): Promise<ListOutcome>;
}
