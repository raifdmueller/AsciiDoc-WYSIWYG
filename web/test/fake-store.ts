// In-memory DocumentStore for Session tests (Chicago style).
import type {
  Connection,
  DocumentStore,
  ListOutcome,
  LoadOutcome,
  SaveOutcome,
} from "../src/document-store.ts";

export class FakeStore implements DocumentStore {
  connection: Connection = { ok: true, projectName: "docs", mode: "wiki" };
  files = new Map<string, string>();
  failures = new Map<string, Extract<LoadOutcome, { ok: false }>["reason"]>();
  loads: string[] = [];
  saves: { path: string; baseRevision: string; content: string }[] = [];
  saveOutcome: SaveOutcome = { ok: true, revision: "sha256:" + "1".repeat(64) };
  /** Resolves when the test lets the running save finish. */
  saveGate: Promise<void> = Promise.resolve();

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

  list(): Promise<ListOutcome> {
    return Promise.resolve({ ok: true, paths: [...this.files.keys()].sort(), truncated: false });
  }

  async save(path: string, baseRevision: string, content: string): Promise<SaveOutcome> {
    this.saves.push({ path, baseRevision, content });
    await this.saveGate;
    if (this.saveOutcome.ok) this.files.set(path, content);
    return this.saveOutcome;
  }
}
