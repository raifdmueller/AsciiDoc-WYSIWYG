/**
 * BR-52, D-R3-13: the note for a developer, plain text, in the variants after a refused publish
 * (BR-72) and after a hand-over (BR-77). The remote arrives already shown by the allow-list of
 * T-029; the note adds nothing that the backend did not answer.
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

/** M-46: inside the note, when the commit the writer started from was not found (UC-15 2b). */
export const M46 =
  "The branch starts from the latest version, so it shows the whole document as changed.";

/** Operation: the note after a hand-over (BR-77); M-46 if the branch starts from the tip. */
export function handoverNote(facts: NoteFacts & { parentFound: boolean }): string {
  return `Hello, I could not decide between my version and a newer one of ${
    facts.documents.join(", ")
  }.\nMy version is on branch ${facts.branch} of ${facts.remote}, commit ${
    short(facts.commit)
  }.\n` +
    "Please merge this branch or tell me which version to keep.\n" +
    (facts.parentFound ? "" : `${M46}\n`);
}
