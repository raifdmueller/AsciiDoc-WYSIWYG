// In-memory DraftFileStore for Session tests (Chicago style); `refusing` plays a full or blocked database.
import type { NewFile } from "../src/document-store.ts";
import { draftBytes, type DraftFileStore, MAX_DRAFT_FILE_BYTES } from "../src/draft-file-store.ts";

export class MemoryDraftFiles implements DraftFileStore {
  files = new Map<string, NewFile[]>();
  refusing = false;
  /** Resolves when the test lets a running put finish. */
  gate: Promise<void> = Promise.resolve();
  puts = 0;

  async put(project: string, path: string, files: readonly NewFile[]) {
    this.puts++;
    await this.gate;
    if (this.refusing || draftBytes(files) > MAX_DRAFT_FILE_BYTES) return false;
    this.files.set(JSON.stringify([project, path]), files.map((f) => ({ ...f })));
    return true;
  }
  get(project: string, path: string) {
    return Promise.resolve(this.files.get(JSON.stringify([project, path])) ?? null);
  }
  delete(project: string, path: string) {
    this.files.delete(JSON.stringify([project, path]));
    return Promise.resolve();
  }
}
