/**
 * UnsavedChangesPort (REQ-021 to REQ-024, REQ-112, BR-79, decision ARCH-01): the writer's unsaved
 * changes kept in the browser, per project and path: the text, the revision and text it started
 * from, and its new files. Asynchronous, because IndexedDB is; text and files are written in one
 * transaction (#83). The glossary keeps "draft" for Git mode (ADR-014 *Names*).
 */
import type { NewFile } from "./document-store.ts";

export interface UnsavedChanges {
  baseRevision: string;
  content: string;
  /** BR-53: the text of `baseRevision`; absent in drafts kept before R3 (BR-127). */
  baseText?: string;
  /** REQ-112: the new files the draft keeps; absent when it keeps none. */
  files?: UnsavedFileEntry[];
}

export interface UnsavedFileEntry {
  path: string;
  size: number;
}

export interface UnsavedChangesPort {
  /** REQ-068: the project's drafts by path, without file bytes; empty if they cannot be read. */
  all(project: string): Promise<Map<string, UnsavedChanges>>;
  /** The stored files of the draft, or null if there are none or they cannot be read. */
  loadFiles(project: string, path: string): Promise<NewFile[] | null>;
  /** Replaces text and files at once; false if neither was stored (BR-30, BR-128: M-20). */
  put(
    project: string,
    path: string,
    draft: UnsavedChanges,
    files: readonly NewFile[],
  ): Promise<boolean>;
  delete(project: string, path: string): Promise<void>;
}

/** At most 20 MiB of new files per document (REQ-111, REQ-112). */
export const MAX_UNSAVED_FILE_BYTES = 20 * 1024 * 1024;

/** A browser without IndexedDB keeps no drafts: every put fails, so the writer sees M-20. */
export const NO_UNSAVED_CHANGES: UnsavedChangesPort = {
  all: () => Promise.resolve(new Map()),
  loadFiles: () => Promise.resolve(null),
  put: () => Promise.resolve(false),
  delete: () => Promise.resolve(),
};

export function fileBytes(files: readonly NewFile[]): number {
  return files.reduce((sum, f) => sum + f.bytes.length, 0);
}

/** The draft as stored, or null if its shape cannot be trusted (it is never offered half). */
export function readUnsavedChanges(value: unknown): UnsavedChanges | null {
  const v = value as Record<string, unknown> | null;
  if (typeof v?.baseRevision !== "string" || typeof v?.content !== "string") return null;
  const draft: UnsavedChanges = { baseRevision: v.baseRevision, content: v.content };
  if (v.baseText !== undefined) {
    if (typeof v.baseText !== "string") return null;
    draft.baseText = v.baseText;
  }
  if (v.files !== undefined) {
    if (!Array.isArray(v.files) || !v.files.every(isEntry)) return null;
    draft.files = v.files.map((f: UnsavedFileEntry) => ({ path: f.path, size: f.size }));
  }
  return draft;
}

function isEntry(entry: unknown): entry is UnsavedFileEntry {
  const e = entry as UnsavedFileEntry | null;
  return typeof e?.path === "string" && Number.isSafeInteger(e.size) && e.size >= 0;
}

/** Where R0 to R2 kept the text of a draft (localStorage); R3 moves it into IndexedDB. */
export const LEGACY_PREFIX = "asciidoc-wysiwyg.draft.v1:";

interface LegacyUnsavedChanges {
  storageKey: string;
  key: string;
  draft: UnsavedChanges | null;
}

/** The drafts R0 to R2 left in localStorage; a broken one has draft null and is only removed. */
export function legacyUnsavedChanges(storage: Storage): LegacyUnsavedChanges[] {
  const found: LegacyUnsavedChanges[] = [];
  try {
    for (let i = 0; i < storage.length; i++) {
      const name = storage.key(i);
      if (name === null || !name.startsWith(LEGACY_PREFIX)) continue;
      const parts = parseKey(name.slice(LEGACY_PREFIX.length));
      if (parts === null) continue;
      let draft: UnsavedChanges | null = null;
      try {
        draft = readUnsavedChanges(JSON.parse(storage.getItem(name) ?? "null"));
        // A legacy draft never carries a base text (BR-127), whatever the stored value says.
        if (draft !== null) delete draft.baseText;
      } catch {
        draft = null;
      }
      found.push({ storageKey: name, key: key(parts[0], parts[1]), draft });
    }
  } catch {
    // Storage disabled: nothing to move.
  }
  return found;
}

const DATABASE = "asciidoc-wysiwyg-drafts";
/** Version 1 (R2) held the files only; version 2 (R3, #83) adds the texts. */
const VERSION = 2;
const TEXTS = "texts";
const FILES = "files";

/**
 * Browser adapter. A full, blocked or broken database loses the draft, never the open text.
 * `legacy`: the localStorage of R0 to R2, whose drafts move in when the database is upgraded.
 */
export class IndexedDbUnsavedChanges implements UnsavedChangesPort {
  private database: Promise<IDBDatabase> | null = null;

  constructor(private readonly factory: IDBFactory, private readonly legacy?: Storage) {}

  async all(project: string): Promise<Map<string, UnsavedChanges>> {
    const drafts = new Map<string, UnsavedChanges>();
    await this.run([TEXTS], "readonly", (tx) => {
      const req = tx.objectStore(TEXTS).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor === null) return;
        const parts = parseKey(String(cursor.key));
        const draft = readUnsavedChanges(cursor.value);
        if (parts !== null && parts[0] === project && draft !== null) drafts.set(parts[1], draft);
        cursor.continue();
      };
    });
    return drafts;
  }

  async loadFiles(project: string, path: string): Promise<NewFile[] | null> {
    let value: unknown = null;
    const read = await this.run([FILES], "readonly", (tx) => {
      const req = tx.objectStore(FILES).get(key(project, path));
      req.onsuccess = () => value = req.result;
    });
    if (!read || !Array.isArray(value)) return null;
    const files: NewFile[] = [];
    for (const item of value) {
      if (typeof item?.path !== "string" || !(item.bytes instanceof Uint8Array)) return null;
      files.push({ path: item.path, bytes: item.bytes });
    }
    return files;
  }

  async put(
    project: string,
    path: string,
    draft: UnsavedChanges,
    files: readonly NewFile[],
  ): Promise<boolean> {
    if (fileBytes(files) > MAX_UNSAVED_FILE_BYTES) return false;
    const id = key(project, path);
    // Copies: the caller may change its arrays while the write runs.
    const text: UnsavedChanges = { ...draft };
    if (files.length > 0) text.files = files.map((f) => ({ path: f.path, size: f.bytes.length }));
    else delete text.files;
    const value = files.map((f) => ({ path: f.path, bytes: f.bytes.slice() }));
    return await this.run([TEXTS, FILES], "readwrite", (tx) => {
      tx.objectStore(TEXTS).put(text, id);
      if (value.length > 0) tx.objectStore(FILES).put(value, id);
      else tx.objectStore(FILES).delete(id);
    });
  }

  async delete(project: string, path: string): Promise<void> {
    const id = key(project, path);
    await this.run([TEXTS, FILES], "readwrite", (tx) => {
      tx.objectStore(TEXTS).delete(id);
      tx.objectStore(FILES).delete(id);
    });
  }

  /** True once the transaction committed; false on any failure, a full quota included. */
  private async run(
    stores: string[],
    mode: IDBTransactionMode,
    work: (tx: IDBTransaction) => void,
  ): Promise<boolean> {
    try {
      const db = await this.open();
      return await new Promise<boolean>((resolve) => {
        const tx = db.transaction(stores, mode);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
        try {
          work(tx);
        } catch {
          tx.abort();
        }
      });
    } catch {
      return false;
    }
  }

  private open(): Promise<IDBDatabase> {
    this.database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = this.factory.open(DATABASE, VERSION);
      let moved: string[] = [];
      req.onupgradeneeded = (event) => {
        const db = req.result;
        if (!db.objectStoreNames.contains(FILES)) db.createObjectStore(FILES);
        if (event.oldVersion < 2) {
          const texts = db.createObjectStore(TEXTS);
          moved = this.moveLegacy(texts);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        // A newer editor in another tab may upgrade the database: this tab lets it.
        db.onversionchange = () => db.close();
        // The upgrade committed: the moved drafts now live in IndexedDB only.
        for (const name of moved) {
          try {
            this.legacy?.removeItem(name);
          } catch {
            // Storage disabled: the old copy stays, unread.
          }
        }
        resolve(db);
      };
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error("blocked"));
    }).catch((e) => {
      this.database = null; // A later call tries again.
      throw e;
    });
    return this.database;
  }

  /** Puts the R0 to R2 drafts into the upgrade's transaction; returns their localStorage keys. */
  private moveLegacy(texts: IDBObjectStore): string[] {
    if (this.legacy === undefined) return [];
    const found = legacyUnsavedChanges(this.legacy);
    for (const { key, draft } of found) if (draft !== null) texts.put(draft, key);
    return found.map((f) => f.storageKey);
  }
}

function parseKey(text: string): [string, string] | null {
  try {
    const parts = JSON.parse(text);
    return Array.isArray(parts) && parts.length === 2 && typeof parts[0] === "string" &&
        typeof parts[1] === "string"
      ? [parts[0], parts[1]]
      : null;
  } catch {
    return null;
  }
}

function key(project: string, path: string): string {
  return JSON.stringify([project, path]);
}
