/** Port owned by the domain (arc42 chapter 5); the Working Copy Adapter implements it. */
import type { Mode } from "../../../shared/mode.ts";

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

/** SUC-02-R3, D-R3-9: whether Git mode has a branch to publish to. */
export type Publish = "possible" | "no-branch" | "no-upstream";

/** SM-05: the served clone against the last fetched upstream. */
export type WorkingCopyState = "ready" | "behind" | "diverged" | "not-ready";

/** SUC-02-R3: what Git mode reports about the clone, from local Git calls only (never a fetch). */
export interface GitState {
  /** The current branch, or null for a detached HEAD. */
  branch: string | null;
  /** The branch's upstream as `<remote>/<branch>`, or null. */
  upstream: string | null;
  publish: Publish;
  workingCopy: WorkingCopyState;
}

export type DocumentFile =
  | { kind: "found"; bytes: Uint8Array<ArrayBuffer> }
  | { kind: "not-found" }
  | { kind: "too-large" };

export interface WorkingCopy {
  /**
   * SUC-01 steps 2 and 3, without network access. In Git mode a missing upstream, a detached HEAD
   * and local commits do not stop the start (SUC-01-R3); `gitState` reports them instead.
   */
  readiness(mode?: Mode): Promise<Readiness>;
  /** SUC-02-R3: branch, upstream and SM-05 state, from local Git calls only. */
  gitState(): Promise<GitState>;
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
  /**
   * SUC-11 "check new paths", SUC-12: whether a new file may be created at `path`, a path that
   * passed VR-24's syntax. Taken: a tracked file, a working-tree entry or an index entry has the
   * same comparison key, also for a folder of `path` as a file; `existing` names it. Refused: a
   * folder is a link or junction, or not tracked and not a new folder name of VR-24 (`folder`),
   * the path is ignored, or Git attributes would change the file's bytes.
   */
  checkNewPath(path: string): Promise<NewPathState>;
}

/** SUC-11: a new file of a save; `path` passed VR-24. */
export interface NewFile {
  readonly path: string;
  readonly bytes: Uint8Array;
}

/**
 * ADR-014: one file of a commit, read once by the caller. A document replaces its entry and is
 * stored with the attributes of its path; a new file is stored without filters and never replaces
 * an entry (SUC-11).
 */
export type Change =
  | { readonly kind: "document"; readonly path: string; readonly bytes: Uint8Array }
  | { readonly kind: "new-file"; readonly path: string; readonly bytes: Uint8Array };

export type NewPathState =
  | { kind: "free" }
  | { kind: "taken"; existing: string }
  | { kind: "lfs" }
  | { kind: "refused"; reason: "folder" | "ignored" | "attributes" };

/** Save workflow (SUC-04): the operations the Document Service needs; paths are request paths. */
export type DocumentStatus = "clean" | "modified" | "untracked";
export type FetchResult = "fetched" | "unreachable";
export interface Incoming {
  commits: number;
  touchesDocument: boolean;
}
/** ADR-012: `commit` is the new commit, built off the working tree; `parent` its base commit. */
export type PrepareResult =
  | { kind: "prepared"; commit: string; parent: string }
  /** SUC-11: the branch's tree already holds a new file's path or one of its folders. */
  | { kind: "taken"; path: string }
  /** #87, T-013: an attribute of the path (ident, an encoding, a filter) would change the text. */
  | { kind: "filtered" }
  | { kind: "no-identity" }
  | { kind: "signing-failed" }
  /** A document is missing in the working tree, or the base commit does not hold it. */
  | { kind: "not-found" };
/**
 * ADR-014: where a push goes. The upstream branch takes only a fast-forward; a new branch only
 * if it does not exist yet (the lease on its absence, SUC-16 step 8). `branch` of an upstream
 * target and `from` of a new branch name the local branch whose upstream's remote is meant, as a
 * publish checked it (BR-89); without them, the checked-out one.
 */
export type PushTarget =
  | { kind: "upstream"; branch?: string }
  | { kind: "new-branch"; branch: string; from?: string };
/**
 * ADR-014, from `--porcelain`: `moved` the branch moved (`[rejected]`), `taken` the new branch
 * exists, `refused` the remote refused (`[remote rejected]`), with the raw text in parentheses.
 */
export type PushResult =
  | { kind: "accepted" }
  | { kind: "moved" }
  | { kind: "taken" }
  | { kind: "refused"; reason: string }
  | { kind: "unreachable" };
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

/** ADR-014: building and pushing a commit, for saves, publishes and hand-overs. */
export interface CommittingWorkingCopy {
  /**
   * SUC-11 prepare, ADR-012, ADR-014: builds one commit with the changes on top of `base`, without
   * touching the working tree, the index or the branch (BR-42). Identity, message encoding and
   * signing as `git commit` (REQ-130). SEC-09: resolves each document's path again first.
   */
  prepareCommit(base: string, changes: readonly Change[], message: string): Promise<PrepareResult>;
  /**
   * Pushes exactly this commit (Fagan F-02: never whatever HEAD is by then) to the upstream's
   * remote, with the flags of BR-131, so that no setting of the clone widens the push.
   */
  push(commit: string, target: PushTarget): Promise<PushResult>;
}

/** The tip of a branch on the remote, by `ls-remote`. */
export type RemoteBranchTip =
  | { kind: "found"; tip: string }
  | { kind: "absent" }
  | { kind: "unreachable" };

/**
 * SUC-16 with `branch`, SUC-17: new branches on the remote, in both modes. `from` names the local
 * branch whose upstream's remote is meant, as a publish checked it (BR-89); without it, the
 * checked-out branch.
 */
export interface BranchingWorkingCopy extends CommittingWorkingCopy {
  /** VR-26: whether `git check-ref-format --branch` accepts the name. */
  branchNameValid(name: string): Promise<boolean>;
  /** UC-14 5c, lost answer of a push to a new branch: the branch's tip on the remote. */
  remoteBranchTip(branch: string, from?: string): Promise<RemoteBranchTip>;
  /**
   * T-029: the push URL of the remote as configured, read raw (`remote.<name>.pushurl`, else
   * `remote.<name>.url`), never expanded by `insteadOf`; null if neither is set.
   */
  remoteUrl(from?: string): Promise<string | null>;
}

/** SUC-17 step 3, D-R3-7: how far the search for the commit the writer started from goes. */
export interface SearchLimit {
  commits: number;
  ms: number;
}

/** SUC-17: the operations a hand-over needs, in both modes; nothing in the clone changes. */
export interface HandoverWorkingCopy
  extends
    BranchingWorkingCopy,
    Pick<WorkingCopy, "readiness" | "checkNewPath">,
    Pick<PublishingWorkingCopy, "publishTarget" | "fetchUpstream" | "isAncestor" | "holds"> {
  /**
   * SUC-17 step 3b: of the commits reachable from `tip` that touched `path`, newest first, at most
   * `limit.commits` and for at most `limit.ms`, the first whose file has the revision `revision`,
   * read as a checkout would write it; read as stored where a `filter` driver applies, which is
   * never run (T-027). A file larger than a document may be is skipped. Null if none is found
   * within the limit.
   */
  commitWithRevision(
    tip: string,
    path: string,
    revision: string,
    limit: SearchLimit,
  ): Promise<string | null>;
  /**
   * SUC-17 step 4, SUC-11: the first new file whose path, or one of whose folders, the tree of
   * `commit` holds, by comparison key (VR-24); else null.
   */
  takenIn(commit: string, files: readonly NewFile[]): Promise<string | null>;
}

export interface SavingWorkingCopy extends WorkingCopy, CommittingWorkingCopy {
  /** SPEC-21: untracked or changed documents block a save (BR-11); a missing one is untracked. */
  documentStatus(path: string): Promise<DocumentStatus>;
  hasUnsharedCommits(): Promise<boolean>;
  fetch(): Promise<FetchResult>;
  /** Commits on the remote branch that the local branch lacks, and whether any changes the document. */
  incoming(path: string): Promise<Incoming>;
  fastForward(): Promise<boolean>;
  snapshot(): Promise<Snapshot>;
  /**
   * SUC-11 adopt, after the remote accepted `commit`: only if the document still holds `before` and
   * the branch still points at `parent`, moves the branch to `commit` and writes `after` with its
   * index entry. False if it found anything else; it then leaves what it found untouched. A step
   * that fails after the branch moved is undone (the only restore left, ADR-012). Each new file is
   * created exclusively, never through a link and never over a file (SUC-11).
   */
  adopt(
    path: string,
    commit: string,
    parent: string,
    before: Uint8Array,
    after: Uint8Array,
    files?: readonly NewFile[],
  ): Promise<boolean>;
}

/** BR-54: whether a file may start a draft. `modified`: its working-tree file or index entry differs from `HEAD`. */
export type HeadState = "clean" | "untracked" | "modified";

/** SUC-13: the operations the Draft Service needs in Git mode; index, `HEAD` and remote never change. */
export interface DraftingWorkingCopy extends WorkingCopy {
  headState(path: string): Promise<HeadState>;
  snapshot(): Promise<Snapshot>;
  /** SUC-13 `mergedWith`: the commit of `@{upstream}` as the last fetch left it; null without one. */
  upstreamTip(): Promise<string | null>;
  /**
   * SUC-13 write: each new file with exclusive creation, never through a link; then the document
   * through a temporary file in its folder, renamed over it only if it still holds `before`.
   * `changed`: it held other bytes. After `changed` or a failure, the new files of this call are
   * removed again and the document is as it was.
   */
  writeDraft(
    path: string,
    before: Uint8Array,
    after: Uint8Array,
    files: readonly NewFile[],
  ): Promise<"written" | "changed">;
  /** SUC-15: the bytes `git checkout` would write for `path` from `HEAD`; null if `HEAD` has none. */
  headBytes(path: string): Promise<Uint8Array | null>;
  /**
   * SUC-15: writes `bytes` to a temporary file in the document's folder, checks that the document
   * still holds `expected`, then renames the temporary file over it. `changed`: it held other bytes,
   * and the temporary file is gone. Never through a link; the index is never touched.
   */
  restoreDocument(
    path: string,
    expected: Uint8Array,
    bytes: Uint8Array,
  ): Promise<"written" | "changed">;
  /** SUC-15: removes the picture at `path` if it still holds `expected`; never through a link. */
  removePicture(path: string, expected: Uint8Array): Promise<"removed" | "changed">;
}

/** SUC-16 steps 1 and 2: the current branch and its upstream, as `gitState` names them. */
export interface PublishTarget {
  branch: string;
  upstream: string;
}

/** `target-changed`: the branch no longer has the upstream the publish checked (BR-89). */
export type FetchedTip =
  | { kind: "fetched"; tip: string }
  | { kind: "unreachable" }
  | { kind: "target-changed" };

/** SUC-16: the operations a publish needs besides those of a draft (ADR-014). */
export interface PublishingWorkingCopy extends DraftingWorkingCopy, BranchingWorkingCopy {
  /** SUC-16 step 1: null on a detached `HEAD`, without upstream, or if the remote is the clone (`.`). */
  publishTarget(): Promise<PublishTarget | null>;
  /**
   * SUC-16 step 4: fetches the remote of the target's upstream, as `git fetch` does, and gives the
   * upstream's tip. It goes by the target's branch, not by what is checked out now (BR-89).
   */
  fetchUpstream(target: PublishTarget): Promise<FetchedTip>;
  /** `merge-base --is-ancestor`; false if the clone lacks either commit. */
  isAncestor(ancestor: string, descendant: string): Promise<boolean>;
  /** BR-139: the best common ancestor of two commits; null without one or for a missing commit. */
  mergeBase(a: string, b: string): Promise<string | null>;
  /** SUC-16 step 5: the blob of `path` in `commit` if it is an exact entry of mode `100644` or `100755`. */
  blobAt(commit: string, path: string): Promise<string | null>;
  /**
   * BR-97: the paths whose exact regular-file entry in `commit` (a commit ID or a revision such as
   * `HEAD` or `@{upstream}`) has the given bytes; none if the revision does not exist.
   */
  holds(commit: string, files: readonly Change[]): Promise<Set<string>>;
  /** The bytes of that blob; above `maxBytes` not read. */
  bytesAt(commit: string, path: string, maxBytes: number): Promise<DocumentFile>;
  /**
   * SUC-16 step 9, after the remote accepted `commit`, whose ancestor `head` is: checks every path
   * that changes between `head` and `commit`, moves the branch by compare and swap, stages the
   * change set and merges `head` into `commit` on index and working tree; takes the move and the
   * staging back if the merge refuses. `refused`: the clone keeps everything as it was; also when
   * `branch` is no longer checked out.
   */
  adoptPublish(
    branch: string,
    head: string,
    commit: string,
    changes: readonly Change[],
  ): Promise<"adopted" | "refused">;
}
