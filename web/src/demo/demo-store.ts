/**
 * #56: a DocumentStore that keeps a sample project in the browser tab, for the demo on GitHub
 * Pages. It answers like the local backend (SUC-02 to SUC-04, SUC-06) without Git: a save
 * against an older revision is a conflict that carries the latest version (REQ-078).
 */
import type {
  Connection,
  DiscardOutcome,
  DocumentStore,
  DraftsOutcome,
  HandoverOutcome,
  ImageListOutcome,
  ImageOutcome,
  ImageType,
  ListOutcome,
  LoadOutcome,
  NewFile,
  NewFileCheck,
  PublishOutcome,
  SaveOutcome,
} from "../document-store.ts";
import { sha256Revision } from "../model/merge.ts";

/** A paragraph a colleague appends, to show the merge on save (SUC-08). */
export const COLLEAGUE_PARAGRAPH = "A colleague added this paragraph while you were editing.";

/** The demo's own pictures get their type from the extension; the backend reads the bytes (VR-19). */
const TYPES: Readonly<Record<string, ImageType>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
};

export class DemoStore implements DocumentStore {
  private readonly files: Map<string, string>;
  private readonly images = new Map<string, Uint8Array>();

  constructor(
    files: Readonly<Record<string, string>>,
    private readonly projectName = "demo",
    images: Readonly<Record<string, Uint8Array>> = {},
  ) {
    this.files = new Map(Object.entries(files));
    for (const [path, bytes] of Object.entries(images)) this.images.set(path, bytes.slice());
  }

  connect(): Promise<Connection> {
    return Promise.resolve({ ok: true, projectName: this.projectName, mode: "wiki" });
  }

  async load(path: string): Promise<LoadOutcome> {
    const content = this.files.get(path);
    if (content === undefined) return { ok: false, reason: "not-found" };
    return { ok: true, document: { path, content, revision: await sha256Revision(content) } };
  }

  async save(
    path: string,
    baseRevision: string,
    content: string,
    files: readonly NewFile[] = [],
  ): Promise<SaveOutcome> {
    const current = this.files.get(path);
    if (current === undefined) return { ok: false, reason: "not-found" };
    const revision = await sha256Revision(current);
    if (revision !== baseRevision) {
      return { ok: false, reason: "conflict", latest: { content: current, revision } };
    }
    // SUC-11: all or nothing; a taken name refuses the whole save (BR-38).
    for (const file of files) {
      if (this.taken(file.path)) return { ok: false, reason: "name-taken", path: file.path };
      if (typeOf(file.path) === null) {
        return { ok: false, reason: "invalid-file", path: file.path, file: "name" };
      }
    }
    if (new Set(files.map((f) => key(f.path))).size < files.length) {
      return { ok: false, reason: "invalid-file", file: "duplicate" };
    }
    for (const file of files) this.images.set(file.path, file.bytes.slice());
    this.files.set(path, content);
    return { ok: true, revision: await sha256Revision(content) };
  }

  list(): Promise<ListOutcome> {
    return Promise.resolve({ ok: true, paths: [...this.files.keys()].sort(), truncated: false });
  }

  listImages(): Promise<ImageListOutcome> {
    return Promise.resolve({ ok: true, paths: [...this.images.keys()].sort(), truncated: false });
  }

  readImage(path: string): Promise<ImageOutcome> {
    const bytes = this.images.get(path);
    const type = typeOf(path);
    if (bytes === undefined) return Promise.resolve({ ok: false, reason: "not-found" });
    if (type === null) return Promise.resolve({ ok: false, reason: "unsupported" });
    return Promise.resolve({ ok: true, bytes: bytes.slice(), type });
  }

  checkNewFile(path: string): Promise<NewFileCheck> {
    if (typeOf(path) === null) return Promise.resolve("invalid");
    return Promise.resolve(this.taken(path) ? "taken" : "free");
  }

  /** The demo runs in Wiki mode, which keeps no drafts in the working copy (SUC-14). */
  drafts(): Promise<DraftsOutcome> {
    return Promise.resolve({ ok: false, reason: "failed" });
  }

  /** The demo runs in Wiki mode, which keeps no drafts in the working copy (SUC-15). */
  discard(_path: string, _revision: string): Promise<DiscardOutcome> {
    return Promise.resolve({ ok: false, reason: "failed" });
  }

  /** The demo runs in Wiki mode, which publishes nothing (SUC-16). */
  publish(_paths: readonly string[], _message: string, _branch?: string): Promise<PublishOutcome> {
    return Promise.resolve({ kind: "failed" });
  }

  /** The demo has no remote, so a hand-over fails and the text stays (SUC-17, BR-91). */
  handover(
    _path: string,
    _baseRevision: string,
    _content: string,
    _files?: readonly NewFile[],
  ): Promise<HandoverOutcome> {
    return Promise.resolve({ kind: "failed" });
  }

  /** A file or folder with the same comparison key exists (VR-24, simplified for the demo). */
  private taken(path: string): boolean {
    const wanted = key(path);
    for (const existing of [...this.files.keys(), ...this.images.keys()]) {
      if (key(existing) === wanted || key(existing).startsWith(`${wanted}/`)) return true;
    }
    return false;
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

function typeOf(path: string): ImageType | null {
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return Object.hasOwn(TYPES, extension) ? TYPES[extension] : null;
}

function key(path: string): string {
  return path.normalize("NFC").toLowerCase();
}
