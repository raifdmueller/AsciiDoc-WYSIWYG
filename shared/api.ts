/** DTOs of /api/v1 (src/docs/spec/r0/api/openapi.yaml). Only the HTTP API and the API Client use them. */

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

export type ErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN_HOST"
  | "FORBIDDEN_ORIGIN"
  | "INVALID_PATH"
  | "INVALID_REQUEST"
  | "NOT_FOUND"
  | "TOO_LARGE"
  | "UNSUPPORTED_ENCODING"
  | "CHANGED_ON_DISK"
  | "CHANGED_BY_OTHERS"
  | "WORKING_COPY_NOT_READY"
  | "REMOTE_REJECTED"
  | "REMOTE_UNREACHABLE"
  | "INTERNAL";

export interface ErrorDto {
  code: ErrorCode;
  message: string;
}
