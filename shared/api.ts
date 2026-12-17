/** DTOs of /api/v1 (src/docs/spec/r1/api/openapi.yaml). Only the HTTP API and the API Client use them. */

export type Mode = "wiki";

export interface StatusDto {
  version: string;
  mode: Mode;
  project: { name: string };
}

export interface DocumentDto {
  path: string;
  /** Exact file content; a byte order mark appears as U+FEFF. */
  content: string;
  revision: string;
}

/** Body of PUT /api/v1/document (SUC-04). */
export interface SaveRequestDto {
  baseRevision: string;
  content: string;
}

export interface SaveResultDto {
  revision: string;
  unchanged: boolean;
  /** SUC-11: the save is on the remote, but the working copy did not take it over yet. */
  adopted?: false;
}

export type ErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN_HOST"
  | "FORBIDDEN_ORIGIN"
  | "INVALID_PATH"
  | "INVALID_REQUEST"
  | "NOT_FOUND"
  | "TOO_LARGE"
  | "LENGTH_REQUIRED"
  | "UNSUPPORTED_ENCODING"
  | "CHANGED_ON_DISK"
  | "CHANGED_BY_OTHERS"
  | "WORKING_COPY_NOT_READY"
  | "REMOTE_REJECTED"
  | "REMOTE_UNREACHABLE"
  | "BUSY"
  | "INTERNAL";

export interface ErrorDto {
  code: ErrorCode;
  message: string;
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
