/**
 * BR-52, D-R3-13: the note for a developer, plain text, in the variant after a refused publish
 * (BR-72). The remote arrives already shown by the allow-list of T-029; the note adds nothing that
 * the backend did not answer.
 */

export interface NoteFacts {
  /** The published documents, in the order the writer chose them. */
  documents: readonly string[];
  branch: string;
  remote: string;
  commit: string;
}

/** Short commit IDs have 7 hex digits, as `git log --oneline` shows them. */
const short = (commit: string) => commit.slice(0, 7);

/** Operation: the note after a publish to a new branch (BR-72). */
export function refusedPublishNote(facts: NoteFacts): string {
  return `Hello, the branch I usually publish to is protected, so my changes to ${
    facts.documents.join(", ")
  } are on branch ${facts.branch} of ${facts.remote}, commit ${short(facts.commit)}.\n` +
    "Please merge this branch or tell me what to change.\n";
}
