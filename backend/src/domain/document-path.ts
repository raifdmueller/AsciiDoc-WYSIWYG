/**
 * Syntax rules for document paths (BR-15, VR-01 to VR-03).
 * VR-04 (real path inside the project) needs the file system and lives in the adapter.
 */

export type DocumentPathCheck =
  | { ok: true; path: string }
  | { ok: false; reason: "syntax" | "extension" | "git-internals" };

const MAX_LENGTH = 1024;
const EXTENSION = /\.(adoc|asciidoc|asc)$/i;

export function hasDocumentExtension(name: string): boolean {
  return EXTENSION.test(name);
}
// Control characters, backslash, colon (drive letters, NTFS streams) and invisible format
// characters, which HFS+ ignores in names (`.g\u200cit` names `.git` there).
// deno-lint-ignore no-control-regex
const FORBIDDEN_CHARACTERS = /[\u0000-\u001f\u007f\\:\p{Cf}]/u;

export function checkDocumentPath(path: string): DocumentPathCheck {
  if (!hasValidSyntax(path)) return { ok: false, reason: "syntax" };
  if (!EXTENSION.test(path)) return { ok: false, reason: "extension" };
  if (path.split("/").some(isGitSegment)) return { ok: false, reason: "git-internals" };
  return { ok: true, path };
}

function hasValidSyntax(path: string): boolean {
  if (path.length === 0 || path.length > MAX_LENGTH) return false;
  if (FORBIDDEN_CHARACTERS.test(path)) return false;
  return path.split("/").every((s) => s !== "" && s !== "." && s !== "..");
}

/** Windows ignores trailing dots and spaces, so `.git.` and `.git ` name `.git` there. */
export function isGitSegment(segment: string): boolean {
  return segment.replace(/[. ]+$/, "").toLowerCase() === ".git";
}
