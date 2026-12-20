/**
 * The Unsaved Changes Store (chapter 5; ADR-014 *Names*): the writer's unsaved changes of a document
 * are one unit (ATAM A-11 of the R1 review, #52). Text, base revision, base text and new files are
 * stored, restored and deleted together, in one write of the UnsavedChangesPort (REQ-021 to
 * REQ-024, REQ-112, BR-30, BR-79). "Draft" names the Git-mode draft only.
 *
 * The port is asynchronous (IndexedDB, #83); the Session asks synchronously whether a document has
 * unsaved changes. So `open` reads the project's unsaved changes into memory once, and every write
 * that commits updates that copy. Writes run one after another, in call order; a delete takes
 * effect in memory at once, and a write that was running when it came does not bring them back.
 */
import type { NewFile } from "./document-store.ts";
import type { UnsavedChanges, UnsavedChangesPort } from "./unsaved-changes-port.ts";

export interface UnsavedDocument {
  baseRevision: string;
  content: string;
  /** BR-53: the text of `baseRevision`, so the draft can be merged with a newer version. */
  baseText?: string;
  files: readonly NewFile[];
}

/** BR-79: at most 25 MiB of unsaved changes per project, texts and files together. */
export const MAX_PROJECT_UNSAVED_BYTES = 25 * 1024 * 1024;

interface Kept {
  draft: UnsavedChanges;
  bytes: number;
}

export class UnsavedChangesStore {
  private queue: Promise<unknown> = Promise.resolve();
  private running = 0;
  /** The committed drafts of the opened projects, by key [project, path]. */
  private readonly memory = new Map<string, Kept>();
  private readonly opened = new Map<string, Promise<void>>();
  /** Keys written or deleted by this tab: what `open` reads later does not replace them. */
  private readonly touched = new Set<string>();
  /** Deletes per key; a write that commits after a later delete is not remembered. */
  private readonly deletes = new Map<string, number>();

  constructor(private readonly port: UnsavedChangesPort) {}

  /** Reads the project's drafts into memory, once per project. */
  open(project: string): Promise<void> {
    let opening = this.opened.get(project);
    if (opening === undefined) {
      opening = this.port.all(project).then((all) => {
        for (const [path, draft] of all) {
          const id = key(project, path);
          if (!this.touched.has(id)) this.memory.set(id, { draft, bytes: size(draft) });
        }
      }, () => {});
      this.opened.set(project, opening);
    }
    return opening;
  }

  /** The text part, with the list of its files, at once (REQ-022 offers it before files are read). */
  peek(project: string, path: string): UnsavedChanges | null {
    return this.memory.get(key(project, path))?.draft ?? null;
  }

  /** REQ-068. */
  drafted(project: string): Set<string> {
    const paths = new Set<string>();
    for (const id of this.memory.keys()) {
      const [p, path] = JSON.parse(id);
      if (p === project) paths.add(path);
    }
    return paths;
  }

  /** The files `draft` lists, as stored; a file that is missing or changed is left out. */
  async filesOf(project: string, path: string, draft: UnsavedChanges): Promise<NewFile[]> {
    const listed = draft.files ?? [];
    if (listed.length === 0) return [];
    await this.settled();
    const stored = await this.port.loadFiles(project, path) ?? [];
    return listed.flatMap((entry) => {
      const file = stored.find((f) => f.path === entry.path && f.bytes.length === entry.size);
      return file === undefined ? [] : [file];
    });
  }

  /**
   * Stores the whole unit; false if it was not stored (BR-30, BR-128: M-20), also when it would
   * take the project's drafts above 25 MiB (BR-79). A refused write keeps the earlier unit.
   */
  store(project: string, path: string, draft: UnsavedDocument): Promise<boolean> {
    const id = key(project, path);
    this.touched.add(id);
    const deletes = this.deletes.get(id) ?? 0;
    const text: UnsavedChanges = { baseRevision: draft.baseRevision, content: draft.content };
    if (draft.baseText !== undefined) text.baseText = draft.baseText;
    if (draft.files.length > 0) {
      text.files = draft.files.map((f) => ({ path: f.path, size: f.bytes.length }));
    }
    const bytes = size(text);
    return this.inOrder(async () => {
      if (this.projectBytes(project, id) + bytes > MAX_PROJECT_UNSAVED_BYTES) return false;
      if (!await this.port.put(project, path, text, draft.files)) return false;
      if ((this.deletes.get(id) ?? 0) === deletes) this.memory.set(id, { draft: text, bytes });
      return true;
    });
  }

  /** REQ-024, REQ-112: the draft is gone for this tab at once, and from the store after running writes. */
  delete(project: string, path: string): void {
    const id = key(project, path);
    this.touched.add(id);
    this.deletes.set(id, (this.deletes.get(id) ?? 0) + 1);
    this.memory.delete(id);
    void this.inOrder(() => this.port.delete(project, path));
  }

  /** Resolves when every write started so far has ended; a switch waits for it (BR-30). */
  async settled(): Promise<void> {
    while (this.running > 0) await this.queue;
  }

  /** The bytes the project's other drafts take. */
  private projectBytes(project: string, except: string): number {
    let sum = 0;
    for (const [id, kept] of this.memory) {
      if (id !== except && JSON.parse(id)[0] === project) sum += kept.bytes;
    }
    return sum;
  }

  /**
   * Starts `task` now if no write is running, else after the running writes. Started now, its
   * first step runs before this returns: a store that answers at once is written at once (REQ-021).
   */
  private inOrder<T>(task: () => Promise<T>): Promise<T> {
    const idle = this.running === 0;
    this.running++;
    const started = idle ? (async () => await task())() : this.queue.then(task);
    const result = started.finally(() => this.running--);
    this.queue = result.catch(() => {});
    return result;
  }
}

const encoder = new TextEncoder();

/** The stored size of unsaved changes: their texts in UTF-8 and their files. */
function size(draft: UnsavedChanges): number {
  const files = (draft.files ?? []).reduce((sum, f) => sum + f.size, 0);
  return encoder.encode(draft.content).length + encoder.encode(draft.baseText ?? "").length +
    files;
}

function key(project: string, path: string): string {
  return JSON.stringify([project, path]);
}
