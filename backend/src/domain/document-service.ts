/** Document Service, the domain core (arc42 chapter 5): SUC-03 load and SUC-04 save. */
import { checkDocumentPath } from "./document-path.ts";
import type { SavingWorkingCopy, Snapshot } from "./working-copy.ts";
import { WorkingCopyFailure } from "./working-copy.ts";

/** VR-05, decision 2026-12-16. */
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
/** ARCH-12: saves waiting behind the running one. */
export const MAX_WAITING_SAVES = 8;

export type LoadError = "INVALID_PATH" | "NOT_FOUND" | "TOO_LARGE" | "UNSUPPORTED_ENCODING";

export type LoadResult =
  | { ok: true; path: string; content: string; revision: string }
  | { ok: false; error: LoadError };

export type SaveError =
  | "INVALID_PATH"
  | "INVALID_REQUEST"
  | "NOT_FOUND"
  | "TOO_LARGE"
  | "CHANGED_ON_DISK"
  | "CHANGED_BY_OTHERS"
  | "WORKING_COPY_NOT_READY"
  | "REMOTE_REJECTED"
  | "REMOTE_UNREACHABLE"
  | "BUSY"
  | "INTERNAL";

export type SaveResult =
  | { ok: true; revision: string; unchanged: boolean }
  | { ok: false; error: SaveError; detail?: string };

const REVISION = /^sha256:[0-9a-f]{64}$/;

export class DocumentService {
  private queue: Promise<unknown> = Promise.resolve();
  private waiting = 0;

  constructor(private readonly workingCopy: SavingWorkingCopy) {}

  /** ARCH-12: no further save fits into the queue; checked before the request body is read. */
  get isBusy(): boolean {
    return this.waiting >= MAX_WAITING_SAVES;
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

  /** SUC-04: validates, then runs the save behind every earlier one (REQ-031). */
  save(path: string, baseRevision: string, content: string): Promise<SaveResult> {
    if (!checkDocumentPath(path).ok) return Promise.resolve({ ok: false, error: "INVALID_PATH" });
    if (!REVISION.test(baseRevision)) {
      return Promise.resolve({ ok: false, error: "INVALID_REQUEST" });
    }
    const bytes = new TextEncoder().encode(content);
    if (bytes.length > MAX_DOCUMENT_BYTES) {
      return Promise.resolve({ ok: false, error: "TOO_LARGE" });
    }
    if (this.isBusy) return Promise.resolve({ ok: false, error: "BUSY" });
    this.waiting++;
    const run = this.queue.then(() => {
      this.waiting--;
      return this.saveNow(path, baseRevision, bytes);
    });
    this.queue = run.catch(() => {});
    return run;
  }

  private async saveNow(path: string, base: string, bytes: Uint8Array): Promise<SaveResult> {
    const wc = this.workingCopy;
    try {
      const disk = await wc.readDocument(path, MAX_DOCUMENT_BYTES);
      if (disk.kind === "not-found") return { ok: false, error: "NOT_FOUND" };
      if (disk.kind === "too-large") return { ok: false, error: "CHANGED_ON_DISK" };
      const status = await wc.documentStatus(path);
      const unshared = await wc.hasUnsharedCommits();
      // BR-12: a save that already went through reports success again.
      if (equal(disk.bytes, bytes) && status === "clean" && !unshared) {
        return { ok: true, revision: await revisionOf(disk.bytes), unchanged: true };
      }
      if (await revisionOf(disk.bytes) !== base) return { ok: false, error: "CHANGED_ON_DISK" };
      if (status !== "clean" || unshared) return { ok: false, error: "WORKING_COPY_NOT_READY" };
      return await this.publish(wc, path, base, bytes);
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
  ): Promise<SaveResult> {
    for (let attempt = 1;; attempt++) {
      if (await wc.fetch() === "unreachable") return { ok: false, error: "REMOTE_UNREACHABLE" };
      const incoming = await wc.incoming(path);
      if (incoming.touchesDocument) {
        // REQ-019: take the newer version over where possible, so "Load the latest version" reads it.
        await wc.fastForward();
        return { ok: false, error: "CHANGED_BY_OTHERS" };
      }
      if (incoming.commits > 0 && !(await wc.fastForward())) {
        return { ok: false, error: "WORKING_COPY_NOT_READY" };
      }
      const current = await wc.readDocument(path, MAX_DOCUMENT_BYTES);
      if (current.kind === "not-found") return { ok: false, error: "NOT_FOUND" };
      if (current.kind === "too-large") return { ok: false, error: "CHANGED_ON_DISK" };
      if (equal(current.bytes, bytes)) {
        return { ok: true, revision: await revisionOf(current.bytes), unchanged: true };
      }
      // Fagan F-02: fetch and fast-forward took time; check disk and branch again right before writing.
      if (await revisionOf(current.bytes) !== base) return { ok: false, error: "CHANGED_ON_DISK" };
      if (await wc.documentStatus(path) !== "clean" || await wc.hasUnsharedCommits()) {
        return { ok: false, error: "WORKING_COPY_NOT_READY" };
      }
      const snapshot = await wc.snapshot();
      const outcome = await this.commitAndPush(wc, snapshot, path, bytes);
      if (outcome !== "outdated") return outcome;
      if (attempt === 2) return { ok: false, error: "REMOTE_REJECTED" };
    }
  }

  /** SUC-04 steps 8 and 9; every failure restores (BR-08), but never over a commit made meanwhile. */
  private async commitAndPush(
    wc: SavingWorkingCopy,
    snapshot: Snapshot,
    path: string,
    bytes: Uint8Array,
  ): Promise<SaveResult | "outdated"> {
    let committed: { commit: string; parent: string } | null = null;
    let result: SaveResult | "outdated";
    try {
      const commit = await wc.writeAndCommit(path, bytes, `Update ${path}`);
      if (commit.kind === "no-identity") result = { ok: false, error: "WORKING_COPY_NOT_READY" };
      else if (commit.kind === "not-found") result = { ok: false, error: "NOT_FOUND" };
      else {
        committed = commit;
        result = commit.parent === snapshot.head ? await this.push(wc, commit.commit, bytes) : {
          ok: false,
          error: "WORKING_COPY_NOT_READY",
          detail: "the branch moved during the save",
        };
        if (result !== "outdated" && result.ok) return result;
      }
    } catch (e) {
      result = { ok: false, error: "INTERNAL", detail: detailOf(e) };
    }
    try {
      await wc.restore(path, committed?.parent ?? snapshot.head, committed?.commit ?? null);
    } catch (e) {
      return { ok: false, error: "WORKING_COPY_NOT_READY", detail: `not restored: ${detailOf(e)}` };
    }
    return result;
  }

  private async push(
    wc: SavingWorkingCopy,
    commit: string,
    bytes: Uint8Array,
  ): Promise<SaveResult | "outdated"> {
    const push = await wc.push(commit);
    if (push === "accepted") {
      return { ok: true, revision: await revisionOf(new Uint8Array(bytes)), unchanged: false };
    }
    if (push === "outdated") return "outdated";
    if (push === "unreachable") return { ok: false, error: "REMOTE_UNREACHABLE" };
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

function equal(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function detailOf(e: unknown): string {
  return e instanceof WorkingCopyFailure ? e.detail : e instanceof Error ? e.name : "unknown";
}
