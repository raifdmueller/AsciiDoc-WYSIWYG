/**
 * Draft Service (ADR-014): Git-mode saves write drafts into the working tree and record them
 * (SUC-13), and the document answer says whether a file is a draft (SUC-03-R3). Nothing is
 * committed or pushed; the index, `HEAD` and the remote never change (BR-46, BR-47).
 */
import { MAX_IMAGE_BYTES } from "./image-service.ts";
import { comparisonKey } from "../../../shared/new-file-path.ts";
import {
  type DocumentEntry,
  type DraftEntry,
  type DraftStore,
  type PictureEntry,
  reconcile,
  stateOf,
} from "./draft-record.ts";
import {
  detailOf,
  type DraftMark,
  equal,
  MAX_DOCUMENT_BYTES,
  MAX_WAITING_SAVES,
  revisionOf,
  saveInputProblem,
  type SaveResult,
} from "./document-service.ts";
import type { DraftingWorkingCopy, NewFile } from "./working-copy.ts";

const sha256 = async (bytes: Uint8Array) =>
  (await revisionOf(bytes as Uint8Array<ArrayBuffer>)).slice("sha256:".length);

export class DraftService {
  private queue: Promise<unknown> = Promise.resolve();
  private waiting = 0;

  constructor(
    private readonly workingCopy: DraftingWorkingCopy,
    private readonly store: DraftStore,
    private readonly log: (line: string) => void = () => {},
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** ARCH-12: no further save fits into the queue. */
  get isBusy(): boolean {
    return this.waiting >= MAX_WAITING_SAVES;
  }

  /** SUC-13: validates, then saves behind every earlier save (REQ-031). */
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
    this.waiting++;
    const run = this.queue.then(() => {
      this.waiting--;
      return this.saveNow(path, baseRevision, bytes, files);
    });
    this.queue = run.catch(() => {});
    return run;
  }

  /** SUC-03-R3: whether the file at `path`, as it is now, is the editor's draft (BR-45). */
  async draftOf(path: string, bytes: Uint8Array): Promise<DraftMark> {
    const read = await this.store.read();
    if (read === "linked") return "none";
    const entry = documentEntry(read.entries, path);
    if (entry === undefined) return "none";
    // A pending entry counts once its file has its bytes (BR-55); reading writes nothing.
    const state = stateOf(entry, await sha256(bytes));
    return state === "saved" ? "saved" : entry.pending ? "none" : "changed-outside";
  }

  private async saveNow(
    path: string,
    base: string,
    bytes: Uint8Array,
    files: readonly NewFile[],
  ): Promise<SaveResult> {
    const wc = this.workingCopy;
    try {
      const entries = await this.reconciled();
      if (entries === "linked") {
        return { ok: false, error: "WORKING_COPY_NOT_READY", detail: "draft record is a link" };
      }
      const entry = documentEntry(entries, path);
      // BR-54: a draft starts from a file that equals HEAD in the working tree and the index.
      if (entry === undefined && await wc.headState(path) !== "clean") {
        return { ok: false, error: "DOCUMENT_NOT_CLEAN" };
      }
      const disk = await wc.readDocument(path, MAX_DOCUMENT_BYTES);
      if (disk.kind === "not-found") return { ok: false, error: "NOT_FOUND" };
      if (disk.kind === "too-large") return { ok: false, error: "CHANGED_ON_DISK" };
      if (await revisionOf(disk.bytes) !== base) return this.changedOnDisk(path);
      if (equal(disk.bytes, bytes) && files.length === 0) {
        return await this.unchanged(entries, entry, path, bytes);
      }
      const toWrite = await this.checkNewPaths(files, entries);
      if (!Array.isArray(toWrite)) return toWrite;

      const git = await wc.gitState();
      const head = (await wc.snapshot()).head;
      const time = this.now().toISOString();
      const added: DraftEntry[] = [{
        kind: "document",
        path,
        sha256: await sha256(bytes),
        branch: git.branch,
        upstream: git.upstream,
        baseCommit: entry?.baseCommit ?? head,
        time,
        pending: true,
      }];
      for (const f of toWrite) {
        const picture: PictureEntry = {
          kind: "picture",
          path: f.path,
          sha256: await sha256(f.bytes),
          branch: git.branch,
          time,
          pending: true,
        };
        added.push(picture);
      }
      const replaced = new Set(added.map((e) => comparisonKey(e.path)));
      const others = entries.filter((e) => !replaced.has(comparisonKey(e.path)));
      // Record first (SUC-13): a backend that stops after this leaves a pending entry only.
      if (await this.store.write([...others, ...added]) === "linked") {
        return { ok: false, error: "WORKING_COPY_NOT_READY", detail: "draft record is a link" };
      }
      let written: "written" | "changed";
      try {
        written = await wc.writeDraft(path, disk.bytes, bytes, toWrite);
      } catch (e) {
        await this.restoreRecord(entries);
        return { ok: false, error: "INTERNAL", detail: detailOf(e) };
      }
      if (written === "changed") {
        await this.restoreRecord(entries);
        return await this.changedOnDisk(path);
      }
      await this.store.write([...others, ...added.map((e) => ({ ...e, pending: false }))]);
      return {
        ok: true,
        revision: await revisionOf(bytes as Uint8Array<ArrayBuffer>),
        unchanged: false,
        draft: "saved",
      };
    } catch (e) {
      return { ok: false, error: "INTERNAL", detail: detailOf(e) };
    }
  }

  /**
   * SUC-13 "Unchanged": nothing is written. A draft changed outside is recorded again for the file
   * as it is now, with `HEAD` as its base (SM-04).
   */
  private async unchanged(
    entries: DraftEntry[],
    entry: DocumentEntry | undefined,
    path: string,
    bytes: Uint8Array,
  ): Promise<SaveResult> {
    const revision = await revisionOf(bytes as Uint8Array<ArrayBuffer>);
    if (entry === undefined) return { ok: true, revision, unchanged: true, draft: "none" };
    const hash = await sha256(bytes);
    if (entry.sha256 !== hash) {
      const head = (await this.workingCopy.snapshot()).head;
      const again: DocumentEntry = {
        ...entry,
        path,
        sha256: hash,
        baseCommit: head,
        time: this.now().toISOString(),
        pending: false,
      };
      const written = await this.store.write(entries.map((e) => e === entry ? again : e));
      if (written === "linked") {
        return { ok: false, error: "WORKING_COPY_NOT_READY", detail: "draft record is a link" };
      }
    }
    return { ok: true, revision, unchanged: true, draft: "saved" };
  }

  /**
   * SUC-13 "check new paths", against `HEAD`, the index and the working tree, without a fetch. A
   * name holding exactly these bytes, as a picture entry of the editor or committed, counts as
   * stored (D-R3-14); the configuration is read again first (REQ-047).
   */
  private async checkNewPaths(
    files: readonly NewFile[],
    entries: readonly DraftEntry[],
  ): Promise<NewFile[] | SaveResult> {
    if (files.length === 0) return [];
    const wc = this.workingCopy;
    const readiness = await wc.readiness("git");
    if (!readiness.ready) {
      return { ok: false, error: "WORKING_COPY_NOT_READY", detail: readiness.reason };
    }
    const toWrite: NewFile[] = [];
    for (const f of files) {
      const state = await wc.checkNewPath(f.path);
      if (state.kind === "free") toWrite.push(f);
      else if (state.kind === "lfs") return { ok: false, error: "LFS", path: f.path };
      else if (state.kind === "refused") {
        return { ok: false, error: "INVALID_FILE", path: f.path, reason: state.reason };
      } else if (state.existing !== f.path || !(await this.stored(f, entries))) {
        return { ok: false, error: "NAME_TAKEN", path: f.path };
      }
    }
    return toWrite;
  }

  private async stored(f: NewFile, entries: readonly DraftEntry[]): Promise<boolean> {
    const found = await this.workingCopy.readImage(f.path, MAX_IMAGE_BYTES);
    if (found.kind !== "found" || !equal(found.bytes, f.bytes)) return false;
    const hash = await sha256(f.bytes);
    const key = comparisonKey(f.path);
    const own = entries.some((e) =>
      e.kind === "picture" && comparisonKey(e.path) === key && e.sha256 === hash
    );
    return own || await this.workingCopy.headState(f.path) === "clean";
  }

  /** SUC-04: the file as it is now, for the editor to merge with (`latest`). */
  private async changedOnDisk(path: string): Promise<SaveResult> {
    const disk = await this.workingCopy.readDocument(path, MAX_DOCUMENT_BYTES);
    if (disk.kind !== "found") return { ok: false, error: "CHANGED_ON_DISK" };
    let content: string;
    try {
      content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(disk.bytes);
    } catch {
      return { ok: false, error: "CHANGED_ON_DISK" };
    }
    return {
      ok: false,
      error: "CHANGED_ON_DISK",
      latest: { content, revision: await revisionOf(disk.bytes) },
    };
  }

  /** BR-55: the record's entries with pending entries confirmed or dropped, written if that changed them. */
  private async reconciled(): Promise<DraftEntry[] | "linked"> {
    const read = await this.store.read();
    if (read === "linked") return "linked";
    for (const problem of read.problems) this.log(`draft record: ${problem}`);
    const hashes = new Map<string, string | null>();
    for (const entry of read.entries.filter((e) => e.pending)) {
      const file = entry.kind === "document"
        ? await this.workingCopy.readDocument(entry.path, MAX_DOCUMENT_BYTES)
        : await this.workingCopy.readImage(entry.path, MAX_IMAGE_BYTES);
      hashes.set(entry.path, file.kind === "found" ? await sha256(file.bytes) : null);
    }
    const result = reconcile(read.entries, (path) => hashes.get(path) ?? null);
    if (result.changed && await this.store.write(result.entries) === "linked") return "linked";
    return result.entries;
  }

  /** After a failed write the record goes back to what it was; a failure here leaves pending entries, which reconciliation drops. */
  private async restoreRecord(entries: readonly DraftEntry[]): Promise<void> {
    try {
      await this.store.write(entries);
    } catch (e) {
      this.log(`draft record not restored: ${detailOf(e)}`);
    }
  }
}

function documentEntry(entries: readonly DraftEntry[], path: string): DocumentEntry | undefined {
  const key = comparisonKey(path);
  return entries.find((e): e is DocumentEntry =>
    e.kind === "document" && comparisonKey(e.path) === key
  );
}
