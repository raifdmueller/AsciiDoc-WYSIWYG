/**
 * Draft Service (ADR-014): Git-mode saves write drafts into the working tree and record them
 * (SUC-13), and the document answer says whether a file is a draft (SUC-03-R3). Nothing is
 * committed or pushed; the index, `HEAD` and the remote never change (BR-46, BR-47).
 */
import { MAX_IMAGE_BYTES } from "./image-service.ts";
import { comparisonKey } from "../../../shared/new-file-path.ts";
import {
  checkDocumentPath,
  checkImagePath,
  compareCodePoints,
} from "../../../shared/document-path.ts";
import { referencedPictures } from "../../../shared/picture-references.ts";
import {
  type DocumentEntry,
  type DraftEntry,
  type DraftState,
  type DraftStore,
  type PictureEntry,
  type PreviousEntry,
  reconcile,
  stateOf,
} from "./draft-record.ts";
import {
  detailOf,
  type DraftMark,
  equal,
  MAX_DOCUMENT_BYTES,
  revisionOf,
  saveInputProblem,
  type SaveResult,
} from "./document-service.ts";
import type {
  Change,
  NewFile,
  PublishingWorkingCopy,
  PublishTarget,
  PushTarget,
} from "./working-copy.ts";
import { displayRemote, UNNAMED_REMOTE } from "./remote-display.ts";
import { SaveQueue } from "./save-queue.ts";
import type { HandoverDrafts } from "./handover.ts";
import {
  type ChangedDocument,
  checkPublishRequest,
  cleanReason,
  logged,
  MAX_CHANGED_DOCUMENTS,
  overBudget,
  type PublishFailure,
  type PublishRequest,
  type PublishResult,
} from "./publish.ts";

/** A full commit ID, SHA-1 or SHA-256, as `git rev-parse` writes it. */
const COMMIT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

const sha256 = async (bytes: Uint8Array) =>
  (await revisionOf(bytes as Uint8Array<ArrayBuffer>)).slice("sha256:".length);

/** SUC-14: one draft as the list shows it; `pictures` for documents, `unused` for pictures. */
export interface DraftListing {
  kind: "document" | "picture";
  path: string;
  state: DraftState;
  /** The revision of the bytes the editor wrote. */
  revision: string;
  branch: string | null;
  savedAt: string;
  pictures?: string[];
  unused?: boolean;
}

export type DraftListResult =
  | { ok: true; drafts: DraftListing[] }
  | { ok: false; error: "WORKING_COPY_NOT_READY" | "INTERNAL" | "BUSY"; detail?: string };

export type DiscardError =
  | "INVALID_PATH"
  | "INVALID_REQUEST"
  | "NO_DRAFT"
  | "DRAFT_CHANGED"
  | "PICTURE_IN_USE"
  | "WORKING_COPY_NOT_READY"
  | "INTERNAL"
  | "BUSY";

export type DiscardResult =
  | { ok: true; restored: boolean }
  | { ok: false; error: DiscardError; detail?: string };

const REVISION = /^sha256:[0-9a-f]{64}$/;

/** BR-82, BR-129, BR-130: paths, branch, commit and outcome; never message or content. */
function publishLine(
  paths: readonly string[],
  branch: string | undefined,
  result: PublishResult,
): string {
  const outcome = !result.ok
    ? undefined
    : result.reason === undefined && !result.adopted
    ? `${result.commit} to new branch ${logged(result.branch)}`
    : `${result.commit} ${result.adopted ? "adopted" : `not adopted (${result.reason})`}`;
  const failed = result.ok
    ? ""
    : result.error === "REMOTE_REJECTED"
    ? `${result.error} (${logged(result.reason)})`
    : result.error;
  const on = branch === undefined ? "" : ` on ${logged(branch)}`;
  return `publish ${paths.map(logged).join(", ")}${on}: ${outcome ?? failed}`;
}

export class DraftService implements HandoverDrafts {
  constructor(
    private readonly workingCopy: PublishingWorkingCopy,
    private readonly store: DraftStore,
    private readonly log: (line: string) => void = () => {},
    private readonly now: () => Date = () => new Date(),
    private readonly queue: SaveQueue = new SaveQueue(),
  ) {}

  /** ARCH-12: no further save fits into the queue. */
  get isBusy(): boolean {
    return this.queue.isBusy;
  }

  /**
   * SUC-13: validates, then saves behind every earlier save (REQ-031). `mergedWith`: the latest
   * version the editor merged the draft with (UC-14 3b); it becomes the draft's base commit.
   */
  save(
    path: string,
    baseRevision: string,
    content: string,
    files: readonly NewFile[] = [],
    mergedWith?: string,
  ): Promise<SaveResult> {
    const bytes = new TextEncoder().encode(content);
    const invalid = saveInputProblem(path, baseRevision, bytes, files);
    if (invalid !== null) return Promise.resolve(invalid);
    if (this.isBusy) return Promise.resolve({ ok: false, error: "BUSY" });
    return this.enqueue(() => this.saveNow(path, baseRevision, bytes, files, mergedWith));
  }

  /**
   * SUC-14: the drafts, reconciled first (BR-55), sorted by path; behind every earlier save. A full
   * queue refuses the list too (BR-138), so polling clients cannot pile up waiting requests.
   */
  list(): Promise<DraftListResult> {
    if (this.isBusy) return Promise.resolve({ ok: false, error: "BUSY" });
    return this.enqueue(async () => {
      try {
        const entries = await this.reconciled();
        if (entries === "linked") {
          return { ok: false, error: "WORKING_COPY_NOT_READY", detail: "draft record is a link" };
        }
        return { ok: true, drafts: await this.listings(entries) };
      } catch (e) {
        return { ok: false, error: "INTERNAL", detail: detailOf(e) };
      }
    });
  }

  /**
   * SUC-15: discards a document's draft or an unused picture, behind every earlier save. A file
   * that still holds the recorded bytes returns to `HEAD` (a picture is removed); any other file
   * stays as it is (BR-46). The entry goes; a document's pictures stay (BR-107).
   */
  discard(path: string, revision: string): Promise<DiscardResult> {
    if (!checkDocumentPath(path).ok && !checkImagePath(path).ok) {
      return Promise.resolve({ ok: false, error: "INVALID_PATH" });
    }
    if (!REVISION.test(revision)) return Promise.resolve({ ok: false, error: "INVALID_REQUEST" });
    if (this.isBusy) return Promise.resolve({ ok: false, error: "BUSY" });
    return this.enqueue(async () => {
      try {
        return await this.discardNow(path, revision);
      } catch (e) {
        return { ok: false, error: "INTERNAL", detail: detailOf(e) };
      }
    });
  }

  /**
   * SUC-16: commits the chosen drafts and the pictures they refer to with the writer's message and
   * pushes them to the upstream branch, behind every earlier save, list and discard (BR-75). Until
   * the remote accepted, nothing in the clone or the record changes (BR-48).
   */
  publish(command: PublishRequest): Promise<PublishResult> {
    const request = checkPublishRequest(command);
    if ("ok" in request) return Promise.resolve(request);
    if (this.isBusy) return Promise.resolve({ ok: false, error: "BUSY" });
    return this.enqueue(async () => {
      let result: PublishResult;
      const seen: { branch?: string } = {};
      try {
        result = await this.publishNow(request, seen);
      } catch (e) {
        result = { ok: false, error: "INTERNAL", detail: detailOf(e) };
      }
      this.log(publishLine(request.paths, seen.branch, result));
      return result;
    });
  }

  private async publishNow(
    { paths, message, branch }: PublishRequest,
    seen: { branch?: string },
  ): Promise<PublishResult> {
    const wc = this.workingCopy;
    if (branch !== undefined && !(await wc.branchNameValid(branch))) {
      return { ok: false, error: "INVALID_REQUEST", detail: "branch: check-ref-format" };
    }
    const entries = await this.reconciled();
    if (entries === "linked") {
      return { ok: false, error: "WORKING_COPY_NOT_READY", detail: "draft record is a link" };
    }
    const target = await wc.publishTarget();
    if (target === null) return { ok: false, error: "NO_BRANCH" };
    seen.branch = target.branch;
    const chosen: DocumentEntry[] = [];
    for (const path of paths) {
      const entry = documentEntry(entries, path);
      if (entry === undefined) return { ok: false, error: "NOT_A_DRAFT", path };
      chosen.push(entry);
    }
    // Step 2, BR-89: drafts of another branch or upstream never go to this one.
    const elsewhere = chosen.filter((e) =>
      e.branch !== target.branch || e.upstream !== target.upstream
    );
    if (elsewhere.length > 0) {
      return {
        ok: false,
        error: "TARGET_CHANGED",
        paths: elsewhere.map((e) => e.path),
        branch: target.branch,
      };
    }
    const items = await this.changeSet(chosen, entries);
    if (!Array.isArray(items)) return items;
    const changes = items.map((i) => i.change);
    const pushed = await this.commitAndPush(target, chosen, changes, message, branch);
    if (!pushed.ok) return pushed;
    // The remote accepted (BR-81): from here on the publish counts.
    if (pushed.to === "new-branch") {
      return this.endNewBranch(target, branch!, pushed.commit, entries, items);
    }
    // BR-107: a published picture another draft refers to stays in the working tree.
    const shared = await this.picturesReferredBy(entries, items);
    const adoption = await this.adopt(target.branch, pushed.commit, items, shared);
    await this.removeEntries(entries, items);
    return { ok: true, commit: pushed.commit, branch: target.branch, ...adoption };
  }

  /**
   * SUC-16 after a push to a new branch (D-R3-5, BR-108): the clone keeps its branch; each
   * published document that still has its recorded bytes returns to `HEAD`, and its entry goes.
   * Pictures stay in the working tree and in the record, as unused picture entries.
   */
  private async endNewBranch(
    target: PublishTarget,
    branch: string,
    commit: string,
    entries: readonly DraftEntry[],
    items: readonly Published[],
  ): Promise<PublishResult> {
    const documents = items.filter((i) => i.entry.kind === "document");
    await this.restorePublished(documents);
    await this.removeEntries(entries, documents);
    return { ok: true, commit, branch, adopted: false, remote: await this.remoteName(target) };
  }

  /** T-029: the remote by its allow-list; a failure to read it never undoes the publish (BR-81). */
  private async remoteName(target: PublishTarget): Promise<string> {
    try {
      const url = await this.workingCopy.remoteUrl(target.branch);
      return url === null ? UNNAMED_REMOTE : displayRemote(url);
    } catch (e) {
      this.log(`publish: remote not read: ${detailOf(e)}`);
      return UNNAMED_REMOTE;
    }
  }

  /** The record without the published entries; a failure leaves them to BR-97. */
  private async removeEntries(entries: readonly DraftEntry[], items: readonly Published[]) {
    const published = new Set(items.map((i) => i.entry.path));
    try {
      if (await this.store.write(entries.filter((e) => !published.has(e.path))) === "linked") {
        this.log("publish: draft record is a link; entries kept");
      }
    } catch (e) {
      // BR-81: the publish counts; the next reconciliation drops the entries (BR-97).
      this.log(`publish: entries not removed: ${detailOf(e)}`);
    }
  }

  /**
   * Step 3, BR-47: each chosen document and each picture entry it refers to, read once and checked
   * against its entry; the commit is built from these bytes only.
   */
  private async changeSet(
    chosen: readonly DocumentEntry[],
    entries: readonly DraftEntry[],
  ): Promise<Published[] | PublishResult> {
    const pictureEntries = entries.filter((e): e is PictureEntry => e.kind === "picture");
    const picturePaths = new Set(pictureEntries.map((e) => e.path));
    const items: Published[] = [];
    const changed: string[] = [];
    const referred = new Set<string>();
    // S-05: the budget holds while reading, so at most one file more than 64 MiB is in memory.
    const tooLarge = () => overBudget(items.map((i) => i.change.bytes.length));
    for (const entry of chosen) {
      const bytes = await this.fileOf(entry);
      if (bytes === null || await sha256(bytes) !== entry.sha256) {
        changed.push(entry.path);
        continue;
      }
      items.push({ entry, change: { kind: "document", path: entry.path, bytes } });
      if (tooLarge()) return { ok: false, error: "TOO_LARGE" };
      const text = new TextDecoder().decode(bytes);
      for (const p of referencedPictures(entry.path, text, picturePaths)) referred.add(p);
    }
    for (const entry of pictureEntries.filter((e) => referred.has(e.path))) {
      const bytes = await this.fileOf(entry);
      if (bytes === null || await sha256(bytes) !== entry.sha256) {
        changed.push(entry.path);
        continue;
      }
      items.push({ entry, change: { kind: "new-file", path: entry.path, bytes } });
      if (tooLarge()) return { ok: false, error: "TOO_LARGE" };
    }
    if (changed.length > 0) return { ok: false, error: "DRAFT_CHANGED", paths: changed };
    return items;
  }

  /**
   * Steps 4 to 8: fetch, check the remote's changes, commit on the fetched tip, push. A branch that
   * moved is tried once more (BR-69); a lost answer counts if the remote has the commit.
   */
  private async commitAndPush(
    target: PublishTarget,
    chosen: readonly DocumentEntry[],
    changes: readonly Change[],
    message: string,
    branch?: string,
  ): Promise<{ ok: true; commit: string; to: "upstream" | "new-branch" } | PublishFailure> {
    const wc = this.workingCopy;
    const pushTarget: PushTarget = branch === undefined
      ? { kind: "upstream", branch: target.branch }
      : { kind: "new-branch", branch, from: target.branch };
    for (let attempt = 0;; attempt++) {
      const fetched = await wc.fetchUpstream(target);
      if (fetched.kind === "unreachable") return { ok: false, error: "REMOTE_UNREACHABLE" };
      if (fetched.kind === "target-changed") {
        return {
          ok: false,
          error: "TARGET_CHANGED",
          paths: chosen.map((e) => e.path),
          branch: target.branch,
        };
      }
      // BR-97: what the tip already holds is published, by an earlier publish whose end was lost.
      const held = await wc.holds(fetched.tip, changes);
      // Then nothing is left to push, also not to a new branch: the upstream has it all.
      if (held.size === changes.length) return { ok: true, commit: fetched.tip, to: "upstream" };
      const changedByOthers = await this.remoteChanges(
        chosen.filter((e) => !held.has(e.path)),
        fetched.tip,
      );
      if (changedByOthers !== null) return changedByOthers;
      if (attempt === 2) return { ok: false, error: "BUSY" };
      const rest = changes.filter((c) => !held.has(c.path));
      const prepared = await wc.prepareCommit(fetched.tip, rest, message);
      if (prepared.kind === "taken") return { ok: false, error: "NAME_TAKEN", path: prepared.path };
      if (prepared.kind === "not-found") {
        return { ok: false, error: "DRAFT_CHANGED", paths: chosen.map((e) => e.path) };
      }
      if (prepared.kind !== "prepared") {
        return { ok: false, error: "WORKING_COPY_NOT_READY", detail: prepared.kind };
      }
      const pushed = await wc.push(prepared.commit, pushTarget);
      const done = { ok: true, commit: prepared.commit, to: pushTarget.kind } as const;
      if (pushed.kind === "accepted") return done;
      if (pushed.kind === "refused") {
        return { ok: false, error: "REMOTE_REJECTED", reason: cleanReason(pushed.reason) };
      }
      if (pushed.kind === "unreachable") {
        return await this.pushArrived(target, branch, prepared.commit)
          ? done
          : { ok: false, error: "REMOTE_UNREACHABLE" };
      }
      // A new branch has no moves: its lease fails only if the name exists (step 8).
      if (branch !== undefined) return { ok: false, error: "BRANCH_TAKEN" };
      if (pushed.kind !== "moved") return { ok: false, error: "INTERNAL", detail: pushed.kind };
      // Moved: once more from the fetch; after the second move only the check of step 5 remains.
    }
  }

  /**
   * Step 8, UC-14 5c, D3 of #134: whether a push whose answer was lost arrived. The upstream is
   * fetched again; a new branch is asked for its tip by `ls-remote`.
   */
  private async pushArrived(
    target: PublishTarget,
    branch: string | undefined,
    commit: string,
  ): Promise<boolean> {
    const wc = this.workingCopy;
    if (branch !== undefined) {
      const tip = await wc.remoteBranchTip(branch, target.branch);
      return tip.kind === "found" && tip.tip === commit;
    }
    const again = await wc.fetchUpstream(target);
    return again.kind === "fetched" && await wc.isAncestor(commit, again.tip);
  }

  /**
   * Step 5, BR-49, BR-139: `LOCAL_COMMITS` if commits the remote does not hold changed a chosen
   * document; else the documents the remote changed since their base commit; else null.
   */
  private async remoteChanges(
    chosen: readonly DocumentEntry[],
    tip: string,
  ): Promise<PublishFailure | null> {
    const wc = this.workingCopy;
    const changed: DocumentEntry[] = [];
    const local: string[] = [];
    for (const entry of chosen) {
      const since = await this.sharedBase(entry.baseCommit, tip);
      if (since === null) {
        changed.push(entry);
        continue;
      }
      const atBase = await wc.blobAt(entry.baseCommit, entry.path);
      // BR-139: commits the remote does not hold changed the document the draft started from.
      if (since !== entry.baseCommit && atBase !== await wc.blobAt(since, entry.path)) {
        local.push(entry.path);
      } else if (atBase !== await wc.blobAt(tip, entry.path)) changed.push(entry);
    }
    if (local.length > 0) return { ok: false, error: "LOCAL_COMMITS", paths: local };
    if (changed.length === 0) return null;
    const documents: ChangedDocument[] = [];
    for (const entry of changed.slice(0, MAX_CHANGED_DOCUMENTS)) {
      documents.push(await this.changedDocument(entry, tip));
    }
    return {
      ok: false,
      error: "CHANGED_BY_OTHERS",
      documents,
      more: changed.length > MAX_CHANGED_DOCUMENTS,
    };
  }

  /**
   * BR-49, BR-139: the commit from which to look for changes of others: the base commit if the tip
   * holds it, else the merge base of both; null if they share none.
   */
  private async sharedBase(base: string, tip: string): Promise<string | null> {
    const wc = this.workingCopy;
    return await wc.isAncestor(base, tip) ? base : await wc.mergeBase(base, tip);
  }

  private async changedDocument(entry: DocumentEntry, tip: string): Promise<ChangedDocument> {
    const wc = this.workingCopy;
    const decode = (b: Uint8Array) => new TextDecoder().decode(b);
    const base = await wc.bytesAt(entry.baseCommit, entry.path, MAX_DOCUMENT_BYTES);
    const baseBytes = base.kind === "found" ? base.bytes : new Uint8Array();
    const document: ChangedDocument = {
      path: entry.path,
      base: { content: decode(baseBytes), revision: await revisionOf(new Uint8Array(baseBytes)) },
    };
    const latest = await wc.bytesAt(tip, entry.path, MAX_DOCUMENT_BYTES);
    if (latest.kind === "found") {
      document.latest = {
        content: decode(latest.bytes),
        revision: await revisionOf(latest.bytes),
        commit: tip,
      };
    }
    return document;
  }

  /**
   * Step 9, BR-119, BR-120: takes the commit over where that touches no change of the developer;
   * otherwise each published file that still has its recorded bytes returns to `HEAD`.
   */
  private async adopt(
    branch: string,
    commit: string,
    items: readonly Published[],
    shared: ReadonlySet<string>,
  ): Promise<{ adopted: boolean; reason?: "behind" | "diverged" }> {
    const wc = this.workingCopy;
    const changes = items.map((i) => i.change);
    const restorable = items.filter((i) => !shared.has(i.entry.path));
    try {
      const head = (await wc.snapshot()).head;
      if (!(await wc.isAncestor(head, commit))) {
        await this.restorePublished(restorable);
        return { adopted: false, reason: "diverged" };
      }
      if (await wc.adoptPublish(branch, head, commit, changes) === "adopted") {
        return { adopted: true };
      }
    } catch (e) {
      this.log(`publish: not adopted: ${detailOf(e)}`);
    }
    await this.restorePublished(restorable);
    return { adopted: false, reason: "behind" };
  }

  /**
   * The published pictures that a document draft outside the change set refers to. It runs after
   * the push, so a failure must not undo the publish (BR-81): every published picture then counts
   * as shared and stays in the working tree, which loses nothing.
   */
  private async picturesReferredBy(
    entries: readonly DraftEntry[],
    items: readonly Published[],
  ): Promise<Set<string>> {
    const pictures = new Set(
      items.filter((i) => i.entry.kind === "picture").map((i) => i.entry.path),
    );
    const published = new Set(items.map((i) => i.entry.path));
    const shared = new Set<string>();
    if (pictures.size === 0) return shared;
    try {
      for (const entry of entries) {
        if (entry.kind !== "document" || published.has(entry.path)) continue;
        const bytes = await this.fileOf(entry);
        if (bytes === null) continue;
        const text = new TextDecoder().decode(bytes);
        for (const p of referencedPictures(entry.path, text, pictures)) shared.add(p);
      }
    } catch (e) {
      this.log(`publish: pictures kept, drafts not read: ${detailOf(e)}`);
      return pictures;
    }
    return shared;
  }

  /** D-R3-11: published files that still hold the published bytes return to `HEAD`. */
  private async restorePublished(items: readonly Published[]) {
    for (const { entry, change } of items) {
      try {
        if (!(await this.restore(entry, change.bytes))) {
          this.log(`publish: ${logged(entry.path)} kept in the working tree`);
        }
      } catch (e) {
        this.log(`publish: ${logged(entry.path)} not restored: ${detailOf(e)}`);
      }
    }
  }

  /**
   * HandoverDrafts, D-R3-7: the base commit of the document's draft, or null. Runs inside the
   * shared save queue, called by the hand-over only.
   */
  async baseCommitOf(path: string): Promise<string | null> {
    const entries = await this.reconciled();
    if (entries === "linked") return null;
    return documentEntry(entries, path)?.baseCommit ?? null;
  }

  /**
   * HandoverDrafts, SUC-17 step 2: the picture entries `bytes` (the handed-over text of `path`)
   * refers to, read from their files. A picture whose file has other bytes than its entry is left
   * out and logged (BR-46). Runs inside the shared save queue.
   */
  async picturesFor(path: string, bytes: Uint8Array): Promise<NewFile[]> {
    const entries = await this.reconciled();
    if (entries === "linked") return [];
    const pictureEntries = entries.filter((e): e is PictureEntry => e.kind === "picture");
    if (pictureEntries.length === 0) return [];
    const referred = new Set(
      referencedPictures(
        path,
        new TextDecoder().decode(bytes),
        new Set(pictureEntries.map((e) => e.path)),
      ),
    );
    const pictures: NewFile[] = [];
    for (const entry of pictureEntries.filter((e) => referred.has(e.path))) {
      const file = await this.fileOf(entry);
      if (file === null || await sha256(file) !== entry.sha256) {
        this.log(`handover: ${logged(entry.path)} left out, its file changed`);
        continue;
      }
      pictures.push({ path: entry.path, bytes: file });
    }
    return pictures;
  }

  /**
   * HandoverDrafts, BR-123: after a hand-over, the document's draft ends as SUC-15 ends it, if its
   * file still has the recorded bytes (BR-46); pictures stay (BR-107). A failure is logged, never
   * answered: the branch is on the remote (BR-81). Runs inside the shared save queue.
   */
  async endHandedOver(path: string): Promise<void> {
    try {
      const entries = await this.reconciled();
      if (entries === "linked") return;
      const entry = documentEntry(entries, path);
      if (entry === undefined) return;
      const file = await this.fileOf(entry);
      if (file === null || await sha256(file) !== entry.sha256) {
        this.log(`handover: draft of ${logged(path)} kept, its file changed`);
        return;
      }
      if (!(await this.restore(entry, file))) {
        this.log(`handover: ${logged(path)} kept in the working tree`);
      }
      if (await this.store.write(entries.filter((e) => e !== entry)) === "linked") {
        this.log("handover: draft record is a link; entry kept");
      }
    } catch (e) {
      this.log(`handover: draft of ${logged(path)} not ended: ${detailOf(e)}`);
    }
  }

  /** REQ-031: runs `task` after every earlier save, list and discard. */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    return this.queue.run(task);
  }

  private async discardNow(path: string, revision: string): Promise<DiscardResult> {
    const entries = await this.reconciled();
    if (entries === "linked") {
      return { ok: false, error: "WORKING_COPY_NOT_READY", detail: "draft record is a link" };
    }
    const key = comparisonKey(path);
    const entry = entries.find((e) => comparisonKey(e.path) === key);
    if (entry === undefined) return { ok: false, error: "NO_DRAFT" };
    const listed = await this.listings(entries);
    if (entry.kind === "picture" && listed.find((d) => d.path === entry.path)?.unused === false) {
      return { ok: false, error: "PICTURE_IN_USE" };
    }
    const file = await this.fileOf(entry);
    const current = file === null ? null : await revisionOf(file as Uint8Array<ArrayBuffer>);
    const recorded = `sha256:${entry.sha256}`;
    if (revision !== recorded && revision !== current) return { ok: false, error: "DRAFT_CHANGED" };
    let restored = false;
    if (file !== null && current === recorded) restored = await this.restore(entry, file);
    if (await this.store.write(entries.filter((e) => e !== entry)) === "linked") {
      return { ok: false, error: "WORKING_COPY_NOT_READY", detail: "draft record is a link" };
    }
    return { ok: true, restored };
  }

  /** SUC-15: a document returns to `HEAD`'s bytes, an untracked picture is removed. */
  private async restore(entry: DraftEntry, bytes: Uint8Array): Promise<boolean> {
    const wc = this.workingCopy;
    if (entry.kind === "picture") {
      if (await wc.headState(entry.path) !== "untracked") return false;
      return await wc.removePicture(entry.path, bytes) === "removed";
    }
    const head = await wc.headBytes(entry.path);
    if (head === null) return false;
    return await wc.restoreDocument(entry.path, bytes, head) === "written";
  }

  /** SUC-14: each entry with its state and, read from the files as they are, its pictures. */
  private async listings(entries: readonly DraftEntry[]): Promise<DraftListing[]> {
    const pictures = new Set(entries.filter((e) => e.kind === "picture").map((e) => e.path));
    const files = await Promise.all(entries.map((e) => this.fileOf(e)));
    const referred = new Set<string>();
    const listings = await Promise.all(entries.map(async (entry, i) => {
      const file = files[i];
      const listing: DraftListing = {
        kind: entry.kind,
        path: entry.path,
        state: stateOf(entry, file === null ? null : await sha256(file)),
        revision: `sha256:${entry.sha256}`,
        branch: entry.branch,
        savedAt: entry.time,
      };
      if (entry.kind === "document") {
        listing.pictures = file === null ? [] : referencedPictures(
          entry.path,
          new TextDecoder().decode(file),
          pictures,
        );
        for (const p of listing.pictures) referred.add(p);
      }
      return listing;
    }));
    for (const l of listings) if (l.kind === "picture") l.unused = !referred.has(l.path);
    return listings.sort((a, b) => compareCodePoints(a.path, b.path));
  }

  /** The entry's file as it is now; null when it is gone or cannot be read. */
  private async fileOf(entry: DraftEntry): Promise<Uint8Array | null> {
    const file = entry.kind === "document"
      ? await this.workingCopy.readDocument(entry.path, MAX_DOCUMENT_BYTES)
      : await this.workingCopy.readImage(entry.path, MAX_IMAGE_BYTES);
    return file.kind === "found" ? file.bytes : null;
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
    mergedWith: string | undefined,
  ): Promise<SaveResult> {
    const wc = this.workingCopy;
    try {
      const entries = await this.reconciled();
      if (entries === "linked") {
        return { ok: false, error: "WORKING_COPY_NOT_READY", detail: "draft record is a link" };
      }
      const entry = documentEntry(entries, path);
      if (mergedWith !== undefined && !(await this.mayBuildOn(entry, path, base, mergedWith))) {
        return { ok: false, error: "INVALID_REQUEST" };
      }
      // BR-54: a draft starts from a file that equals HEAD in the working tree and the index.
      if (entry === undefined && await wc.headState(path) !== "clean") {
        return { ok: false, error: "DOCUMENT_NOT_CLEAN" };
      }
      const disk = await wc.readDocument(path, MAX_DOCUMENT_BYTES);
      if (disk.kind === "not-found") return { ok: false, error: "NOT_FOUND" };
      if (disk.kind === "too-large") return { ok: false, error: "CHANGED_ON_DISK" };
      // BR-134: a text built on a published commit started from that commit, not from the file.
      const fromPublished = mergedWith !== undefined && entry === undefined;
      if (!fromPublished && await revisionOf(disk.bytes) !== base) return this.changedOnDisk(path);
      if (equal(disk.bytes, bytes) && files.length === 0) {
        return await this.unchanged(entries, entry, path, bytes, mergedWith);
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
        baseCommit: mergedWith ?? entry?.baseCommit ?? head,
        time,
        pending: true,
        ...(entry === undefined ? {} : { previous: previousOf(entry) }),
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
      await this.store.write([...others, ...added.map(confirmed)]);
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
   * SUC-13 `mergedWith`. For a draft: the upstream tip of the last fetch (BR-113). For a document
   * without one: a commit the upstream holds, and the editor's text started from the document as
   * that commit has it (BR-134). The backend cannot tell whether the client merged; it trusts the
   * token holder here as with any save (T-037).
   */
  private async mayBuildOn(
    entry: DocumentEntry | undefined,
    path: string,
    base: string,
    mergedWith: string,
  ): Promise<boolean> {
    const wc = this.workingCopy;
    const tip = await wc.upstreamTip();
    if (tip === null) return false;
    if (entry !== undefined) return tip === mergedWith;
    // A commit ID only: never a revision expression or an option for git.
    if (!COMMIT_ID.test(mergedWith) || !(await wc.isAncestor(mergedWith, tip))) return false;
    const then = await wc.bytesAt(mergedWith, path, MAX_DOCUMENT_BYTES);
    return then.kind === "found" && await revisionOf(then.bytes) === base;
  }

  /**
   * SUC-13 "Unchanged": nothing is written. A draft changed outside is recorded again for the file
   * as it is now, with `HEAD` as its base (SM-04). A merge that kept the draft's text still moves
   * the base to `mergedWith` (BR-113).
   */
  private async unchanged(
    entries: DraftEntry[],
    entry: DocumentEntry | undefined,
    path: string,
    bytes: Uint8Array,
    mergedWith: string | undefined,
  ): Promise<SaveResult> {
    const revision = await revisionOf(bytes as Uint8Array<ArrayBuffer>);
    if (entry === undefined) return { ok: true, revision, unchanged: true, draft: "none" };
    const hash = await sha256(bytes);
    const base = mergedWith ?? entry.baseCommit;
    if (entry.sha256 !== hash || entry.baseCommit !== base) {
      const head = (await this.workingCopy.snapshot()).head;
      const again: DocumentEntry = {
        ...entry,
        path,
        sha256: hash,
        baseCommit: mergedWith ?? (entry.sha256 !== hash ? head : entry.baseCommit),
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
    const published = await this.alreadyPublished(result.entries);
    const entries = result.entries.filter((e) => !published.has(e.path));
    if (published.size > 0) this.log(`draft record: ${published.size} entries published already`);
    if (
      (result.changed || published.size > 0) && await this.store.write(entries) === "linked"
    ) return "linked";
    await this.returnPublished(result.entries, published);
    return entries;
  }

  /**
   * BR-97: the entries whose bytes the current branch already holds, in `HEAD` or in its upstream
   * (a publish that ended before its entries were removed, or a draft saved back to its original),
   * each with the bytes its file has. Only an entry whose file still has the recorded bytes counts.
   */
  private async alreadyPublished(entries: readonly DraftEntry[]): Promise<Map<string, Published>> {
    const items: Published[] = [];
    for (const entry of entries) {
      const bytes = await this.fileOf(entry);
      if (bytes !== null && await sha256(bytes) === entry.sha256) {
        const kind = entry.kind === "document" ? "document" : "new-file";
        items.push({ entry, change: { kind, path: entry.path, bytes } });
      }
    }
    if (items.length === 0) return new Map();
    const wc = this.workingCopy;
    const files = items.map((i) => i.change);
    const held = new Set([
      ...await wc.holds("HEAD", files),
      ...await wc.holds("@{upstream}", files),
    ]);
    return new Map(items.filter((i) => held.has(i.entry.path)).map((i) => [i.entry.path, i]));
  }

  /**
   * BR-120 after a stop between push and adoption: a published file that `HEAD` does not hold yet
   * returns to `HEAD`, so the developer's pull and the writer's next save find a clean file. The
   * upstream keeps the bytes. A picture that a remaining draft refers to stays (BR-107).
   */
  private async returnPublished(
    entries: readonly DraftEntry[],
    published: ReadonlyMap<string, Published>,
  ): Promise<void> {
    if (published.size === 0) return;
    const items = [...published.values()];
    let inHead: Set<string>;
    try {
      inHead = await this.workingCopy.holds("HEAD", items.map((i) => i.change));
    } catch (e) {
      this.log(`draft record: published files kept: ${detailOf(e)}`);
      return;
    }
    const upstreamOnly = items.filter((i) => !inHead.has(i.entry.path));
    const shared = await this.picturesReferredBy(entries, upstreamOnly);
    await this.restorePublished(upstreamOnly.filter((i) => !shared.has(i.entry.path)));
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

/** SUC-16 step 3: an entry of the change set with the bytes read for it, kept together. */
interface Published {
  entry: DraftEntry;
  change: Change;
}

/** BR-96: what a pending entry keeps of the confirmed entry it replaces. */
function previousOf(entry: DocumentEntry): PreviousEntry {
  const { sha256, branch, upstream, baseCommit, time } = entry;
  return { sha256, branch, upstream, baseCommit, time };
}

/** SUC-13 confirm: the entry without `pending`, and without the entry it replaced. */
function confirmed(entry: DraftEntry): DraftEntry {
  const { previous: _, ...rest } = entry as DocumentEntry;
  return { ...rest, pending: false } as DraftEntry;
}

function documentEntry(entries: readonly DraftEntry[], path: string): DocumentEntry | undefined {
  const key = comparisonKey(path);
  return entries.find((e): e is DocumentEntry =>
    e.kind === "document" && comparisonKey(e.path) === key
  );
}
