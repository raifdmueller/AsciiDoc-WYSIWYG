/**
 * The draft record (VR-27, BR-45, BR-55): which files of the working tree are the editor's drafts.
 * Pure: parsing, writing and reconciling never touch the file system; the Draft Store port does.
 */
import { checkDocumentPath, checkImagePath } from "../../../shared/document-path.ts";
import { comparisonKey, newFilePathProblem } from "../../../shared/new-file-path.ts";

export const RECORD_VERSION = 2;
export const MAX_RECORD_BYTES = 1024 * 1024;
export const MAX_RECORD_ENTRIES = 1000;

interface EntryBase {
  path: string;
  /** SHA-256 of the bytes the editor wrote, 64 lower-case hex digits. */
  sha256: string;
  /** The branch at the time; null on a detached `HEAD`. */
  branch: string | null;
  /** ISO 8601 time of the save. */
  time: string;
  /** Recorded before the write and not yet confirmed (SUC-13). */
  pending: boolean;
}

export interface DocumentEntry extends EntryBase {
  kind: "document";
  /** The commit the draft starts from: `HEAD` at the first save, or the commit it was merged with. */
  baseCommit: string;
  /** `<remote>/<branch>` at the time; null without an upstream. */
  upstream: string | null;
  /**
   * BR-96: on a pending entry, the confirmed entry it replaces. If the write never happened, the
   * reconciliation puts this entry back, so a stopped save keeps the earlier draft.
   */
  previous?: PreviousEntry;
}

/** The fields of a confirmed document entry that a pending entry for the same path replaced. */
export interface PreviousEntry {
  sha256: string;
  branch: string | null;
  upstream: string | null;
  baseCommit: string;
  time: string;
}

export interface PictureEntry extends EntryBase {
  kind: "picture";
}

export type DraftEntry = DocumentEntry | PictureEntry;

export interface ParsedRecord {
  entries: DraftEntry[];
  /** Why entries or the whole file were ignored; logged, never acted on (VR-27). */
  problems: string[];
}

const SHA256 = /^[0-9a-f]{64}$/;
const COMMIT = /^([0-9a-f]{40}|[0-9a-f]{64})$/;

/** VR-27: the rules of `git check-ref-format --branch` that a recorded branch name must pass. */
export function isBranchName(name: string): boolean {
  if (name === "" || name === "@" || name.startsWith("-") || name.length > 255) return false;
  // deno-lint-ignore no-control-regex
  if (/[\u0000-\u0020\u007f~^:?*[\\]/.test(name)) return false;
  if (name.includes("..") || name.includes("@{") || name.includes("//")) return false;
  if (name.startsWith("/") || name.endsWith("/") || name.endsWith(".")) return false;
  return name.split("/").every((s) => !s.startsWith(".") && !s.endsWith(".lock"));
}

function isUpstream(name: string): boolean {
  const slash = name.indexOf("/");
  return slash > 0 && isBranchName(name.slice(0, slash)) && isBranchName(name.slice(slash + 1));
}

function validPath(kind: "document" | "picture", path: string): boolean {
  if (kind === "document") return checkDocumentPath(path).ok;
  // VR-24 for a picture; its folders exist, so any folder name that VR-01 allows may stay.
  return checkImagePath(path).ok && newFilePathProblem(path, () => true) === null;
}

/** One entry of the file, or why it is ignored. */
function readEntry(value: unknown): DraftEntry | string {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "not an object";
  const e = value as Record<string, unknown>;
  if (e.kind !== "document" && e.kind !== "picture") return "unknown kind";
  if (typeof e.path !== "string" || !validPath(e.kind, e.path)) return "invalid path";
  if (typeof e.sha256 !== "string" || !SHA256.test(e.sha256)) return `invalid sha256: ${e.path}`;
  if (e.branch !== null && (typeof e.branch !== "string" || !isBranchName(e.branch))) {
    return `invalid branch: ${e.path}`;
  }
  if (typeof e.time !== "string" || Number.isNaN(Date.parse(e.time))) {
    return `invalid time: ${e.path}`;
  }
  if (typeof e.pending !== "boolean") return `invalid pending: ${e.path}`;
  const base = {
    path: e.path,
    sha256: e.sha256,
    branch: e.branch,
    time: e.time,
    pending: e.pending,
  };
  if (e.kind === "picture") return { kind: "picture", ...base };
  if (typeof e.baseCommit !== "string" || !COMMIT.test(e.baseCommit)) {
    return `invalid baseCommit: ${e.path}`;
  }
  if (e.upstream !== null && (typeof e.upstream !== "string" || !isUpstream(e.upstream))) {
    return `invalid upstream: ${e.path}`;
  }
  const entry: DocumentEntry = {
    kind: "document",
    ...base,
    baseCommit: e.baseCommit,
    upstream: e.upstream,
  };
  if (e.previous === undefined) return entry;
  const previous = e.pending === true ? readPrevious(e.previous) : null;
  if (previous === null) return `invalid previous: ${e.path}`;
  return { ...entry, previous };
}

/** BR-96: the replaced entry a pending document entry carries; null if any field fails VR-27. */
function readPrevious(value: unknown): PreviousEntry | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const p = value as Record<string, unknown>;
  if (typeof p.sha256 !== "string" || !SHA256.test(p.sha256)) return null;
  if (p.branch !== null && (typeof p.branch !== "string" || !isBranchName(p.branch))) return null;
  if (p.upstream !== null && (typeof p.upstream !== "string" || !isUpstream(p.upstream))) {
    return null;
  }
  if (typeof p.baseCommit !== "string" || !COMMIT.test(p.baseCommit)) return null;
  if (typeof p.time !== "string" || Number.isNaN(Date.parse(p.time))) return null;
  return {
    sha256: p.sha256,
    branch: p.branch,
    upstream: p.upstream,
    baseCommit: p.baseCommit,
    time: p.time,
  };
}

/** VR-27: the valid entries of a record file; a file that fails as a whole counts as no drafts. */
export function parseRecord(bytes: Uint8Array): ParsedRecord {
  if (bytes.length > MAX_RECORD_BYTES) {
    return { entries: [], problems: ["record larger than 1 MiB"] };
  }
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return { entries: [], problems: ["record is not JSON"] };
  }
  const record = data as { version?: unknown; entries?: unknown };
  if (typeof data !== "object" || data === null || record.version !== RECORD_VERSION) {
    return { entries: [], problems: ["record has no version 2"] };
  }
  if (!Array.isArray(record.entries)) return { entries: [], problems: ["record has no entries"] };
  if (record.entries.length > MAX_RECORD_ENTRIES) {
    return { entries: [], problems: ["record has more than 1,000 entries"] };
  }
  const entries: DraftEntry[] = [];
  const problems: string[] = [];
  const keys = new Set<string>();
  for (const value of record.entries) {
    const entry = readEntry(value);
    if (typeof entry === "string") {
      problems.push(entry);
      continue;
    }
    const key = comparisonKey(entry.path);
    if (keys.has(key)) {
      problems.push(`path recorded twice: ${entry.path}`);
      continue;
    }
    keys.add(key);
    entries.push(entry);
  }
  return { entries, problems };
}

/** The bytes of a record file with these entries. */
export function writeRecord(entries: readonly DraftEntry[]): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({ version: RECORD_VERSION, entries }, null, 2) + "\n",
  );
}

/** SUC-03-R3, SUC-14: how a recorded file stands; `missing` when the file is gone. */
export type DraftState = "saved" | "changed-outside" | "missing";

export interface Reconciled {
  /** The entries after reconciliation: pending entries confirmed or dropped. */
  entries: DraftEntry[];
  /** True when the entries differ from the ones given, so the record should be written. */
  changed: boolean;
}

/**
 * BR-55, BR-96: a pending entry becomes a normal entry if its file has the recorded bytes.
 * Otherwise the entry it replaced comes back, or, if it replaced none, it goes. `hashOf` gives the
 * SHA-256 of a file, or null if there is none. No file is written.
 */
export function reconcile(
  entries: readonly DraftEntry[],
  hashOf: (path: string) => string | null,
): Reconciled {
  const kept: DraftEntry[] = [];
  let changed = false;
  for (const entry of entries) {
    if (!entry.pending) {
      kept.push(entry);
      continue;
    }
    changed = true;
    const { previous, ...current } = entry as DocumentEntry;
    if (hashOf(entry.path) === entry.sha256) {
      kept.push({ ...current, pending: false } as DraftEntry);
    } else if (previous !== undefined) {
      kept.push({ ...current, ...previous, pending: false } as DraftEntry);
    }
  }
  return { entries: kept, changed };
}

/** BR-45: the state of a confirmed entry, from the file's current hash. */
export function stateOf(entry: DraftEntry, hash: string | null): DraftState {
  return hash === null ? "missing" : hash === entry.sha256 ? "saved" : "changed-outside";
}

/**
 * Draft Store port (ADR-014): keeps the record file. `linked`: the record or its folder is a
 * symbolic link, so it is neither read nor written (BR-100).
 */
export interface DraftStore {
  read(): Promise<ParsedRecord | "linked">;
  /** Replaces the record as a whole: a write that stops halfway leaves the old record (BR-101). */
  write(entries: readonly DraftEntry[]): Promise<"written" | "linked">;
}

const NAMED_AT_START = 10;

/** D-R3-12, SUC-01-R3: the line the backend logs at start, in both modes, about the drafts it found. */
export function foundLine(read: ParsedRecord | "linked"): string {
  if (read === "linked") return "draft record: is a link; not read";
  const n = read.entries.length;
  if (n === 0) return "Found 0 draft entries";
  const named = read.entries.slice(0, NAMED_AT_START).map((e) => e.path).join(", ");
  const more = n > NAMED_AT_START ? ` and ${n - NAMED_AT_START} more` : "";
  return `Found ${n} draft ${n === 1 ? "entry" : "entries"}: ${named}${more}`;
}
