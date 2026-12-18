/**
 * The Git-mode catalogue (spec R3, chapter 6): texts only Git mode shows. Wiki mode takes its texts
 * from `messages.ts`; the editor builds the controls that show these texts only in Git mode, so
 * Wiki-mode pages carry no word of BR-06 (BR-44, BR-62). `{upstream}` and `{count}` stand for values
 * the editor fills in.
 */
export const GIT_MESSAGES = {
  "publish": "Publish ({count})",
  "M-43-behind":
    "Your clone is behind {upstream}. The editor publishes on the latest version anyway; run `git pull` to update your files.",
  "M-43-diverged":
    "Your branch has commits that are not on {upstream}. The editor publishes on {upstream}; integrate your commits with `git pull --rebase`.",
  "M-44":
    "Publishing needs a branch that tracks a remote branch. Check one out, for example with `git switch main`, then reload this page.",
} as const;

export type GitMessageId = keyof typeof GIT_MESSAGES;

/** The text of a Git-mode message with its placeholders filled in. */
export function gitText(id: GitMessageId, values: Record<string, string> = {}): string {
  return GIT_MESSAGES[id].replace(/\{(\w+)\}/g, (all, key: string) => values[key] ?? all);
}
