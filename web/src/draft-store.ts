/**
 * DraftStore port (REQ-021 to REQ-024, decision ARCH-01): unsaved text kept in the browser,
 * per project and path, with the revision it is based on.
 */
export interface Draft {
  baseRevision: string;
  content: string;
}

export interface DraftStore {
  load(project: string, path: string): Draft | null;
  save(project: string, path: string, draft: Draft): void;
  delete(project: string, path: string): void;
}

const PREFIX = "asciidoc-wysiwyg.draft.v1:";

/** Browser adapter. Storage that is full or blocked loses the draft, never the open text. */
export class LocalStorageDraftStore implements DraftStore {
  constructor(private readonly storage: Storage) {}

  load(project: string, path: string): Draft | null {
    try {
      const raw = this.storage.getItem(key(project, path));
      if (raw === null) return null;
      const draft = JSON.parse(raw);
      return typeof draft?.baseRevision === "string" && typeof draft?.content === "string"
        ? { baseRevision: draft.baseRevision, content: draft.content }
        : null;
    } catch {
      return null;
    }
  }

  save(project: string, path: string, draft: Draft): void {
    try {
      this.storage.setItem(key(project, path), JSON.stringify(draft));
    } catch {
      // Quota exceeded or storage disabled: the text stays in the editor.
    }
  }

  delete(project: string, path: string): void {
    try {
      this.storage.removeItem(key(project, path));
    } catch {
      // nothing to delete
    }
  }
}

function key(project: string, path: string): string {
  return PREFIX + JSON.stringify([project, path]);
}
