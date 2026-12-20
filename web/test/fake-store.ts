// In-memory DocumentStore for Session tests (Chicago style).
import type {
  Connection,
  DiscardOutcome,
  DocumentStore,
  DraftMark,
  DraftsOutcome,
  HandoverOutcome,
  ImageListOutcome,
  ImageOutcome,
  ListedDraft,
  ListOutcome,
  LoadOutcome,
  NewFile,
  NewFileCheck,
  PublishOutcome,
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
  saves: {
    path: string;
    baseRevision: string;
    content: string;
    files?: readonly NewFile[];
    mergedWith?: string;
  }[] = [];
  images = new Map<string, Uint8Array>();
  saveOutcome: SaveOutcome = { ok: true, revision: "sha256:" + "1".repeat(64) };
  /** The revision a load answers per path; all zeros where none is set. */
  revisions = new Map<string, string>();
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
    const revision = this.revisions.get(path) ?? "sha256:" + "0".repeat(64);
    const document: StoredDocument = { path, content, revision };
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
    mergedWith?: string,
  ): Promise<SaveOutcome> {
    this.saves.push({
      path,
      baseRevision,
      content,
      ...(files.length > 0 ? { files } : {}),
      ...(mergedWith !== undefined ? { mergedWith } : {}),
    });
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

  /** SUC-14: the draft entries a Git-mode backend lists. */
  draftList: ListedDraft[] = [];
  /** SUC-14: set to make the list request fail. */
  draftsFailure: Extract<DraftsOutcome, { ok: false }>["reason"] | null = null;
  /** SUC-15: each discard request. */
  discards: { path: string; revision: string }[] = [];
  /** SUC-15: set to make the next discards fail. */
  discardFailure: Extract<DiscardOutcome, { ok: false }>["reason"] | null = null;
  /** SUC-16: each publish request. */
  publishes: { paths: string[]; message: string; branch?: string }[] = [];
  /** SUC-16: the answers of the next publishes; without one, the drafts are published and adopted. */
  publishResults: PublishOutcome[] = [];
  /** SUC-16: runs before a publish answers, e.g. to hold it open. */
  beforePublish: () => Promise<void> = () => Promise.resolve();
  /** SUC-17: each hand-over request. */
  handovers: { path: string; baseRevision: string; content: string; files: NewFile[] }[] = [];
  /** SUC-17: the answers of the next hand-overs; without one, the hand-over succeeds. */
  handoverResults: HandoverOutcome[] = [];
  /** SUC-17: runs before a hand-over answers, e.g. to hold it open. */
  beforeHandover: () => Promise<void> = () => Promise.resolve();
  /** SUC-15: the content a discarded document returns to (the branch's version). */
  branchVersions = new Map<string, string>();

  drafts(): Promise<DraftsOutcome> {
    if (this.draftsFailure !== null) {
      return Promise.resolve({ ok: false, reason: this.draftsFailure });
    }
    return Promise.resolve({ ok: true, drafts: this.draftList.map((d) => ({ ...d })) });
  }

  async publish(
    paths: readonly string[],
    message: string,
    branch?: string,
  ): Promise<PublishOutcome> {
    this.publishes.push(
      branch === undefined
        ? { paths: [...paths], message }
        : { paths: [...paths], message, branch },
    );
    await this.beforePublish();
    const result = this.publishResults.shift();
    if (result !== undefined) return result;
    // The chosen documents and the pictures they refer to leave the list (BR-81).
    const chosen = this.draftList.filter((d) => paths.includes(d.path));
    const pictures = new Set(chosen.flatMap((d) => d.pictures));
    this.draftList = this.draftList.filter((d) => !paths.includes(d.path) && !pictures.has(d.path));
    for (const path of paths) this.draftMarks.delete(path);
    return {
      kind: "published",
      commit: `c${this.publishes.length}`,
      branch: "main",
      adopted: true,
    };
  }

  async handover(
    path: string,
    baseRevision: string,
    content: string,
    files: readonly NewFile[] = [],
  ): Promise<HandoverOutcome> {
    this.handovers.push({ path, baseRevision, content, files: [...files] });
    await this.beforeHandover();
    return this.handoverResults.shift() ?? {
      kind: "handed-over",
      branch: `asciidoc-editor/handover/2026-12-19-index`,
      commit: "abcdef1234567890",
      parentFound: true,
      remote: "git.example/team/docs.git",
    };
  }

  discard(path: string, revision: string): Promise<DiscardOutcome> {
    this.discards.push({ path, revision });
    if (this.discardFailure !== null) {
      return Promise.resolve({ ok: false, reason: this.discardFailure });
    }
    const entry = this.draftList.find((d) => d.path === path && d.revision === revision);
    if (entry === undefined) return Promise.resolve({ ok: false, reason: "stale" });
    this.draftList = this.draftList.filter((d) => d !== entry);
    this.draftMarks.delete(path);
    const restored = entry.kind === "document" && entry.state === "saved";
    if (restored) {
      const branch = this.branchVersions.get(path);
      if (branch === undefined) this.files.delete(path);
      else this.files.set(path, branch);
    }
    if (entry.kind === "picture" && entry.state === "saved") this.images.delete(path);
    return Promise.resolve({ ok: true, restored });
  }
}
