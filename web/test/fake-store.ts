// In-memory DocumentStore for Session tests (Chicago style).
import type {
  Connection,
  DocumentStore,
  DraftMark,
  ImageListOutcome,
  ImageOutcome,
  ListOutcome,
  LoadOutcome,
  NewFile,
  NewFileCheck,
  SaveOutcome,
  StoredDocument,
} from "../src/document-store.ts";

export class FakeStore implements DocumentStore {
  connection: Connection = { ok: true, projectName: "docs", mode: "wiki" };
  files = new Map<string, string>();
  /** SUC-03-R3: the draft mark a Git-mode backend reports per path. */
  draftMarks = new Map<string, DraftMark>();
  failures = new Map<string, Extract<LoadOutcome, { ok: false }>["reason"]>();
  loads: string[] = [];
  /** Each save; `files` only when it carried new files. */
  saves: { path: string; baseRevision: string; content: string; files?: readonly NewFile[] }[] = [];
  images = new Map<string, Uint8Array>();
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
    const document: StoredDocument = { path, content, revision: "sha256:" + "0".repeat(64) };
    const draft = this.draftMarks.get(path);
    if (draft !== undefined) document.draft = draft;
    return Promise.resolve({ ok: true, document });
  }

  list(): Promise<ListOutcome> {
    return Promise.resolve({ ok: true, paths: [...this.files.keys()].sort(), truncated: false });
  }

  async save(
    path: string,
    baseRevision: string,
    content: string,
    files: readonly NewFile[] = [],
  ): Promise<SaveOutcome> {
    this.saves.push(
      files.length > 0 ? { path, baseRevision, content, files } : { path, baseRevision, content },
    );
    await this.saveGate;
    if (this.saveOutcome.ok) {
      this.files.set(path, content);
      for (const file of files) this.images.set(file.path, file.bytes);
    }
    return this.saveOutcome;
  }

  listImages(): Promise<ImageListOutcome> {
    return Promise.resolve({ ok: true, paths: [...this.images.keys()].sort(), truncated: false });
  }

  readImage(path: string): Promise<ImageOutcome> {
    const bytes = this.images.get(path);
    return Promise.resolve(
      bytes === undefined
        ? { ok: false, reason: "not-found" }
        : { ok: true, bytes, type: "image/png" },
    );
  }

  /** SUC-12 answers that differ from "taken if present, else free". */
  newFileAnswers = new Map<string, NewFileCheck>();
  /** Each path checked with SUC-12. */
  checked: string[] = [];

  checkNewFile(path: string): Promise<NewFileCheck> {
    this.checked.push(path);
    const answer = this.newFileAnswers.get(path);
    if (answer !== undefined) return Promise.resolve(answer);
    return Promise.resolve(this.images.has(path) || this.files.has(path) ? "taken" : "free");
  }
}
