/**
 * DocumentStore port, owned by the Session (arc42 chapter 5, ADR-006).
 * The API Client implements it with the local backend; R6 adds a Git host implementation.
 */
import type { ImageType } from "../../shared/image-type.ts";
import type { Mode } from "../../shared/mode.ts";

/** SUC-02-R3, SM-05: where a Git-mode publish would go and how the clone stands. */
export interface GitConnection {
  branch: string | null;
  upstream: string | null;
  publish: "possible" | "no-branch" | "no-upstream";
  workingCopy: "ready" | "behind" | "diverged" | "not-ready";
}

export type Connection =
  | { ok: true; projectName: string; mode: Exclude<Mode, "git"> }
  | { ok: true; projectName: string; mode: "git"; git: GitConnection }
  | { ok: false; reason: "unreachable" | "rejected" };

/** SUC-03-R3: in Git mode, whether the file is the editor's draft. */
export type DraftMark = "none" | "saved" | "changed-outside";

export interface StoredDocument {
  path: string;
  content: string;
  revision: string;
  /** Git mode only. */
  draft?: DraftMark;
}

export type LoadOutcome =
  | { ok: true; document: StoredDocument }
  | { ok: false; reason: "not-found" | "rejected" | "unreadable" | "unreachable" };

/** SUC-04 in R1: a version of the document, as the backend read it. */
export interface StoredVersion {
  content: string;
  revision: string;
}

/** A file the save creates next to the document (SUC-11, BR-42): its path and exact bytes. */
export interface NewFile {
  path: string;
  bytes: Uint8Array;
}

/** Why the backend refused a new file (SUC-11). */
export type InvalidFile = "name" | "content" | "duplicate" | "folder" | "ignored" | "attributes";

export type SaveOutcome =
  /** `draft`: Git mode only, whether the saved file is a draft now (SUC-13). */
  | { ok: true; revision: string; draft?: "none" | "saved" }
  /** A new file's name exists meanwhile; nothing was saved (BR-38: the editor renames, M-27). */
  | { ok: false; reason: "name-taken"; path: string }
  /** A new file failed a check; nothing was saved. */
  | { ok: false; reason: "invalid-file"; path?: string; file: InvalidFile }
  /** `latest` only when the editor may merge (REQ-078, SUC-08). */
  | { ok: false; reason: "conflict"; latest?: StoredVersion }
  | {
    ok: false;
    reason:
      | "not-ready"
      | "unreachable"
      | "rejected"
      | "not-found"
      | "too-large"
      /** Git LFS handles a new file's path (M-28). */
      | "lfs"
      /** Git mode: a first draft of a file with uncommitted changes (BR-54, M-47). */
      | "not-clean"
      | "failed";
  };

/** SUC-06: the documents the writer may open, sorted, at most 10,000. */
export type ListOutcome =
  | { ok: true; paths: string[]; truncated: boolean }
  | { ok: false; reason: "unreachable" | "rejected" | "busy" | "failed" };

/** SUC-10: the project's image files, sorted, at most 10,000. */
export type ImageListOutcome =
  | { ok: true; paths: string[]; truncated: boolean }
  | { ok: false; reason: "unreachable" | "rejected" | "busy" | "failed" };

/** The image types the editor shows (VR-19); browser and backend share one list. */
export { IMAGE_TYPES, type ImageType } from "../../shared/image-type.ts";

/** SUC-10: one image file, at most 10 MiB. */
export type ImageOutcome =
  | { ok: true; bytes: Uint8Array; type: ImageType }
  | {
    ok: false;
    reason:
      | "not-found"
      | "rejected"
      | "too-large"
      | "unsupported"
      | "busy"
      | "unreachable"
      | "failed";
  };

/**
 * SUC-12: whether a new file may be created at a path. Advice only, the save checks again;
 * `invalid`: the path itself is refused; `unavailable`: no answer.
 */
export type NewFileCheck = "free" | "taken" | "lfs" | "invalid" | "unavailable";

/** Images are at most 10 MiB (REQ-111). */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/** SUC-14: the state of a draft entry: its file holds the written bytes, other bytes, or is gone. */
export type DraftState = "saved" | "changed-outside" | "missing";

/** SUC-14: one draft entry as the editor lists it. */
export interface ListedDraft {
  readonly kind: "document" | "picture";
  readonly path: string;
  readonly state: DraftState;
  /** The revision of the bytes the editor wrote; a discard sends it (BR-65). */
  readonly revision: string;
  readonly branch: string | null;
  /** Documents: the picture entries the document refers to. */
  readonly pictures: readonly string[];
  /** Pictures: no document entry refers to it (BR-87). */
  readonly unused: boolean;
}

export type DraftsOutcome =
  | { ok: true; drafts: ListedDraft[] }
  | { ok: false; reason: "unreachable" | "rejected" | "failed" };

/** SUC-15. `stale`: the list the writer saw is out of date (NO_DRAFT, DRAFT_CHANGED, PICTURE_IN_USE). */
export type DiscardOutcome =
  | { ok: true; restored: boolean }
  | { ok: false; reason: "stale" | "unreachable" | "rejected" | "busy" | "failed" };

/** SUC-16 step 5: a document the remote changed; `latest` is missing if it is gone or too large. */
export interface ChangedDocument {
  readonly path: string;
  readonly base: { readonly content: string; readonly revision: string };
  readonly latest?: {
    readonly content: string;
    readonly revision: string;
    readonly commit: string;
  };
}

/**
 * SUC-16, ADR-014: the outcome of a publish, an open tagged union without messages. The editor
 * treats an unknown kind as `failed`; `adopted` and `reason` only a clone can answer.
 */
export type PublishOutcome =
  | {
    kind: "published";
    commit: string;
    branch: string;
    adopted?: boolean;
    reason?: "behind" | "diverged";
    /** After a push to a new branch: the remote by the allow-list of T-029. */
    remote?: string;
  }
  | { kind: "target-changed"; paths: string[]; branch: string }
  | { kind: "draft-changed"; paths: string[] }
  /** BR-139: commits the remote does not hold changed these drafted documents (M-50). */
  | { kind: "local-commits"; paths: string[] }
  | { kind: "changed-by-others"; documents: ChangedDocument[]; more: boolean }
  | { kind: "name-taken"; path: string }
  | { kind: "not-a-draft"; path: string }
  | { kind: "refused"; reason: string }
  | {
    kind:
      | "branch-taken"
      | "no-branch"
      | "too-large"
      | "not-ready"
      | "unreachable"
      | "busy"
      | "invalid"
      | "rejected"
      | "failed";
  };

/**
 * SUC-17, UC-15: the outcome of a hand-over. `unreachable`: the connection or the remote failed
 * (M-08); `failed`: any other refusal (M-09). The editor keeps the text in both (BR-91).
 */
export type HandoverOutcome =
  | {
    kind: "handed-over";
    branch: string;
    commit: string;
    /** False: the branch starts from the latest version (M-46). */
    parentFound: boolean;
    /** The remote by the allow-list of T-029. */
    remote: string;
  }
  | { kind: "unreachable" | "failed" };

export interface DocumentStore {
  connect(): Promise<Connection>;
  load(path: string): Promise<LoadOutcome>;
  /**
   * SUC-04, SUC-11: saves `content`, written against `baseRevision`, with new `files` in one commit.
   * SUC-13, Git mode: `mergedWith` is the latest version's commit the draft was merged with.
   */
  save(
    path: string,
    baseRevision: string,
    content: string,
    files?: readonly NewFile[],
    mergedWith?: string,
  ): Promise<SaveOutcome>;
  /** SUC-06, REQ-079. */
  list(): Promise<ListOutcome>;
  /** SUC-10. */
  listImages(): Promise<ImageListOutcome>;
  /** SUC-10. */
  readImage(path: string): Promise<ImageOutcome>;
  /** SUC-12. */
  checkNewFile(path: string): Promise<NewFileCheck>;
  /** SUC-14, Git mode: the draft entries, sorted by path. A Wiki-mode store answers none. */
  drafts(): Promise<DraftsOutcome>;
  /** SUC-15, Git mode: discards the entry at `path` that the list showed with `revision`. */
  discard(path: string, revision: string): Promise<DiscardOutcome>;
  /** SUC-16, Git mode: commits the chosen document drafts with `message` and pushes them. */
  publish(paths: readonly string[], message: string, branch?: string): Promise<PublishOutcome>;
  /** SUC-17, both modes: puts `content`, written against `baseRevision`, on a new branch. */
  handover(
    path: string,
    baseRevision: string,
    content: string,
    files?: readonly NewFile[],
  ): Promise<HandoverOutcome>;
}
