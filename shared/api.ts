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
