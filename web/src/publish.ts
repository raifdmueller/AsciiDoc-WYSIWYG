/**
 * UC-14 steps 1, 2 and 6: what the publish dialog offers (BR-66, BR-67, BR-88, BR-89, BR-110,
 * BR-111) and what the editor says after a publish (M-40, M-42, M-48, M-41, BR-73). Operations
 * only: the dialog and the Session integrate them.
 */
import { commitMessage } from "../../shared/commit-message.ts";
import type { DraftState, GitConnection, ListedDraft, PublishOutcome } from "./document-store.ts";
import type { GitMessageId } from "./git-messages.ts";
import type { Notice } from "./session.ts";

/** SUC-16 input: one publish takes at most 100 paths (BR-88). */
export const MAX_PUBLISH = 100;

/** One document draft of the dialog. */
export interface PublishRow {
  entry: ListedDraft;
  /** BR-110: only a draft in state `saved` can be chosen. */
  choosable: boolean;
  /** BR-110, BR-88: chosen by default, the first 100 by path. */
  chosen: boolean;
  /** BR-110: the state of a draft that cannot be chosen; null for `saved`. */
  state: GitMessageId | null;
}

export interface PublishChoice {
  rows: PublishRow[];
  /** BR-88: more than 100 drafts could be chosen. */
  capped: boolean;
  /** BR-89: drafts saved on another branch than the checked-out one, for M-48. */
  otherBranch: { savedBranch: string; paths: string[] } | null;
}

const STATE_LABEL: Record<Exclude<DraftState, "saved">, GitMessageId> = {
  "changed-outside": "state-changed-outside",
  "missing": "state-missing",
};

/** Paths in the order of their code units, as the backend sorts them (SUC-14). */
const byPath = (a: ListedDraft, b: ListedDraft) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;

/** UC-14 step 1: the document drafts of the dialog, what is chosen, and what keeps *Publish* away. */
export function publishChoice(documents: readonly ListedDraft[], branch: string): PublishChoice {
  let choosable = 0;
  const rows = [...documents].sort(byPath).map((entry): PublishRow => {
    const saved = entry.state === "saved";
    if (saved) choosable++;
    return {
      entry,
      choosable: saved,
      chosen: saved && choosable <= MAX_PUBLISH,
      state: saved ? null : STATE_LABEL[entry.state],
    };
  });
  const elsewhere = rows.filter((r) => r.entry.branch !== null && r.entry.branch !== branch);
  return {
    rows,
    capped: choosable > MAX_PUBLISH,
    otherBranch: elsewhere.length === 0 ? null : {
      savedBranch: elsewhere[0].entry.branch!,
      paths: elsewhere.map((r) => r.entry.path),
    },
  };
}

/** D-R3-3, BR-111: `Update <path>` for one document, `Update <n> documents` for more. */
export function defaultMessage(paths: readonly string[]): string {
  if (paths.length === 0) return "";
  return paths.length === 1 ? `Update ${paths[0]}` : `Update ${paths.length} documents`;
}

/** BR-67: why *Publish* stays disabled (VR-25, or nothing chosen); null if it can publish. */
export function publishProblem(message: string, chosen: number): GitMessageId | null {
  if (chosen === 0) return "none-chosen";
  const checked = commitMessage(message);
  return checked.ok ? null : checked.problem;
}

/** UC-14 step 6 and its extensions: what the editor shows after a publish. */
export interface PublishNotice {
  notice: Notice;
  /** BR-73, BR-80: the clone did not take the commit over and is behind or diverged (M-43). */
  banner?: "behind" | "diverged";
}

/** Short commit IDs have 7 hex digits, as `git log --oneline` shows them. */
const short = (commit: string) => commit.slice(0, 7);

/** Outcomes that only fail, each with its message. */
type Failed = Exclude<
  PublishOutcome["kind"],
  "published" | "target-changed" | "draft-changed" | "refused" | "changed-by-others"
>;

const FAILED: Record<Failed, Notice["message"]> = {
  "no-branch": "M-44",
  "too-large": "M-09",
  "not-ready": "M-10",
  "unreachable": "M-08",
  "busy": "M-09",
  "invalid": "M-09",
  "rejected": "M-03",
  "failed": "M-09",
  // #134 offers a new branch; until then the publish failed.
  "name-taken": "M-09",
  "not-a-draft": "M-09",
};

/** Operation: the notice for a publish outcome; `chosen` names the drafts that were sent. */
export function publishNotice(
  outcome: PublishOutcome,
  chosen: readonly ListedDraft[],
  git: GitConnection,
): PublishNotice {
  switch (outcome.kind) {
    case "published": {
      const values = { "branch": outcome.branch, "short commit": short(outcome.commit) };
      if (outcome.adopted !== false) return { notice: { message: "M-40", actions: [], values } };
      return {
        notice: { message: "M-42", actions: [], values },
        banner: outcome.reason ?? "behind",
      };
    }
    case "target-changed": {
      const saved = chosen.find((d) => outcome.paths.includes(d.path) && d.branch !== null);
      const values = {
        "saved branch": saved?.branch ?? outcome.branch,
        "branch": outcome.branch,
        "paths": outcome.paths.join(", "),
      };
      return { notice: { message: "M-48", actions: [], values } };
    }
    case "draft-changed":
      return { notice: { message: "M-37", actions: [] } };
    case "refused":
      // #134 adds *Publish to a new branch*.
      return {
        notice: {
          message: "M-41",
          actions: [],
          values: { branch: git.branch ?? "", reason: outcome.reason },
        },
      };
    // #133 merges the changed documents; until then the publish failed.
    case "changed-by-others":
      return { notice: { message: "M-09", actions: [] } };
    default:
      return { notice: { message: FAILED[outcome.kind], actions: [] } };
  }
}
