/**
 * DTOs of /api/v1 (src/docs/spec/r2/api/openapi.yaml; checked by shared/openapi-contract_test.ts).
 * Only the HTTP API and the API Client use them.
 */

import type { Mode } from "./mode.ts";

export type { Mode };

export interface StatusDto {
  version: string;
  mode: Mode;
  project: { name: string };
  /** SUC-02-R3: Git mode only. */
  git?: GitStatusDto;
}

export interface GitStatusDto {
  branch: string | null;
  upstream: string | null;
  publish: "possible" | "no-branch" | "no-upstream";
  workingCopy: "ready" | "behind" | "diverged" | "not-ready";
}

export interface DocumentDto {
  path: string;
  /** Exact file content; a byte order mark appears as U+FEFF. */
  content: string;
  revision: string;
  /** SUC-03-R3: in Git mode, whether the file is the editor's draft. */
  draft?: "none" | "saved" | "changed-outside";
}

/** A new file in the save request: its path and its bytes in base64 (SUC-11). */
export interface NewFileDto {
  path: string;
  data: string;
}

/** Body of PUT /api/v1/document (SUC-04, SUC-11). */
export interface SaveRequestDto {
  baseRevision: string;
  content: string;
  /** New image files written in the same commit (BR-42); at most 20. */
  files?: NewFileDto[];
  /** Git mode, UC-14 3b: the latest version's commit the draft was merged with (SUC-13). */
  mergedWith?: string;
}

export interface SaveResultDto {
  revision: string;
  unchanged: boolean;
  /** SUC-11: the save is on the remote, but the working copy did not take it over yet. */
  adopted?: false;
  /** SUC-13: in Git mode, whether the saved file is a draft now. */
  draft?: "none" | "saved";
}

/** Every error code of the API; `ErrorCode` is derived from it, so a test can compare both sets. */
export const ERROR_CODES = [
  "UNAUTHORIZED",
  "FORBIDDEN_HOST",
  "FORBIDDEN_ORIGIN",
  "INVALID_PATH",
  "INVALID_REQUEST",
  "NOT_FOUND",
  "TOO_LARGE",
  "LENGTH_REQUIRED",
  "UNSUPPORTED_ENCODING",
  "UNSUPPORTED_MEDIA_TYPE",
  "CHANGED_ON_DISK",
  "CHANGED_BY_OTHERS",
  "WORKING_COPY_NOT_READY",
  "NAME_TAKEN",
  "LFS",
  "INVALID_FILE",
  "DOCUMENT_NOT_CLEAN",
  "NO_DRAFT",
  "DRAFT_CHANGED",
  "PICTURE_IN_USE",
  "NO_BRANCH",
  "TARGET_CHANGED",
  "LOCAL_COMMITS",
  "NOT_A_DRAFT",
  "BRANCH_TAKEN",
  "REMOTE_REJECTED",
  "REMOTE_UNREACHABLE",
  "BUSY",
  "INTERNAL",
] as const;

export type ErrorCode = typeof ERROR_CODES[number];

/** Why a new file was refused (INVALID_FILE, SUC-11). */
export type InvalidFileReason =
  | "name"
  | "content"
  | "duplicate"
  | "folder"
  | "ignored"
  | "attributes";

export interface ErrorDto {
  code: ErrorCode;
  message: string;
  /** Only with NAME_TAKEN and INVALID_FILE: the new file's path. */
  path?: string;
  /** Only with INVALID_FILE. */
  reason?: InvalidFileReason;
}

/** SUC-04 in R1: content and revision of a file, without its path. */
export interface VersionDto {
  content: string;
  revision: string;
}

/** A 409 answer; `latest` only with CHANGED_ON_DISK and CHANGED_BY_OTHERS (REQ-078). */
export interface ConflictDto extends ErrorDto {
  latest?: VersionDto;
}

/** Answer of GET /api/v1/documents (SUC-06). */
export interface DocumentListDto {
  documents: { path: string }[];
  truncated: boolean;
}

/** Answer of GET /api/v1/images (SUC-10). */
export interface ImageListDto {
  images: { path: string }[];
  truncated: boolean;
}

/** Answer of GET /api/v1/new-file (SUC-12): advice, the save checks again. */
export interface NewFileCheckDto {
  free: boolean;
  reason?: "taken" | "lfs" | "unavailable";
}

/** SUC-14: one draft entry; `pictures` only for documents, `unused` only for pictures. */
export interface DraftDto {
  kind: "document" | "picture";
  path: string;
  state: "saved" | "changed-outside" | "missing";
  revision: string;
  branch: string | null;
  savedAt: string;
  pictures?: string[];
  unused?: boolean;
}

/** SUC-14: the answer of GET /api/v1/drafts, sorted by path. */
export interface DraftListDto {
  drafts: DraftDto[];
}

/** SUC-15: the answer of DELETE /api/v1/draft. */
export interface DiscardResultDto {
  restored: boolean;
}

/** SUC-16: the body of POST /api/v1/publish. */
export interface PublishRequestDto {
  message: string;
  paths: string[];
  /** UC-14 extension 5a: a new branch to push to instead of the upstream (VR-26). */
  branch?: string;
}

/** SUC-16: the answer of a publish the remote accepted. */
export interface PublishResultDto {
  commit: string;
  branch: string;
  adopted: boolean;
  /** Only if not adopted on the upstream branch (SM-05); none after a push to a new branch. */
  reason?: "behind" | "diverged";
  /** Only after a push to a new branch: the remote by the allow-list of T-029. */
  remote?: string;
}

/** SUC-16 step 5: a document the remote changed; `latest` is omitted if it is gone or too large. */
export interface ChangedDocumentDto {
  path: string;
  base: VersionDto;
  latest?: VersionDto & { commit: string };
}

/** SUC-16: an error of a publish, with the fields its code names. */
export interface PublishErrorDto extends Omit<ErrorDto, "reason"> {
  /** TARGET_CHANGED, DRAFT_CHANGED and LOCAL_COMMITS (BR-139). */
  paths?: string[];
  /** TARGET_CHANGED: the current branch. */
  branch?: string;
  /** CHANGED_BY_OTHERS: at most 10 documents, `more` if there are more. */
  documents?: ChangedDocumentDto[];
  more?: boolean;
  /** REMOTE_REJECTED: the remote's reason, cleaned (SUC-16 step 8). */
  reason?: string;
}

/** SUC-17: the body of POST /api/v1/handover, in both modes. */
export interface HandoverRequestDto {
  path: string;
  /** The revision the writer's text started from. */
  baseRevision: string;
  content: string;
  /** New image files, as in a save (SUC-11). */
  files?: NewFileDto[];
}

/** SUC-17: the answer of a hand-over the remote accepted. */
export interface HandoverResultDto {
  branch: string;
  commit: string;
  /** False if the commit the writer started from was not found; the branch starts from the tip. */
  parentFound: boolean;
  /** The remote by the allow-list of T-029. */
  remote: string;
}

/** SUC-17: an error of a hand-over. */
export interface HandoverErrorDto extends Omit<ErrorDto, "reason"> {
  /** INVALID_FILE: why the file was refused; REMOTE_REJECTED: the remote's reason, cleaned. */
  reason?: string;
}
