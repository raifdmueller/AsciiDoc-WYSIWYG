/**
 * A draft is one unit (ATAM A-11 of the R1 review, #52): the document text, its base revision and
 * its new files are stored, restored and deleted together, over the DraftStore (text) and the
 * DraftFileStore (files) ports (REQ-021 to REQ-024, REQ-112, BR-30).
 *
 * The text draft lists its files by path and size. Files are written before the text that lists
 * them and deleted after it, so a text draft never names files that were not stored. Without
 * files, and with no write running, the text is stored and deleted at once, as before R2.
 */
import type { NewFile } from "./document-store.ts";
import type { DraftFileStore } from "./draft-file-store.ts";
import type { Draft, DraftStore } from "./draft-store.ts";

export interface DocumentDraft {
  baseRevision: string;
  content: string;
  files: readonly NewFile[];
}

export class Drafts {
  /** Writes that touch the file store run one after another, in call order. */
  private queue: Promise<unknown> = Promise.resolve();
  private running = 0;
  /** Drafts stored with files by this tab, whose file draft a later text-only draft replaces. */
  private readonly withFiles = new Set<string>();

  constructor(private readonly text: DraftStore, private readonly files: DraftFileStore) {}

  /** The text part, with the list of its files, at once (REQ-022 offers it before files are read). */
  peek(project: string, path: string): Draft | null {
    return this.text.load(project, path);
  }

  /** REQ-068. */
  drafted(project: string): Set<string> {
    return this.text.drafted(project);
  }

  /** The files `draft` lists, as stored; a file that is missing or changed is left out. */
  async filesOf(project: string, path: string, draft: Draft): Promise<NewFile[]> {
    const listed = draft.files ?? [];
    if (listed.length === 0) return [];
    await this.settled();
    const stored = await this.files.get(project, path) ?? [];
    return listed.flatMap((entry) => {
      const file = stored.find((f) => f.path === entry.path && f.bytes.length === entry.size);
      return file === undefined ? [] : [file];
    });
  }

  /** Stores the whole unit; false if any part was not stored (BR-30: M-20). */
  store(project: string, path: string, draft: DocumentDraft): Promise<boolean> {
    const text: Draft = { baseRevision: draft.baseRevision, content: draft.content };
    const id = key(project, path);
    if (draft.files.length === 0) {
      const replaced = this.withFiles.delete(id);
      const stored = this.inOrder(() => this.text.save(project, path, text));
      // Fagan F-04: the earlier draft's files go only once the text that replaces it is stored;
      // a refused text leaves the earlier draft whole.
      if (replaced) {
        this.enqueue(async () => {
          if (await stored) await this.files.delete(project, path);
          else this.withFiles.add(id);
        });
      }
      return stored;
    }
    text.files = draft.files.map((f) => ({ path: f.path, size: f.bytes.length }));
    // Marked now, not after the write: a text-only draft queued behind it must delete these files.
    this.withFiles.add(id);
    return this.enqueue(async () => {
      if (!await this.files.put(project, path, draft.files)) return false;
      return this.text.save(project, path, text);
    });
  }

  /** REQ-024, REQ-112: deletes the text at once (or after running writes), then the files. */
  delete(project: string, path: string): void {
    this.withFiles.delete(key(project, path));
    void this.inOrder(() => this.text.delete(project, path));
    this.enqueue(() => this.files.delete(project, path));
  }

  /** Resolves when every write started so far has ended; a switch waits for it (BR-30). */
  async settled(): Promise<void> {
    while (this.running > 0) await this.queue;
  }

  /** Runs `task` now if nothing is running, else after the running writes. */
  private inOrder<T>(task: () => T): Promise<T> {
    if (this.running === 0) return Promise.resolve(task());
    return this.enqueue(task);
  }

  private enqueue<T>(task: () => T | Promise<T>): Promise<T> {
    this.running++;
    const result = this.queue.then(task).finally(() => this.running--);
    this.queue = result.catch(() => {});
    return result;
  }
}

function key(project: string, path: string): string {
  return JSON.stringify([project, path]);
}
