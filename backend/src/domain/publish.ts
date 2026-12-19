/**
 * SUC-16: the request, the answers and the pure rules of a publish. The Draft Service runs it.
 */
import { commitMessage } from "../../../shared/commit-message.ts";
import { comparisonKey } from "../../../shared/new-file-path.ts";

/** SUC-16 step 3, #107: one publish takes at most 100 paths and 64 MiB. */
export const MAX_PUBLISH_PATHS = 100;
export const MAX_PUBLISH_BYTES = 64 * 1024 * 1024;
/** SUC-16 step 5: a `CHANGED_BY_OTHERS` answer lists at most 10 documents. */
export const MAX_CHANGED_DOCUMENTS = 10;
/** SUC-16 step 8: the remote's reason is cut to 500 characters. */
export const MAX_REASON = 500;

export interface PublishRequest {
  message: string;
  paths: string[];
}

/** SUC-16 step 5: one document the remote changed since the base commit of its draft. */
export interface ChangedDocument {
  path: string;
  base: { content: string; revision: string };
  /** Omitted when the document is no longer there or too large. */
  latest?: { content: string; revision: string; commit: string };
}

export type PublishResult =
  | {
    ok: true;
    commit: string;
    branch: string;
    adopted: boolean;
    reason?: "behind" | "diverged";
  }
  | { ok: false; error: "TARGET_CHANGED"; paths: string[]; branch: string }
  | { ok: false; error: "DRAFT_CHANGED"; paths: string[] }
  | { ok: false; error: "CHANGED_BY_OTHERS"; documents: ChangedDocument[]; more: boolean }
  | { ok: false; error: "NOT_A_DRAFT" | "NAME_TAKEN"; path: string }
  | { ok: false; error: "REMOTE_REJECTED"; reason: string }
  | {
    ok: false;
    error:
      | "INVALID_REQUEST"
      | "NO_BRANCH"
      | "TOO_LARGE"
      | "WORKING_COPY_NOT_READY"
      | "REMOTE_UNREACHABLE"
      | "BUSY"
      | "INTERNAL";
    detail?: string;
  };

/** SUC-16 step 1: the request with the message normalised (VR-25), or the answer that refuses it. */
export function checkPublishRequest(body: unknown): PublishRequest | PublishResult {
  const invalid = (detail: string): PublishResult => ({
    ok: false,
    error: "INVALID_REQUEST",
    detail,
  });
  if (typeof body !== "object" || body === null) return invalid("body");
  const { message, paths } = body as Record<string, unknown>;
  if (typeof message !== "string") return invalid("message");
  const checked = commitMessage(message);
  if (!checked.ok) return invalid(`message: ${checked.problem}`);
  if (!Array.isArray(paths) || paths.length === 0) return invalid("paths");
  if (paths.length > MAX_PUBLISH_PATHS) return { ok: false, error: "TOO_LARGE" };
  const keys = new Set<string>();
  for (const path of paths) {
    // Only entries of the record reach the file system; any other path is NOT_A_DRAFT.
    if (typeof path !== "string" || path === "" || path.length > 4096) return invalid("path");
    const key = comparisonKey(path);
    if (keys.has(key)) return invalid("path twice");
    keys.add(key);
  }
  return { message: checked.message, paths: paths as string[] };
}

/** SUC-16 step 3, #107: whether a change set exceeds 100 paths or 64 MiB. */
export function overBudget(sizes: readonly number[]): boolean {
  return sizes.length > MAX_PUBLISH_PATHS ||
    sizes.reduce((sum, n) => sum + n, 0) > MAX_PUBLISH_BYTES;
}

/** SUC-16 step 8: the remote's reason without Cc, Cf, Zl and Zp, at most 500 characters. */
export function cleanReason(reason: string): string {
  return [...reason.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "")].slice(0, MAX_REASON).join("");
}

/** BR-130: control and format characters of a logged name or reason, escaped. */
export function logged(text: string): string {
  return text.replace(
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    (c) => `\\u${c.codePointAt(0)!.toString(16).padStart(4, "0")}`,
  );
}
