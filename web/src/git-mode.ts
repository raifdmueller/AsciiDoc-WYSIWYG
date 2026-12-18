/** UC-12: what the Git-mode controls show for a status (BR-56, BR-74, BR-80, BR-93). */
import type { GitConnection } from "./document-store.ts";
import { gitText } from "./git-messages.ts";

export interface GitControls {
  /** *Publish* with the number of drafts (BR-56). */
  publishLabel: string;
  /** Publishing needs a branch to publish to (BR-74) and at least one draft. */
  publishEnabled: boolean;
  /** M-44 while the status reports `publish` other than `possible` (BR-74). */
  publishExplanation: string | null;
  /** M-43 while the clone is behind or diverged (BR-80). */
  banner: string | null;
}

/** Operation: the Git-mode controls for a status and a number of drafts. *Save* is never affected (BR-93). */
export function gitControls(git: GitConnection, drafts: number): GitControls {
  const upstream = git.upstream ?? "the remote branch";
  return {
    publishLabel: gitText("publish", { count: String(drafts) }),
    publishEnabled: git.publish === "possible" && drafts > 0,
    publishExplanation: git.publish === "possible" ? null : gitText("M-44"),
    banner: git.workingCopy === "behind"
      ? gitText("M-43-behind", { upstream })
      : git.workingCopy === "diverged"
      ? gitText("M-43-diverged", { upstream })
      : null,
  };
}
