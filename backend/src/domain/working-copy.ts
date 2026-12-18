/** Port owned by the domain (arc42 chapter 5); the Working Copy Adapter implements it. */

export type NotReadyReason =
  | "not-a-working-copy"
  | "not-top-level"
  | "no-upstream"
  | "unshared-commits"
  | "unsafe-configuration";

export type Readiness =
  | { ready: true; root: string; name: string }
  /** `detail` names what is wrong, for example the first unsafe configuration key. */
  | { ready: false; reason: NotReadyReason; detail?: string };

export type DocumentFile =
  | { kind: "found"; bytes: Uint8Array<ArrayBuffer> }
  | { kind: "not-found" }
  | { kind: "too-large" };

export interface WorkingCopy {
  /** SUC-01 steps 2 and 3, without network access. */
  readiness(): Promise<Readiness>;
  /** SUC-06: the paths of the files Git tracks, relative to the project, as raw bytes (`git ls-files -z`). */
  listDocuments(): Promise<Uint8Array[]>;
  /** VR-04: does a syntactically valid path name a regular file inside the project, outside `.git`? */
  resolveDocument(path: string): Promise<"found" | "not-found">;
  /** Reads the resolved real file (VR-04); files above `maxBytes` are not read (VR-05). */
  readDocument(path: string, maxBytes: number): Promise<DocumentFile>;
  /**
   * SUC-10: reads an image file as `readDocument` reads a document: its real path keeps an image
   * extension, and the opened file must be a regular file; at most `maxBytes` and one byte are read.
   */
  readImage(path: string, maxBytes: number): Promise<DocumentFile>;
  /** VR-04 for an image: its real path is a regular file inside the project with an image extension. */
  resolveImage(path: string): Promise<"found" | "not-found">;
  /** D-R2-9: the file is tracked by Git, or untracked and not ignored. */
  isVisible(path: string): Promise<boolean>;
}

/** Save workflow (SUC-04): the operations the Document Service needs; paths are request paths. */
export type DocumentStatus = "clean" | "modified" | "untracked";
export type FetchResult = "fetched" | "unreachable";
export interface Incoming {
  commits: number;
  touchesDocument: boolean;
}
/**
 * ADR-012: `commit` is the new commit, built off the working tree; `parent` the commit the branch
 * pointed to when it was built.
 */
export type PrepareResult =
  | { kind: "prepared"; commit: string; parent: string }
  | { kind: "no-identity" }
  | { kind: "signing-failed" }
  | { kind: "not-found" };
export type PushResult = "accepted" | "outdated" | "rejected" | "unreachable";
/** State before writing, for the restore of BR-08. */
export interface Snapshot {
  head: string;
}

/** SPEC-10/R-06, decision 2026-12-16: network Git calls give up after 30 seconds. */
export const NETWORK_TIMEOUT_MS = 30_000;

/** An unexpected Git failure; `detail` is safe to log (credentials redacted, no contents). */
export class WorkingCopyFailure extends Error {
  constructor(readonly detail: string) {
    super(detail);
  }
}

export interface SavingWorkingCopy extends WorkingCopy {
  /** SPEC-21: untracked or changed documents block a save (BR-11); a missing one is untracked. */
  documentStatus(path: string): Promise<DocumentStatus>;
  hasUnsharedCommits(): Promise<boolean>;
  fetch(): Promise<FetchResult>;
  /** Commits on the remote branch that the local branch lacks, and whether any changes the document. */
  incoming(path: string): Promise<Incoming>;
  fastForward(): Promise<boolean>;
  snapshot(): Promise<Snapshot>;
  /**
   * SUC-11 prepare, ADR-012: builds one commit with the document's new bytes on top of the branch,
   * without touching the working tree, the index or the branch (BR-42). Identity, message encoding
   * and signing as `git commit` (REQ-130). SEC-09: resolves the path again first.
   */
  prepareCommit(path: string, bytes: Uint8Array, message: string): Promise<PrepareResult>;
  /** Pushes exactly this commit to the upstream branch (Fagan F-02: never whatever HEAD is by then). */
  push(commit: string): Promise<PushResult>;
  /**
   * SUC-11 adopt, after the remote accepted `commit`: only if the document still holds `before` and
   * the branch still points at `parent`, moves the branch to `commit` and writes `after` with its
   * index entry. False if it found anything else; it then leaves what it found untouched. A step
   * that fails after the branch moved is undone (the only restore left, ADR-012).
   */
  adopt(
    path: string,
    commit: string,
    parent: string,
    before: Uint8Array,
    after: Uint8Array,
  ): Promise<boolean>;
}
