/**
 * Syntax rules for document and image paths (BR-15, VR-01 to VR-03), shared by backend and browser.
 * VR-04 (real path inside the project) needs the file system and lives in the backend adapter.
 */
import { extensionType } from "./image-type.ts";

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

/** SUC-10: VR-01 to VR-03 with the image extensions of VR-19 instead of `.adoc`. */
export function checkImagePath(path: string): DocumentPathCheck {
  if (!hasValidSyntax(path)) return { ok: false, reason: "syntax" };
  if (extensionType(path) === null) return { ok: false, reason: "extension" };
  if (path.split("/").some(isGitSegment)) return { ok: false, reason: "git-internals" };
  return { ok: true, path };
}

/** SUC-10, BR-27: a tracked image path the image list shows. */
export function isListableImage(path: string): boolean {
  return checkImagePath(path).ok && !UNLISTED_CHARACTERS.test(path) &&
    !path.split("/").some((segment) => segment.startsWith("."));
}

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

// BR-27: names the tree would show wrongly: C1 controls, line and paragraph separators.
const UNLISTED_CHARACTERS = /[\u0080-\u009f\u2028\u2029]/u;

/**
 * BR-27: a tracked path the document list shows. It hides files; it is no access control,
 * because BR-15 alone decides what may be opened.
 */
export function isListable(path: string): boolean {
  return checkDocumentPath(path).ok && !UNLISTED_CHARACTERS.test(path) &&
    !path.split("/").some((segment) => segment.startsWith("."));
}

/** SUC-06: order by Unicode code points; JavaScript's `<` compares UTF-16 code units. */
export function compareCodePoints(a: string, b: string): number {
  const x = a[Symbol.iterator]();
  const y = b[Symbol.iterator]();
  for (;;) {
    const p = x.next();
    const q = y.next();
    if (p.done || q.done) return p.done && q.done ? 0 : p.done ? -1 : 1;
    const d = p.value.codePointAt(0)! - q.value.codePointAt(0)!;
    if (d !== 0) return d;
  }
}

/** Windows ignores trailing dots and spaces, so `.git.` and `.git ` name `.git` there. */
export function isGitSegment(segment: string): boolean {
  return segment.replace(/[. ]+$/, "").toLowerCase() === ".git";
}
