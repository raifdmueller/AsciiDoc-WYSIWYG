/**
 * The Git-mode catalogue (spec R3, chapter 6): texts only Git mode shows. Wiki mode takes its texts
 * from `messages.ts`; the editor builds the controls that show these texts only in Git mode, so
 * Wiki-mode pages carry no word of BR-06 (BR-44, BR-62). `{upstream}` and `{count}` stand for values
 * the editor fills in.
 */
export const GIT_MESSAGES = {
  "publish": "Publish ({count})",
  "draft-label": "Draft",
  "draft-saved": "Draft saved",
  "M-36": "Draft saved. Publish when you are ready.",
  "M-37":
    "This file changed outside the editor after you saved your draft. You see the file as it is now; it will not be published. Save to make it your draft again, or discard the draft.",
  "M-47":
    "{path} has changes that are not committed yet, so the editor cannot save your draft over them. Ask the developer to commit or discard them; your text stays here.",
  "M-43-behind":
    "Your clone is behind {upstream}. The editor publishes on the latest version anyway; run `git pull` to update your files.",
  "M-43-diverged":
    "Your branch has commits that are not on {upstream}. The editor publishes on {upstream}; integrate your commits with `git pull --rebase`.",
  "M-39":
    "Discard your draft of {path}? The file returns to the version on {branch}. This cannot be undone.",
  "M-49": "The editor cannot show or discard your drafts right now. Please try again later.",
  "drafts": "Drafts",
  "drafts-empty": "You have no drafts.",
  "discard-draft": "Discard draft",
  "discard": "Discard",
  "open": "Open",
  "cancel": "Cancel",
  "unused-pictures": "Unused pictures",
  "state-saved": "Draft saved",
  "state-changed-outside": "Changed outside the editor",
  "state-missing": "File missing",
  "M-44":
    "Publishing needs a branch that tracks a remote branch. Check one out, for example with `git switch main`, then reload this page.",
} as const;

export type GitMessageId = keyof typeof GIT_MESSAGES;

/** The text of a Git-mode message with its placeholders filled in. */
export function gitText(id: GitMessageId, values: Record<string, string> = {}): string {
  return GIT_MESSAGES[id].replace(/\{(\w+)\}/g, (all, key: string) => values[key] ?? all);
}
