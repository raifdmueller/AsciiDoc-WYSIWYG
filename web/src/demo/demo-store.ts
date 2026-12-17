/**
 * #56: a DocumentStore that keeps a sample project in the browser tab, for the demo on GitHub
 * Pages. It answers like the local backend (SUC-02 to SUC-04, SUC-06) without Git: a save
 * against an older revision is a conflict that carries the latest version (REQ-078).
 */
import type {
  Connection,
  DocumentStore,
  ListOutcome,
  LoadOutcome,
  SaveOutcome,
} from "../document-store.ts";
import { sha256Revision } from "../model/merge.ts";

/** A paragraph a colleague appends, to show the merge on save (SUC-08). */
export const COLLEAGUE_PARAGRAPH = "A colleague added this paragraph while you were editing.";

export class DemoStore implements DocumentStore {
  private readonly files: Map<string, string>;

  constructor(files: Readonly<Record<string, string>>, private readonly projectName = "demo") {
    this.files = new Map(Object.entries(files));
  }

  connect(): Promise<Connection> {
    return Promise.resolve({ ok: true, projectName: this.projectName, mode: "wiki" });
  }

  async load(path: string): Promise<LoadOutcome> {
    const content = this.files.get(path);
    if (content === undefined) return { ok: false, reason: "not-found" };
    return { ok: true, document: { path, content, revision: await sha256Revision(content) } };
  }

  async save(path: string, baseRevision: string, content: string): Promise<SaveOutcome> {
    const current = this.files.get(path);
    if (current === undefined) return { ok: false, reason: "not-found" };
    const revision = await sha256Revision(current);
    if (revision !== baseRevision) {
      return { ok: false, reason: "conflict", latest: { content: current, revision } };
    }
    this.files.set(path, content);
    return { ok: true, revision: await sha256Revision(content) };
  }

  list(): Promise<ListOutcome> {
    return Promise.resolve({ ok: true, paths: [...this.files.keys()].sort(), truncated: false });
  }

  /** Appends a paragraph as someone else would; false if the document does not exist. */
  changeAsColleague(path: string): Promise<boolean> {
    const current = this.files.get(path);
    if (current === undefined) return Promise.resolve(false);
    const end = current.endsWith("\n") ? "" : "\n";
    this.files.set(path, `${current}${end}\n${COLLEAGUE_PARAGRAPH}\n`);
    return Promise.resolve(true);
  }
}
