// In-memory UnsavedChangesPort for Session tests (Chicago style). `refusing` plays a full or blocked
// database; `gate` holds puts until the test opens it. Without a gate a put is stored at once.
import type { NewFile } from "../src/document-store.ts";
import {
  fileBytes,
  MAX_UNSAVED_FILE_BYTES,
  type UnsavedChanges,
  type UnsavedChangesPort,
} from "../src/unsaved-changes-port.ts";

export class MemoryUnsavedChanges implements UnsavedChangesPort {
  drafts = new Map<string, UnsavedChanges>();
  files = new Map<string, NewFile[]>();
  refusing = false;
  gate: Promise<void> | null = null;
  puts = 0;

  /** The stored text of a draft, for assertions. */
  load(project: string, path: string): UnsavedChanges | null {
    return this.drafts.get(key(project, path)) ?? null;
  }

  /** Stores a draft as an earlier visit left it, for arrangements. */
  seed(project: string, path: string, draft: UnsavedChanges, files: NewFile[] = []) {
    this.drafts.set(key(project, path), draft);
    if (files.length > 0) this.files.set(key(project, path), files);
  }

  drafted(project: string): Set<string> {
    const paths = new Set<string>();
    for (const k of this.drafts.keys()) {
      const [p, path] = JSON.parse(k);
      if (p === project) paths.add(path);
    }
    return paths;
  }

  all(project: string) {
    const all = new Map<string, UnsavedChanges>();
    for (const path of this.drafted(project)) all.set(path, this.load(project, path)!);
    return Promise.resolve(all);
  }

  loadFiles(project: string, path: string) {
    return Promise.resolve(this.files.get(key(project, path)) ?? null);
  }

  async put(project: string, path: string, draft: UnsavedChanges, files: readonly NewFile[]) {
    this.puts++;
    if (this.gate !== null) await this.gate;
    if (this.refusing || fileBytes(files) > MAX_UNSAVED_FILE_BYTES) return false;
    const text: UnsavedChanges = { ...draft };
    if (files.length > 0) text.files = files.map((f) => ({ path: f.path, size: f.bytes.length }));
    else delete text.files;
    this.drafts.set(key(project, path), text);
    if (files.length > 0) this.files.set(key(project, path), files.map((f) => ({ ...f })));
    else this.files.delete(key(project, path));
    return true;
  }

  delete(project: string, path: string) {
    this.drafts.delete(key(project, path));
    this.files.delete(key(project, path));
    return Promise.resolve();
  }
}

function key(project: string, path: string) {
  return JSON.stringify([project, path]);
}
