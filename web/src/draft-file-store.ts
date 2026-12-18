/**
 * DraftFileStore port (REQ-112, D-R2-6): the new files of an unsaved document, kept in the browser
 * next to its text draft, per project and path. Asynchronous, because the files can be large.
 */
import type { NewFile } from "./document-store.ts";

/** At most 20 MiB of new files per document (REQ-111, REQ-112). */
export const MAX_DRAFT_FILE_BYTES = 20 * 1024 * 1024;

export interface DraftFileStore {
  /** Replaces the files of the document; false if they were not stored (BR-30: M-20). */
  put(project: string, path: string, files: readonly NewFile[]): Promise<boolean>;
  /** The stored files, or null if there are none or they cannot be read. */
  get(project: string, path: string): Promise<NewFile[] | null>;
  delete(project: string, path: string): Promise<void>;
}

/** A browser without IndexedDB keeps no files: every put fails, so the writer sees M-20. */
export const NO_FILE_DRAFTS: DraftFileStore = {
  put: (_project, _path, files) => Promise.resolve(files.length === 0),
  get: () => Promise.resolve(null),
  delete: () => Promise.resolve(),
};

export function draftBytes(files: readonly NewFile[]): number {
  return files.reduce((sum, f) => sum + f.bytes.length, 0);
}

const DATABASE = "asciidoc-wysiwyg-drafts";
const STORE = "files";

/** Browser adapter. A full, blocked or broken database loses the file draft, never the open text. */
export class IndexedDbDraftFileStore implements DraftFileStore {
  private database: Promise<IDBDatabase> | null = null;

  constructor(private readonly factory: IDBFactory) {}

  async put(project: string, path: string, files: readonly NewFile[]): Promise<boolean> {
    if (draftBytes(files) > MAX_DRAFT_FILE_BYTES) return false;
    // Copies: the caller may change its arrays while the write runs.
    const value = files.map((f) => ({ path: f.path, bytes: f.bytes.slice() }));
    return await this.run("readwrite", (store) => store.put(value, key(project, path))) !== null;
  }

  async get(project: string, path: string): Promise<NewFile[] | null> {
    const value = await this.run("readonly", (store) => store.get(key(project, path)));
    if (!Array.isArray(value)) return null;
    const files: NewFile[] = [];
    for (const item of value) {
      if (typeof item?.path !== "string" || !(item.bytes instanceof Uint8Array)) return null;
      files.push({ path: item.path, bytes: item.bytes });
    }
    return files;
  }

  async delete(project: string, path: string): Promise<void> {
    await this.run("readwrite", (store) => store.delete(key(project, path)));
  }

  /** The request's result once its transaction committed, or null on any failure. */
  private async run(
    mode: IDBTransactionMode,
    request: (store: IDBObjectStore) => IDBRequest,
  ): Promise<unknown> {
    try {
      const db = await this.open();
      return await new Promise((resolve) => {
        const transaction = db.transaction(STORE, mode);
        const req = request(transaction.objectStore(STORE));
        let result: unknown = null;
        req.onsuccess = () => result = req.result ?? undefined;
        transaction.oncomplete = () => resolve(result);
        transaction.onerror = () => resolve(null);
        transaction.onabort = () => resolve(null);
      });
    } catch {
      return null;
    }
  }

  private open(): Promise<IDBDatabase> {
    this.database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = this.factory.open(DATABASE, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error("blocked"));
    }).catch((e) => {
      this.database = null; // A later call tries again.
      throw e;
    });
    return this.database;
  }
}

function key(project: string, path: string): string {
  return JSON.stringify([project, path]);
}
