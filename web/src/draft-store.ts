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
  /** REQ-069, BR-30: false if the browser did not store the draft. */
  save(project: string, path: string, draft: Draft): boolean;
  delete(project: string, path: string): void;
  /** REQ-068: the paths of the project that have a draft. */
  drafted(project: string): Set<string>;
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

  save(project: string, path: string, draft: Draft): boolean {
    try {
      this.storage.setItem(key(project, path), JSON.stringify(draft));
      return true;
    } catch {
      // Quota exceeded or storage disabled: the text stays in the editor.
      return false;
    }
  }

  delete(project: string, path: string): void {
    try {
      this.storage.removeItem(key(project, path));
    } catch {
      // nothing to delete
    }
  }

  drafted(project: string): Set<string> {
    const paths = new Set<string>();
    try {
      for (let i = 0; i < this.storage.length; i++) {
        const name = this.storage.key(i);
        if (name === null || !name.startsWith(PREFIX)) continue;
        const parts = parseKey(name.slice(PREFIX.length));
        if (parts !== null && parts[0] === project) paths.add(parts[1]);
      }
    } catch {
      // Storage disabled: no marks.
    }
    return paths;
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
  return PREFIX + JSON.stringify([project, path]);
}
