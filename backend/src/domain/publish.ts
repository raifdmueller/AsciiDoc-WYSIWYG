/**
 * SUC-16: the request, the answers and the pure rules of a publish. The Draft Service runs it.
 */
import { branchNameProblem } from "../../../shared/branch-name.ts";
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
  /** UC-14 extension 5a: a new branch to push to instead of the upstream (VR-26). */
  branch?: string;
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
    /** After a push to a new branch: the remote by the allow-list of T-029. */
    remote?: string;
  }
  | { ok: false; error: "TARGET_CHANGED"; paths: string[]; branch: string }
  | { ok: false; error: "DRAFT_CHANGED" | "LOCAL_COMMITS"; paths: string[] }
  | { ok: false; error: "CHANGED_BY_OTHERS"; documents: ChangedDocument[]; more: boolean }
  | { ok: false; error: "NOT_A_DRAFT" | "NAME_TAKEN"; path: string }
  | { ok: false; error: "REMOTE_REJECTED"; reason: string }
  | { ok: false; error: "BRANCH_TAKEN" }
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

/** A publish that did not reach the remote, or that the remote refused. */
export type PublishFailure = Exclude<PublishResult, { ok: true }>;

/**
 * SUC-16 step 1: the request with the message normalised (VR-25), or the answer that refuses it.
 * The HTTP API has mapped the body to this command; here the rules are checked.
 */
export function checkPublishRequest(request: PublishRequest): PublishRequest | PublishResult {
  const invalid = (detail: string): PublishResult => ({
    ok: false,
    error: "INVALID_REQUEST",
    detail,
  });
  const checked = commitMessage(request.message);
  if (!checked.ok) return invalid(`message: ${checked.problem}`);
  const { paths } = request;
  if (paths.length === 0) return invalid("paths");
  if (paths.length > MAX_PUBLISH_PATHS) return { ok: false, error: "TOO_LARGE" };
  const keys = new Set<string>();
  for (const path of paths) {
    // Only entries of the record reach the file system; any other path is NOT_A_DRAFT.
    if (path === "" || path.length > 4096) return invalid("path");
    const key = comparisonKey(path);
    if (keys.has(key)) return invalid("path twice");
    keys.add(key);
  }
  const { branch } = request;
  if (branch === undefined) return { message: checked.message, paths: [...paths] };
  const problem = branchNameProblem(branch);
  if (problem !== null) return invalid(`branch: ${problem}`);
  return { message: checked.message, paths: [...paths], branch };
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
