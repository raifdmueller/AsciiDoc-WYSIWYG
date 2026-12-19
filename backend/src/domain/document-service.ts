/** Document Service, the domain core (arc42 chapter 5): SUC-03 load and SUC-04 save. */
import {
  checkDocumentPath,
  checkImagePath,
  compareCodePoints,
  isListable,
} from "../../../shared/document-path.ts";
import { comparisonKey, newFilePathProblem } from "../../../shared/new-file-path.ts";
import { imageType } from "../../../shared/image-type.ts";
import { tooManyPixels } from "../../../shared/image-size.ts";
import { MAX_IMAGE_BYTES } from "./image-service.ts";
import type { Change, NewFile, SavingWorkingCopy, Snapshot } from "./working-copy.ts";
import { WorkingCopyFailure } from "./working-copy.ts";

/** VR-05, decision 2026-12-16. */
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
/** REQ-086, decision OQ-R1-4: the editor merges only versions up to this size. */
export const MAX_MERGE_BYTES = 2 * 1024 * 1024;
/** REQ-079: the document list holds at most this many paths. */
export const MAX_LISTED_DOCUMENTS = 10_000;
import { SaveQueue } from "./save-queue.ts";
export { MAX_WAITING_SAVES } from "./save-queue.ts";
/** SUC-11, REQ-111: new files of one save, and their bytes together. */
export const MAX_NEW_FILES = 20;
export const MAX_NEW_FILES_BYTES = 20 * 1024 * 1024;

export type LoadError = "INVALID_PATH" | "NOT_FOUND" | "TOO_LARGE" | "UNSUPPORTED_ENCODING";

/** SUC-03-R3: in Git mode, whether the file is the editor's draft. */
export type DraftMark = "none" | "saved" | "changed-outside";

export type LoadResult =
  | { ok: true; path: string; content: string; revision: string; draft?: DraftMark }
  | { ok: false; error: LoadError };

export type SaveError =
  | "INVALID_PATH"
  | "INVALID_REQUEST"
  | "LENGTH_REQUIRED"
  | "NOT_FOUND"
  | "TOO_LARGE"
  | "CHANGED_ON_DISK"
  | "CHANGED_BY_OTHERS"
  | "WORKING_COPY_NOT_READY"
  | "REMOTE_REJECTED"
  | "REMOTE_UNREACHABLE"
  | "BUSY"
  | "NAME_TAKEN"
  | "LFS"
  | "INVALID_FILE"
  /** SUC-13, BR-54: a first draft of a file that is untracked or differs from `HEAD`. */
  | "DOCUMENT_NOT_CLEAN"
  | "INTERNAL";

/** SUC-11: why a new file was refused (`INVALID_FILE`). */
export type InvalidFileReason =
  | "name"
  | "content"
  | "duplicate"
  | "folder"
  | "ignored"
  | "attributes";

/** SUC-04 in R1: the file as `GET /document` would return it; `revision` belongs to exactly these bytes. */
export interface Version {
  content: string;
  revision: string;
}

export type ListResult =
  | { ok: true; paths: string[]; truncated: boolean }
  | { ok: false; error: "BUSY" | "INTERNAL"; detail?: string };

/**
 * `adopted: false` (SUC-11): the save is on the remote, but the working copy was not brought up to
 * it; `detail` says why, for the log.
 */
export type SaveResult =
  | {
    ok: true;
    revision: string;
    unchanged: boolean;
    adopted?: false;
    detail?: string;
    /** SUC-13: in Git mode, whether the saved file is a draft now. */
    draft?: "none" | "saved";
  }
  | {
    ok: false;
    error: SaveError;
    detail?: string;
    latest?: Version;
    /** SUC-11: the new file a `NAME_TAKEN`, `LFS` or `INVALID_FILE` answer is about. */
    path?: string;
    reason?: InvalidFileReason;
  };

/** SUC-11 step 1: what a refused save input answers, before anything is read or queued. */
export interface InputProblem {
  ok: false;
  error: "INVALID_PATH" | "INVALID_REQUEST" | "TOO_LARGE" | "INVALID_FILE";
  /** `INVALID_FILE`: the new file the answer is about, and why. */
  path?: string;
  reason?: InvalidFileReason;
}

/** SUC-11 step 1: the new files of a save are valid as a whole, or the first problem. */
export function newFilesProblem(files: readonly NewFile[]): InputProblem | null {
  if (files.length > MAX_NEW_FILES) return { ok: false, error: "INVALID_REQUEST" };
  let total = 0;
  for (const f of files) {
    total += f.bytes.length;
    if (f.bytes.length > MAX_IMAGE_BYTES || total > MAX_NEW_FILES_BYTES) {
      return { ok: false, error: "TOO_LARGE" };
    }
  }
  const keys: string[] = [];
  for (const f of files) {
    // VR-01 to VR-03 belong to the request; VR-24 to the file (SUC-11).
    if (!checkImagePath(f.path).ok) return { ok: false, error: "INVALID_REQUEST" };
    // Whether a folder is tracked is checked after the fast-forward (checkNewPath).
    const problem = newFilePathProblem(f.path, () => true);
    if (problem !== null) return invalidFile(f.path, problem);
    const type = imageType(f.path, f.bytes);
    if (type === null || tooManyPixels(type, f.bytes)) return invalidFile(f.path, "content");
    const key = comparisonKey(f.path);
    const clash = keys.some((k) => k === key || key.startsWith(`${k}/`) || k.startsWith(`${key}/`));
    if (clash) return invalidFile(f.path, "duplicate");
    keys.push(key);
  }
  return null;
}

/** SUC-04, SUC-11, SUC-13 step 1: the checks of a save request that need no file access. */
export function saveInputProblem(
  path: string,
  baseRevision: string,
  bytes: Uint8Array,
  files: readonly NewFile[],
): InputProblem | null {
  if (!checkDocumentPath(path).ok) return { ok: false, error: "INVALID_PATH" };
  if (!REVISION.test(baseRevision)) return { ok: false, error: "INVALID_REQUEST" };
  if (bytes.length > MAX_DOCUMENT_BYTES) return { ok: false, error: "TOO_LARGE" };
  return newFilesProblem(files);
}

function invalidFile(path: string, reason: InvalidFileReason): InputProblem {
  return { ok: false, error: "INVALID_FILE", path, reason };
}

const REVISION = /^sha256:[0-9a-f]{64}$/;

export class DocumentService {
  private listing = false;

  constructor(
    private readonly workingCopy: SavingWorkingCopy,
    private readonly queue: SaveQueue = new SaveQueue(),
  ) {}

  /** ARCH-12: no further save fits into the queue; checked before the request body is read. */
  get isBusy(): boolean {
    return this.queue.isBusy;
  }

  async load(path: string): Promise<LoadResult> {
    if (!checkDocumentPath(path).ok) return { ok: false, error: "INVALID_PATH" };
    const file = await this.workingCopy.readDocument(path, MAX_DOCUMENT_BYTES);
    if (file.kind === "not-found") return { ok: false, error: "NOT_FOUND" };
    if (file.kind === "too-large") return { ok: false, error: "TOO_LARGE" };
    const content = decode(file.bytes);
    if (content === null) return { ok: false, error: "UNSUPPORTED_ENCODING" };
    return { ok: true, path, content, revision: await revisionOf(file.bytes) };
  }

  /**
   * SUC-06: tracked documents the writer may open. Checks without file access come first; VR-04
   * runs in path order only until one path more than the limit is accepted (OWASP review S-11).
   */
  async list(): Promise<ListResult> {
    if (this.listing) return { ok: false, error: "BUSY" };
    this.listing = true;
    try {
      const strict = new TextDecoder("utf-8", { fatal: true });
      const candidates: string[] = [];
      for (const raw of await this.workingCopy.listDocuments()) {
        let path: string;
        try {
          path = strict.decode(raw);
        } catch {
          continue; // S-07: a name that is not UTF-8 could be listed but never opened
        }
        if (isListable(path)) candidates.push(path);
      }
      candidates.sort(compareCodePoints);
      const paths: string[] = [];
      for (const path of candidates) {
        if (await this.workingCopy.resolveDocument(path) !== "found") continue;
        paths.push(path);
        if (paths.length > MAX_LISTED_DOCUMENTS) break;
      }
      const truncated = paths.length > MAX_LISTED_DOCUMENTS;
      return { ok: true, paths: paths.slice(0, MAX_LISTED_DOCUMENTS), truncated };
    } catch (e) {
      return { ok: false, error: "INTERNAL", detail: detailOf(e) };
    } finally {
      this.listing = false;
    }
  }

  /**
   * SUC-04, SUC-11: validates, then runs the save behind every earlier one (REQ-031). `files` are
   * new image files that go into the same commit (BR-42).
   */
  save(
    path: string,
    baseRevision: string,
    content: string,
    files: readonly NewFile[] = [],
  ): Promise<SaveResult> {
    const bytes = new TextEncoder().encode(content);
    const invalid = saveInputProblem(path, baseRevision, bytes, files);
    if (invalid !== null) return Promise.resolve(invalid);
    if (this.isBusy) return Promise.resolve({ ok: false, error: "BUSY" });
    return this.queue.run(() => this.saveNow(path, baseRevision, bytes, files));
  }

  private async saveNow(
    path: string,
    base: string,
    bytes: Uint8Array,
    files: readonly NewFile[],
    caughtUp = false,
  ): Promise<SaveResult> {
    const wc = this.workingCopy;
    try {
      const disk = await wc.readDocument(path, MAX_DOCUMENT_BYTES);
      if (disk.kind === "not-found") return { ok: false, error: "NOT_FOUND" };
      if (disk.kind === "too-large") return { ok: false, error: "CHANGED_ON_DISK" };
      const status = await wc.documentStatus(path);
      const unshared = await wc.hasUnsharedCommits();
      // BR-12: a save that already went through reports success again, its new files included.
      if (equal(disk.bytes, bytes) && status === "clean" && !unshared && await this.stored(files)) {
        return { ok: true, revision: await revisionOf(disk.bytes), unchanged: true };
      }
      if (await revisionOf(disk.bytes) !== base) {
        // Fagan F-01: after a save that was not adopted (SUC-11), the base is on the remote and
        // the working copy lags behind. It catches up first, so its old text is no "latest".
        if (!caughtUp && status === "clean" && !unshared && await this.catchUp(path)) {
          return await this.saveNow(path, base, bytes, files, true);
        }
        return await this.conflict(path, "CHANGED_ON_DISK", () => status === "clean" && !unshared);
      }
      if (status !== "clean" || unshared) return { ok: false, error: "WORKING_COPY_NOT_READY" };
      return await this.publish(wc, path, base, bytes, files);
    } catch (e) {
      return { ok: false, error: "INTERNAL", detail: detailOf(e) };
    }
  }

  /** SUC-04 steps 5 to 9, with one retry after an outdated push (REQ-034). */
  private async publish(
    wc: SavingWorkingCopy,
    path: string,
    base: string,
    bytes: Uint8Array,
    files: readonly NewFile[],
  ): Promise<SaveResult> {
    for (let attempt = 1;; attempt++) {
      if (await wc.fetch() === "unreachable") return { ok: false, error: "REMOTE_UNREACHABLE" };
      const incoming = await wc.incoming(path);
      if (incoming.touchesDocument) {
        // REQ-019: take the newer version over where possible, so "Load the latest version" reads it.
        const forwarded = await wc.fastForward();
        return await this.conflict(
          path,
          "CHANGED_BY_OTHERS",
          async () => forwarded && await this.isClean(path),
        );
      }
      if (incoming.commits > 0 && !(await wc.fastForward())) {
        return { ok: false, error: "WORKING_COPY_NOT_READY" };
      }
      const current = await wc.readDocument(path, MAX_DOCUMENT_BYTES);
      if (current.kind === "not-found") return { ok: false, error: "NOT_FOUND" };
      if (current.kind === "too-large") return { ok: false, error: "CHANGED_ON_DISK" };
      if (equal(current.bytes, bytes) && await this.stored(files)) {
        return { ok: true, revision: await revisionOf(current.bytes), unchanged: true };
      }
      // Fagan F-02: fetch and fast-forward took time; check disk and branch again right before writing.
      if (await revisionOf(current.bytes) !== base) {
        return await this.conflict(path, "CHANGED_ON_DISK", () => this.isClean(path));
      }
      if (await wc.documentStatus(path) !== "clean" || await wc.hasUnsharedCommits()) {
        return { ok: false, error: "WORKING_COPY_NOT_READY" };
      }
      // SUC-11: after the fast-forward, so that files that arrived with it count.
      const checked = await this.checkNewPaths(wc, files);
      if (!Array.isArray(checked)) return checked;
      if (equal(current.bytes, bytes) && checked.length === 0) {
        return { ok: true, revision: await revisionOf(current.bytes), unchanged: true };
      }
      const snapshot = await wc.snapshot();
      const outcome = await this.preparePushAdopt(
        wc,
        snapshot,
        path,
        current.bytes,
        bytes,
        checked,
      );
      if (outcome !== "outdated") return outcome;
      if (attempt === 2) return { ok: false, error: "REMOTE_REJECTED" };
    }
  }

  /**
   * SUC-04 in R1, REQ-078: a conflict carries the latest version, read by `load` (BR-15, VR-01 to
   * VR-05), only if a save of a merged version could pass the working copy rules (A-09) and the
   * editor would merge it (REQ-086). A failure while checking or reading leaves latest out: the
   * answer stays a conflict (Fagan C-07).
   */
  private async conflict(
    path: string,
    error: "CHANGED_ON_DISK" | "CHANGED_BY_OTHERS",
    mergeable: () => boolean | Promise<boolean>,
  ): Promise<SaveResult> {
    try {
      if (!(await mergeable())) return { ok: false, error };
      const loaded = await this.load(path);
      if (!loaded.ok || new TextEncoder().encode(loaded.content).length > MAX_MERGE_BYTES) {
        return { ok: false, error };
      }
      return { ok: false, error, latest: { content: loaded.content, revision: loaded.revision } };
    } catch {
      return { ok: false, error };
    }
  }

  /**
   * BR-12: every new file is already committed with these bytes. A file that only sits in the
   * working tree, untracked or changed, is not stored: the commit would name a missing picture.
   */
  private async stored(files: readonly NewFile[]): Promise<boolean> {
    for (const f of files) {
      const found = await this.workingCopy.readImage(f.path, MAX_IMAGE_BYTES);
      if (found.kind !== "found" || !equal(found.bytes, f.bytes)) return false;
      if (await this.workingCopy.documentStatus(f.path) !== "clean") return false;
    }
    return true;
  }

  /**
   * SUC-11 "check new paths": the files still to write, or why the save is refused. A name taken
   * by a file with identical bytes counts as stored (BR-38: the backend never renames). The local
   * configuration is read again first (REQ-047).
   */
  private async checkNewPaths(
    wc: SavingWorkingCopy,
    files: readonly NewFile[],
  ): Promise<NewFile[] | SaveResult> {
    if (files.length === 0) return [];
    const readiness = await wc.readiness();
    if (!readiness.ready) {
      return { ok: false, error: "WORKING_COPY_NOT_READY", detail: readiness.reason };
    }
    const toWrite: NewFile[] = [];
    for (const f of files) {
      const state = await wc.checkNewPath(f.path);
      if (state.kind === "free") toWrite.push(f);
      else if (state.kind === "lfs") return { ok: false, error: "LFS", path: f.path };
      else if (state.kind === "refused") return invalidFile(f.path, state.reason);
      else if (state.existing !== f.path || !(await this.stored([f]))) {
        return { ok: false, error: "NAME_TAKEN", path: f.path };
      }
    }
    return toWrite;
  }

  /** Fetches and fast-forwards a clean working copy; false if there was nothing to take over. */
  private async catchUp(path: string): Promise<boolean> {
    const wc = this.workingCopy;
    if (await wc.fetch() === "unreachable") return false;
    const incoming = await wc.incoming(path);
    return incoming.commits > 0 && await wc.fastForward();
  }

  private async isClean(path: string): Promise<boolean> {
    const wc = this.workingCopy;
    return await wc.documentStatus(path) === "clean" && !(await wc.hasUnsharedCommits());
  }

  /**
   * SUC-11 prepare, push, adopt (ADR-012, BR-42): nothing in the working copy changes before the
   * remote accepted the commit, so a failure leaves nothing to undo. Once accepted, the save counts
   * as done, also if the working copy cannot take it over (`adopted: false`).
   */
  private async preparePushAdopt(
    wc: SavingWorkingCopy,
    snapshot: Snapshot,
    path: string,
    before: Uint8Array,
    bytes: Uint8Array,
    files: readonly NewFile[],
  ): Promise<SaveResult | "outdated"> {
    const changes: Change[] = [
      { kind: "document", path, bytes },
      ...files.map((f) => ({ kind: "new-file" as const, path: f.path, bytes: f.bytes })),
    ];
    const prepared = await wc.prepareCommit(snapshot.head, changes, `Update ${path}`);
    if (prepared.kind === "not-found") return { ok: false, error: "NOT_FOUND" };
    if (prepared.kind === "taken") return { ok: false, error: "NAME_TAKEN", path: prepared.path };
    if (prepared.kind !== "prepared") {
      return { ok: false, error: "WORKING_COPY_NOT_READY", detail: prepared.kind };
    }
    // Fagan F-02: a commit made meanwhile in the clone is neither pushed past nor dropped.
    if ((await wc.snapshot()).head !== snapshot.head) {
      return {
        ok: false,
        error: "WORKING_COPY_NOT_READY",
        detail: "the branch moved during the save",
      };
    }
    const pushed = await this.push(wc, prepared.commit, bytes);
    if (pushed === "outdated" || !pushed.ok) return pushed;
    try {
      if (await wc.adopt(path, prepared.commit, prepared.parent, before, bytes, files)) {
        return pushed;
      }
      return { ...pushed, adopted: false, detail: "the working copy changed during the save" };
    } catch (e) {
      return { ...pushed, adopted: false, detail: `not adopted: ${detailOf(e)}` };
    }
  }

  private async push(
    wc: SavingWorkingCopy,
    commit: string,
    bytes: Uint8Array,
  ): Promise<SaveResult | "outdated"> {
    const push = await wc.push(commit, { kind: "upstream" });
    if (push.kind === "accepted") {
      return { ok: true, revision: await revisionOf(new Uint8Array(bytes)), unchanged: false };
    }
    if (push.kind === "moved") return "outdated";
    if (push.kind === "unreachable") return { ok: false, error: "REMOTE_UNREACHABLE" };
    return { ok: false, error: "REMOTE_REJECTED" };
  }
}

/** Revision (glossary): `sha256:` and the lowercase hex SHA-256 of the file bytes. */
export async function revisionOf(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return "sha256:" + [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function decode(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

export function equal(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

export function detailOf(e: unknown): string {
  return e instanceof WorkingCopyFailure ? e.detail : e instanceof Error ? e.name : "unknown";
}
