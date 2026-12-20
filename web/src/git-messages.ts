/**
 * The Git-mode catalogue (spec R3, chapter 6): texts only Git mode shows. Wiki mode takes its texts
 * from `messages.ts`; the editor builds the controls that show these texts only in Git mode, so
 * Wiki-mode pages carry no word of BR-06 (BR-44, BR-62). Placeholders such as `{upstream}` or `{short commit}`
 * stand for values the editor fills in.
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
  "M-38": "You have unsaved changes. Save them as a draft before publishing?",
  "M-40": "Published to {branch} as {short commit}.",
  "M-41":
    'The remote refused the push to {branch}: "{reason}". You can publish to a new branch instead and ask a developer to merge it.',
  "M-45-git": "Your version is on branch {branch}. Please send the note below to a developer.",
  "M-42":
    "Published to {branch} as {short commit}. Your local clone could not be updated because it has changes of its own in the same files; run `git pull` when convenient.",
  "M-48":
    "These drafts were saved on {saved branch}, but {branch} is checked out now: {paths}. Switch back to {saved branch} to publish them, or discard them.",
  "M-50":
    "Your clone has commits that are not on {upstream} and change {paths}. Ask a developer to push them first; your drafts stay here.",
  "publish-label": "Publish",
  "publishing": "Publishing…",
  "publish-heading": "Publish to {branch}",
  "message": "Message",
  "save-and-continue": "Save and continue",
  "at-most-100": "One publish takes at most 100 drafts. The others stay for the next publish.",
  "none-chosen": "Choose at least one draft.",
  "first-line-empty": "The first line of the message must not be empty or show only blanks.",
  "first-line-too-long": "The first line of the message may have at most 100 characters.",
  "too-long": "The message may have at most 10,000 characters.",
  "control-character": "The message must not contain control characters.",
  "unpaired-surrogate": "The message contains a character that cannot be stored.",
  "new-branch": "Publish to a new branch",
  "branch-name": "Branch name",
  "branch-taken":
    "Branch {branch} exists already, and the editor never replaces it. Here is the next free name.",
  "branch-prefix": "The name must start with asciidoc-editor/.",
  "branch-too-long": "The name may have at most 100 characters.",
  "branch-character": "Use only letters, digits and the characters / - _ . in the name.",
  "branch-empty-segment": "The name must not contain // or end with /.",
  "branch-segment-start": "No part of the name may start with . or -.",
  "branch-lock": "No part of the name may end with .lock.",
  "branch-dots": "The name must not contain two dots in a row.",
  "branch-end": "The name must not end with a dot.",
  "branch-reserved": "No part of the name may be HEAD, FETCH_HEAD, ORIG_HEAD, MERGE_HEAD or refs.",
  "branch-namespace":
    "After asciidoc-editor/ the name must not start with heads/, tags/ or remotes/.",
} as const;

export type GitMessageId = keyof typeof GIT_MESSAGES;

/** The text of a Git-mode message with its placeholders filled in. */
export function gitText(id: GitMessageId, values: Record<string, string> = {}): string {
  return GIT_MESSAGES[id].replace(/\{(\w[\w ]*)\}/g, (all, key: string) => values[key] ?? all);
}
