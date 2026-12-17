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
}

/** Save workflow (SUC-04): the operations the Document Service needs; paths are request paths. */
export type DocumentStatus = "clean" | "modified" | "untracked";
export type FetchResult = "fetched" | "unreachable";
export interface Incoming {
  commits: number;
  touchesDocument: boolean;
}
/** `commit` is the new commit, `parent` the commit the branch pointed to before it. */
export type CommitResult =
  | { kind: "committed"; commit: string; parent: string }
  | { kind: "no-identity" }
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
  /** SEC-09: resolves the path again right before writing; commits only this file (BR-07, REQ-039). */
  writeAndCommit(path: string, bytes: Uint8Array, message: string): Promise<CommitResult>;
  /** Pushes exactly this commit to the upstream branch (Fagan F-02: never whatever HEAD is by then). */
  push(commit: string): Promise<PushResult>;
  /**
   * ARCH-08, BR-08: undoes a save. With `commit`, moves the branch back to `to` only if it still
   * points at `commit`, and throws otherwise (Fagan F-02: a commit made meanwhile is never dropped).
   * Then checks out only the document from `to`.
   */
  restore(path: string, to: string, commit: string | null): Promise<void>;
}
