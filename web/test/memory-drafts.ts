// In-memory DraftStore for Session tests (Chicago style); `refusing` plays a full or blocked storage.
import type { Draft, DraftStore } from "../src/draft-store.ts";

export class MemoryDrafts implements DraftStore {
  drafts = new Map<string, Draft>();
  refusing = false;
  load(project: string, path: string) {
    return this.drafts.get(JSON.stringify([project, path])) ?? null;
  }
  save(project: string, path: string, draft: Draft) {
    if (this.refusing) return false;
    this.drafts.set(JSON.stringify([project, path]), draft);
    return true;
  }
  delete(project: string, path: string) {
    this.drafts.delete(JSON.stringify([project, path]));
  }
  drafted(project: string) {
    const paths = new Set<string>();
    for (const key of this.drafts.keys()) {
      const [p, path] = JSON.parse(key);
      if (p === project) paths.add(path);
    }
    return paths;
  }
}
