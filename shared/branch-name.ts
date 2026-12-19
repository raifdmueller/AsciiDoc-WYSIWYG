/**
 * VR-26, D-R3-4: the name of a new branch for a refused publish (UC-14 5a). The editor proposes
 * one and checks the writer's changes; the backend checks again, adds `git check-ref-format`, and
 * pushes the name only as `<commit>:refs/heads/<name>`.
 */
export type BranchNameProblem =
  | "prefix"
  | "too-long"
  | "character"
  | "empty-segment"
  | "segment-start"
  | "lock"
  | "dots"
  | "end"
  | "reserved"
  | "namespace";

/** D-R3-4: a writer can only start branches below this prefix. */
export const BRANCH_PREFIX = "asciidoc-editor/";
export const MAX_BRANCH_NAME = 100;
const MAX_SLUG = 40;
const RESERVED = new Set(["HEAD", "FETCH_HEAD", "ORIG_HEAD", "MERGE_HEAD", "refs"]);

/** VR-26: the first rule a name breaks, or null. */
export function branchNameProblem(name: string): BranchNameProblem | null {
  if (!name.startsWith(BRANCH_PREFIX)) return "prefix";
  if (name.length > MAX_BRANCH_NAME) return "too-long";
  if (!/^[A-Za-z0-9/_.-]+$/.test(name)) return "character";
  const rest = name.slice(BRANCH_PREFIX.length);
  const segments = rest.split("/");
  if (segments.some((s) => s === "")) return "empty-segment";
  if (segments.some((s) => s.startsWith(".") || s.startsWith("-"))) return "segment-start";
  if (segments.some((s) => s.endsWith(".lock"))) return "lock";
  if (name.includes("..")) return "dots";
  if (name.endsWith(".")) return "end";
  if (segments.some((s) => RESERVED.has(s))) return "reserved";
  if (/^(heads|tags|remotes)\//.test(rest)) return "namespace";
  return null;
}

/**
 * VR-26: the slug of a proposal, from the file name of the alphabetically first chosen document:
 * no extension, lower case, every run of other characters than `a`–`z` and `0`–`9` one `-`, no `-`
 * at either end, at most 40 characters; `document` if nothing is left.
 */
export function slugOf(paths: readonly string[]): string {
  const first = [...paths].sort()[0] ?? "";
  const file = first.slice(first.lastIndexOf("/") + 1);
  const dot = file.lastIndexOf(".");
  const stem = dot > 0 ? file.slice(0, dot) : file;
  const slug = stem.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG);
  return slug === "" ? "document" : slug;
}

/** D-R3-4, BR-116: `asciidoc-editor/<yyyy-mm-dd>-<slug>`, from the second try with `-<n>`. */
export function proposedBranchName(paths: readonly string[], day: Date, n = 1): string {
  return `${BRANCH_PREFIX}${dated(paths, day, n)}`;
}

/** SUC-17 step 5, BR-51: `asciidoc-editor/handover/<yyyy-mm-dd>-<slug>`, then `-2`, `-3`. */
export function handoverBranchName(path: string, day: Date, n = 1): string {
  return `${BRANCH_PREFIX}handover/${dated([path], day, n)}`;
}

function dated(paths: readonly string[], day: Date, n: number): string {
  const two = (v: number) => String(v).padStart(2, "0");
  const date = `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`;
  return `${date}-${slugOf(paths)}${n > 1 ? `-${n}` : ""}`;
}
