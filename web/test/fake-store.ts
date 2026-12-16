// In-memory DocumentStore for Session tests (Chicago style).
import type { Connection, DocumentStore, LoadOutcome } from "../src/document-store.ts";

export class FakeStore implements DocumentStore {
  connection: Connection = { ok: true, projectName: "docs", mode: "wiki" };
  files = new Map<string, string>();
  failures = new Map<string, Extract<LoadOutcome, { ok: false }>["reason"]>();
  loads: string[] = [];

  connect(): Promise<Connection> {
    return Promise.resolve(this.connection);
  }

  load(path: string): Promise<LoadOutcome> {
    this.loads.push(path);
    const failure = this.failures.get(path);
    if (failure) return Promise.resolve({ ok: false, reason: failure });
    const content = this.files.get(path);
    if (content === undefined) return Promise.resolve({ ok: false, reason: "not-found" });
    return Promise.resolve({
      ok: true,
      document: { path, content, revision: "sha256:" + "0".repeat(64) },
    });
  }
}
