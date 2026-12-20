/**
 * Session: the browser's application core (arc42 chapter 5, ARCH-10).
 * Owns the editor states of SM-01 and decides which message and actions the writer sees.
 */
import type {
  ChangedDocument,
  DiscardOutcome,
  DocumentStore,
  DraftMark,
  DraftsOutcome,
  GitConnection,
  InvalidFile,
  ListedDraft,
  LoadOutcome,
  NewFile,
  PublishOutcome,
  SaveOutcome,
  StoredVersion,
} from "./document-store.ts";
import { headerImagesdir } from "../../shared/picture-location.ts";
import { pictureTarget } from "./new-picture.ts";
import { PendingFiles, type Renamed } from "./pending-files.ts";
import { RequestLock } from "./request-lock.ts";
import {
  NO_UNSAVED_CHANGES,
  type UnsavedChanges,
  type UnsavedChangesPort,
} from "./unsaved-changes-port.ts";
import { UnsavedChangesStore } from "./unsaved-changes-store.ts";
import { type PublishNotice, publishNotice, refusedNotice } from "./publish.ts";
import { proposedBranchName } from "../../shared/branch-name.ts";
import { handoverNote, refusedPublishNote } from "./developer-note.ts";
import type { MessageId } from "./messages.ts";
import type { GitMessageId } from "./git-messages.ts";
import type { Block, FinalSequence, Reader } from "./model/document.ts";
import { classifier } from "./model/classifier.ts";
import { type Choice, type Conflict, merge, resolveConflicts } from "./model/merge.ts";
import { type Run, toUnits } from "./model/inline.ts";
import { changedRegions, readsBackAround, readsBackWhole } from "./model/self-check.ts";
import { type Plan, SourceWriter, unwrittenFences } from "./model/serializer.ts";
import {
  baseTablesOrigins,
  imageTargets,
  inBlockIds,
  keyOf,
  savedTablesOrigins,
  type TableOrigins,
  withImageTargets,
  withParagraphRuns,
} from "./model/sequence-kinds.ts";
import { showsOnlyTitle, toViewBlocks, type ViewBlock } from "./view-model.ts";

/** Actions the writer can take on a notice (UC-01 2e and 8a; M-37 in Git mode). */
export type Action =
  | "keep-copy"
  | "load-latest"
  | "restore"
  | "discard"
  | "discard-draft"
  | "new-branch"
  | "cancel"
  /** UC-15, BR-76: in M-07 and M-24. */
  | "hand-over";

export interface Notice {
  /** A Git-mode message only comes from a Git-mode backend (BR-62). */
  message: MessageId | GitMessageId;
  actions: Action[];
  /** The `{name}` of the message (M-27). */
  name?: string;
  /** The other placeholders of a Git-mode message, such as `{branch}` (M-40). */
  values?: Record<string, string>;
}

export type ViewState =
  | { kind: "message"; message: MessageId }
  | { kind: "ask-path"; projectName: string; message?: MessageId }
  | {
    kind: "document";
    projectName: string;
    path: string;
    blocks: ViewBlock[];
    hint?: MessageId;
    notice?: Notice;
  };

/**
 * The editor shows new blocks, or a notice and keeps the text. After a save, `kept`: the editor
 * keeps its blocks and its undo history, because its keys still name the blocks (BR-28). After a
 * merge, `notice` is M-14 (REQ-072).
 */
export type Outcome =
  | { ok: true; blocks: ViewBlock[]; kept?: true; notice?: Notice }
  /**
   * `renamed`: image targets the editor changes, because their new file got another name (SM-03).
   * `conflicts`: SM-03 Choosing, the versions to choose from (M-24, REQ-117).
   */
  | {
    ok: false;
    notice: Notice;
    renamed?: Renamed[];
    conflicts?: ConflictView[];
    /** The text the editor shows meanwhile, if it is not the one it shows already. */
    blocks?: ViewBlock[];
  };

/** UC-11, REQ-117: one conflict as the writer sees it, both versions read as in the editor. */
export interface ConflictView {
  ours: ViewBlock[];
  theirs: ViewBlock[];
}

/**
 * SM-03 Choosing: what the choice needs to build the merged text (BR-41). At a publish (UC-14 3b)
 * the base is the answer's and the chosen text is saved at once with `mergedWith` (BR-113).
 */
interface Choosing {
  doc: OpenDocument;
  sent: string;
  latest: StoredVersion;
  conflicts: Conflict[];
  publish?: { base: string; mergedWith: string };
}

/**
 * UC-15: after a hand-over, M-45 and the note for a developer (BR-77); the editor loads the latest
 * version when the writer closes the note (BR-78). A failed hand-over keeps the text (BR-91).
 */
export type HandoverView =
  | { ok: true; notice: Notice; note: string }
  | { ok: false; notice: Notice };

/** SM-03, BR-38: a target that names a renamed new file, and its new form. */
export type { Renamed };

/** UC-09 7 and 8: a new picture, named and kept, or why it was refused. */
export type Upload =
  | {
    ok: true;
    /** The project path of the new file. */
    path: string;
    /** How the document names it (VR-23). */
    target: string;
    /** REQ-110: the name got a number, because the first one was taken. */
    renamed: boolean;
    /** REQ-129: the photo carries a location. */
    hint?: "M-30";
    /** REQ-112: the file draft could not be stored (M-20). */
    draftLost?: true;
  }
  | { ok: false; message: MessageId };

/** SUC-11: the message for a new file the backend refused. */
const INVALID_FILE: Record<InvalidFile, MessageId> = {
  content: "M-25",
  folder: "M-31",
  ignored: "M-31",
  attributes: "M-31",
  name: "M-09",
  duplicate: "M-09",
};

/**
 * REQ-119: a conflict that the writer resolves by hand, or that cannot be merged (M-07). BR-76:
 * M-07 and M-24 offer the hand-over; `offered` takes it away where the status forbids it.
 */
const CONFLICT: Notice = { message: "M-07", actions: ["keep-copy", "load-latest", "hand-over"] };
/** UC-14 3b: a draft not merged at a publish stays a draft; there is no save to load over. */
const NOT_MERGED: Notice = { message: "M-07", actions: ["keep-copy", "hand-over"] };
/** UC-11, REQ-117: the choice per conflict. */
const CHOOSE: Notice = { message: "M-24", actions: ["keep-copy", "hand-over"] };
/** BR-30, REQ-123: the text lives only in the editor, because its draft was not stored. */
const DRAFT_LOST: Notice = { message: "M-20", actions: ["keep-copy"] };

type SaveFailure = Extract<SaveOutcome, { ok: false }>["reason"];

/** SPEC-07: every failed save has a message, a state and, where the text cannot be saved here, a copy. */
const SAVE_FAILURE: Record<SaveFailure, { notice: Notice; phase: Phase }> = {
  conflict: { notice: CONFLICT, phase: "conflict" },
  unreachable: { notice: { message: "M-08", actions: [] }, phase: "editing" },
  failed: { notice: { message: "M-09", actions: [] }, phase: "editing" },
  "not-ready": { notice: { message: "M-10", actions: [] }, phase: "editing" },
  "too-large": { notice: { message: "M-12", actions: [] }, phase: "editing" },
  rejected: { notice: { message: "M-03", actions: ["keep-copy"] }, phase: "blocked" },
  "not-found": { notice: { message: "M-02", actions: ["keep-copy"] }, phase: "blocked" },
  // SM-03: the Session renames the file first (renameTaken); the message names the new name.
  "name-taken": { notice: { message: "M-27", actions: [] }, phase: "editing" },
  // The reason picks the message (INVALID_FILE).
  "invalid-file": { notice: { message: "M-09", actions: [] }, phase: "editing" },
  lfs: { notice: { message: "M-28", actions: [] }, phase: "editing" },
  // BR-54: the text stays as unsaved changes; the message names the file (M-47).
  "not-clean": { notice: { message: "M-47", actions: [] }, phase: "editing" },
};

/** SM-01 states beyond Clean and Dirty; all but "editing" keep the text read-only. */
type Phase = "editing" | "draft-offered" | "draft-outdated" | "conflict" | "blocked" | "choosing";

export interface OpenDocument {
  path: string;
  revision: string;
  /** The source as loaded or last saved; equal to `written` means no unsaved changes. */
  source: string;
  /** The source the blocks were read from: `source`, or a restored draft. */
  base: string;
  blocks: Block[];
  /** What the editor shows, as last accepted, in editor keys (ADR-007). */
  shown: FinalSequence;
  /**
   * BR-28: the block id in `blocks` of each editor key. Keys stay with the editor's blocks across
   * saves, so that undo after a save still finds them; a key without a block is a new paragraph.
   */
  origins: Map<number, number>;
  /** BR-28, BR-36: the base row and column of each row and column key, by table key. */
  tables: Map<number, TableOrigins>;
  /** `shown` in block ids of `blocks`. */
  sequence: FinalSequence;
  /** Anchors and regions of `sequence`. */
  plan: Plan;
  /** The source as it would be saved now (SUC-05 writing back). */
  written: string;
  /** Writes edits into `base` (REQ-082). */
  writer: SourceWriter;
  /**
   * BR-134: the commit a publish the clone did not take over put `source` into; the next save
   * sends it as `mergedWith`, so that the draft builds on the published version.
   */
  publishedIn?: string;
}

/** UC-01 step 4: whether the edit was taken over (REQ-075) and whether the document is unsaved. */
export interface EditResult {
  accepted: boolean;
  dirty: boolean;
}

/**
 * UC-06: the documents for the tree, or the message instead of it (M-17, M-01, M-03). `drafts`:
 * unsaved changes kept in the browser; `gitDrafts`: Git-mode drafts in the working copy (BR-98).
 */
export type DocumentList =
  | { ok: true; paths: string[]; drafts: Set<string>; gitDrafts: Set<string>; message?: MessageId }
  | { ok: false; message: MessageId };

/** UC-13 step 5: the *UnsavedChangesStore* list (BR-59), with *Unused pictures* apart (BR-87), or a message. */
export type DraftListView =
  | { ok: true; documents: ListedDraft[]; unusedPictures: ListedDraft[] }
  | { ok: false; message: MessageId | GitMessageId };

/**
 * UC-13 6a, 6c: a discard that succeeded comes with the new list and, if the open document was
 * reloaded, its view (BR-105); a stale list is reloaded (BR-106); a failure changes nothing.
 */
export type DiscardView =
  | { kind: "discarded"; list: DraftListView; reloaded?: ViewState }
  | { kind: "stale"; list: DraftListView }
  | { kind: "failed"; message: MessageId | GitMessageId };

/** The message for a draft list or discard that failed. */
const DRAFTS_MESSAGE: Record<
  Exclude<DraftsOutcome | DiscardOutcome, { ok: true }>["reason"],
  MessageId | GitMessageId
> = {
  "unreachable": "M-01",
  "rejected": "M-03",
  "busy": "M-49",
  "failed": "M-49",
  "stale": "M-49",
};

/** UC-14 step 6: the notice of a publish and, if the open document was reloaded, its view (BR-117). */
/** `changed`: the drafts to merge before the next publish (UC-14 3b, BR-70). */
export type PublishView = PublishNotice & {
  reloaded?: ViewState;
  changed?: readonly ChangedDocument[];
  /** BR-72: the note for a developer after a publish to a new branch. */
  note?: string;
  /** D2 of #134: the name was taken; the branch dialog opens again with this proposal. */
  taken?: { branch: string; next: string };
};

/** UC-14 5a: a publish the remote refused, kept for *Publish to a new branch* (BR-71). */
interface Refusal {
  chosen: readonly ListedDraft[];
  message: string;
  branch: string;
  reason: string;
  /** D-R3-4: the number of the next proposed name; 1 has no suffix. */
  attempt: number;
}

/** SM-02: the chosen document is open, or the writer stays on the current one, with a notice. */
export type SwitchOutcome =
  | { kind: "opened"; state: ViewState }
  | { kind: "stayed"; notice?: Notice };

/** REQ-018: what "Keep a copy of my text" downloads. */
export interface DocumentCopy {
  fileName: string;
  content: string;
}

const LOAD_MESSAGE: Record<Exclude<LoadOutcome, { ok: true }>["reason"], MessageId> = {
  "not-found": "M-02",
  "rejected": "M-03",
  "unreadable": "M-11",
  "unreachable": "M-01",
};

function isSequence(change: unknown): change is FinalSequence {
  return Array.isArray(change);
}

/**
 * BR-28: after a save, the key of every written block names its block in the saved source. The
 * written blocks are the shown ones without the empty paragraphs, headings and items and without
 * the fences of boxes that were not written (`unwritten`, BR-33), in order (SUC-07 checked this).
 * A fence without a block belongs to a new box from then on.
 */
function savedOrigins(shown: FinalSequence, unwritten: ReadonlySet<number>): Map<number, number> {
  const origins = new Map<number, number>();
  let id = 0;
  for (const [i, item] of shown.entries()) {
    if ("runs" in item && toUnits(item.runs).length === 0) continue;
    if (unwritten.has(i)) continue;
    const key = keyOf(item);
    if (key !== null) origins.set(key, id);
    id++;
  }
  return origins;
}

export class Session {
  private projectName = "";
  /** SUC-02-R3: the Git state of a Git-mode backend; null in Wiki mode (BR-92). */
  private gitConnection: GitConnection | null = null;

  /** SUC-03-R3: whether the open document is the editor's Git-mode draft. */
  private draftMark: DraftMark = "none";

  /** BR-58: the open document is a saved Git-mode draft. */
  get isSavedDraft(): boolean {
    return this.current !== null && this.draftMark === "saved";
  }

  /**
   * Save is possible: there are unsaved changes, or a Git-mode draft changed outside the editor,
   * which a save without changes makes the draft again (SM-04, M-37).
   */
  get canSave(): boolean {
    // BR-75: *Save* waits while a publish runs.
    if (this.publishing) return false;
    return this.isDirty || (this.current !== null && this.draftMark === "changed-outside");
  }

  /** BR-75: a publish runs; *Save*, *Publish* and *Discard* wait, the text stays editable (BR-118). */
  get isPublishing(): boolean {
    return this.publishing;
  }

  /** The Git state the backend reported at connect; null in Wiki mode. */
  get git(): GitConnection | null {
    return this.gitConnection;
  }
  private current: OpenDocument | null = null;
  /** #172: the lock of a running save, merge, hand-over or switch; set only through `run`. */
  private readonly lock = new RequestLock(() => this.onLockChange());
  /** BR-75: a publish runs. */
  private publishing = false;
  /** UC-14 5a: the last publish the remote refused, until it goes to a new branch or is cancelled. */
  private refusal: Refusal | null = null;
  /** SM-02: the latest document chosen during a save; earlier choices are forgotten. */
  private choice: string | null = null;
  private phase: Phase = "editing";
  /** SM-03 Choosing: the conflicts the writer chooses between; set exactly in phase "choosing". */
  private choosing: Choosing | null = null;
  private offeredChanges: UnsavedChanges | null = null;
  /** The document a draft write is scheduled for, or null. */
  private draftScheduledFor: string | null = null;
  /** A draft is one unit: text, base revision and new files (A-11). */
  private readonly unsavedChanges: UnsavedChangesStore;
  /** REQ-113: the new files of the open document, kept until another document opens. */
  private readonly pending: PendingFiles;
  /** REQ-112, F-05: called when a draft written after an edit was not stored (M-20). */
  onDraftLost: () => void = () => {};
  /** #172: called when a request takes or frees the lock, so the page updates read-only. */
  onLockChange: () => void = () => {};

  constructor(
    private readonly store: DocumentStore,
    private readonly reader: Reader = classifier,
    /** BR-79: where unsaved changes are kept, with their new files and base text. */
    unsavedChangesPort: UnsavedChangesPort = NO_UNSAVED_CHANGES,
    /** REQ-021: runs the draft write soon after a change, well within one second. */
    private readonly soon: (task: () => void) => void = (task) => setTimeout(task, 300),
  ) {
    this.unsavedChanges = new UnsavedChangesStore(unsavedChangesPort);
    this.pending = new PendingFiles((path) => store.checkNewFile(path));
  }

  /** REQ-113: the new files of the open document. */
  get files(): readonly NewFile[] {
    return this.pending.all;
  }

  get openDocument(): OpenDocument | null {
    return this.current;
  }

  /** SM-01 Clean <-> Dirty: unsaved means the written-back source differs (REQ-010, REQ-012). */
  get isDirty(): boolean {
    return this.current !== null && this.current.written !== this.current.source;
  }

  /** SM-01: text is read-only while saving (REQ-015), in a conflict, or until a draft is decided (REQ-022). */
  get isReadOnly(): boolean {
    return this.lock.saving || this.lock.switching || this.phase !== "editing";
  }

  /** SM-02, SM-03, UC-06 5e: Open is disabled in Conflict, DraftOutdated, Choosing and Switching. */
  get canOpen(): boolean {
    return this.current !== null && !this.lock.switching && this.phase !== "conflict" &&
      this.phase !== "draft-outdated" && this.phase !== "choosing";
  }

  /** UC-06 steps 2-3: the list of SUC-06, with the documents that have drafts (REQ-068). */
  async documents(): Promise<DocumentList> {
    const outcome = await this.store.list();
    if (!outcome.ok) return { ok: false, message: outcome.reason === "rejected" ? "M-03" : "M-01" };
    if (outcome.paths.length === 0) return { ok: false, message: "M-17" };
    const list: DocumentList = {
      ok: true,
      paths: outcome.paths,
      drafts: this.unsavedChanges.drafted(this.projectName),
      gitDrafts: await this.gitDraftPaths(),
    };
    if (outcome.truncated) list.message = "M-18"; // REQ-071
    return list;
  }

  /** BR-98: the documents with a Git-mode draft; none in Wiki mode or if the list fails. */
  private async gitDraftPaths(): Promise<Set<string>> {
    if (this.gitConnection === null) return new Set();
    const outcome = await this.store.drafts();
    if (!outcome.ok) return new Set();
    return new Set(outcome.drafts.filter((d) => d.kind === "document").map((d) => d.path));
  }

  /** UC-13 step 5, BR-59, BR-87: the draft entries of a Git-mode backend, as the list shows them. */
  async draftList(): Promise<DraftListView> {
    if (this.gitConnection === null) return { ok: false, message: "M-49" };
    const outcome = await this.store.drafts();
    if (!outcome.ok) return { ok: false, message: DRAFTS_MESSAGE[outcome.reason] };
    return {
      ok: true,
      documents: outcome.drafts.filter((d) => d.kind === "document"),
      unusedPictures: outcome.drafts.filter((d) => d.kind === "picture" && d.unused),
    };
  }

  /**
   * UC-13 6a, 6c after the writer confirmed (M-39 for a document): sends the revision the list
   * showed (BR-65). A success reloads the open document if it is the discarded one and has no
   * unsaved changes (BR-105); a stale list is only reloaded (BR-106).
   */
  async discardEntry(entry: ListedDraft): Promise<DiscardView> {
    // BR-75: *Discard* waits while a publish runs.
    if (this.gitConnection === null || this.publishing) return { kind: "failed", message: "M-49" };
    const outcome = await this.store.discard(entry.path, entry.revision);
    if (!outcome.ok) {
      if (outcome.reason === "stale") return { kind: "stale", list: await this.draftList() };
      return { kind: "failed", message: DRAFTS_MESSAGE[outcome.reason] };
    }
    const view: DiscardView = {
      kind: "discarded",
      list: { ok: true, documents: [], unusedPictures: [] },
    };
    const doc = this.current;
    if (entry.kind === "document" && doc !== null && doc.path === entry.path) {
      this.draftMark = "none";
      // A missing file stays missing: there is nothing to load.
      if (entry.state !== "missing" && this.canReload) {
        const loaded = await this.store.load(doc.path);
        // The writer may have edited or opened another document meanwhile.
        if (loaded.ok && this.current === doc && this.canReload) {
          view.reloaded = this.present(doc.path, loaded);
        }
      }
    }
    view.list = await this.draftList();
    return view;
  }

  /**
   * UC-14 steps 3 to 6 for the drafts the writer chose (BR-66) and the message (VR-25). The text
   * stays editable meanwhile (BR-118). A success reloads the open document if it has no unsaved
   * changes (BR-117); a draft that changed outside the editor is reloaded to show the file (M-37).
   */
  async publish(chosen: readonly ListedDraft[], message: string): Promise<PublishView> {
    const git = this.gitConnection;
    if (git === null || this.publishing || chosen.length === 0) {
      return { notice: { message: "M-09", actions: [] } };
    }
    const outcome = await this.send(chosen, message);
    this.refusal = outcome.kind === "refused"
      ? {
        chosen: [...chosen],
        message,
        branch: git.branch ?? "",
        reason: outcome.reason,
        attempt: 1,
      }
      : null;
    return await this.viewOf(outcome, chosen, git);
  }

  /** BR-116, D-R3-4: the proposed name of a new branch for the refused publish; null without one. */
  newBranchName(today: Date = new Date()): string | null {
    const r = this.refusal;
    return r === null ? null : proposedBranchName(r.chosen.map((d) => d.path), today, r.attempt);
  }

  /** M-41 *Cancel*: the refused publish is forgotten; the drafts stay. */
  cancelNewBranch(): void {
    this.refusal = null;
  }

  /**
   * UC-14 5a: the refused publish again, to the new branch the writer confirmed (BR-50). A taken
   * name keeps the refusal and proposes the next number (D2 of #134); a success shows the note for
   * a developer (BR-72) and reloads as every publish does (BR-117).
   */
  async publishToNewBranch(branch: string, today: Date = new Date()): Promise<PublishView> {
    const git = this.gitConnection;
    const r = this.refusal;
    if (git === null || r === null || this.publishing) {
      return { notice: { message: "M-09", actions: [] } };
    }
    const outcome = await this.send(r.chosen, r.message, branch);
    if (outcome.kind === "branch-taken") {
      r.attempt++;
      return {
        notice: refusedNotice(r.branch, r.reason),
        taken: { branch, next: this.newBranchName(today)! },
      };
    }
    if (outcome.kind === "refused") {
      // The remote refused the new branch too: M-41 names it, and another name can follow.
      this.refusal = { ...r, branch, reason: outcome.reason, attempt: r.attempt + 1 };
      return { notice: refusedNotice(branch, outcome.reason) };
    }
    this.refusal = null;
    // Only a push to the new branch names a remote; BR-97 may answer for the upstream instead.
    const note = outcome.kind === "published" && outcome.remote !== undefined
      ? refusedPublishNote({
        documents: r.chosen.map((d) => d.path),
        branch: outcome.branch,
        remote: outcome.remote,
        commit: outcome.commit,
      })
      : undefined;
    return await this.viewOf(outcome, r.chosen, git, note);
  }

  /** BR-75: one publish at a time; *Save* and *Discard* wait while it runs. */
  private async send(
    chosen: readonly ListedDraft[],
    message: string,
    branch?: string,
  ): Promise<PublishOutcome> {
    this.publishing = true;
    try {
      return await this.store.publish(chosen.map((d) => d.path), message, branch);
    } finally {
      this.publishing = false;
    }
  }

  /** UC-14 step 6: the notice, the documents to merge (UC-14 3b), the note, the reload. */
  private async viewOf(
    outcome: PublishOutcome,
    chosen: readonly ListedDraft[],
    git: GitConnection,
    note?: string,
  ): Promise<PublishView> {
    const view: PublishView = publishNotice(outcome, chosen, git);
    if (outcome.kind === "changed-by-others") view.changed = outcome.documents;
    if (note !== undefined) view.note = note;
    await this.reloadAfter(outcome, view);
    this.rememberPublished(outcome, chosen, view);
    return view;
  }

  /**
   * BR-134: a publish to the upstream that the clone did not take over leaves the file at `HEAD`.
   * If the open document kept the published text with unsaved changes, it remembers the commit.
   */
  private rememberPublished(
    outcome: PublishOutcome,
    chosen: readonly ListedDraft[],
    view: PublishView,
  ): void {
    const doc = this.current;
    // Only a publish to the upstream that the clone did not take over has a reason.
    if (
      doc === null || view.reloaded !== undefined || outcome.kind !== "published" ||
      outcome.reason === undefined
    ) return;
    const published = chosen.some((d) =>
      d.kind === "document" && d.path === doc.path && d.revision === doc.revision
    );
    if (published) doc.publishedIn = outcome.commit;
  }

  /** BR-117: after a publish the open document is read again where that loses nothing. */
  private async reloadAfter(outcome: PublishOutcome, view: PublishView): Promise<PublishView> {
    const doc = this.current;
    const reload = outcome.kind === "published" ||
      (outcome.kind === "draft-changed" && doc !== null && outcome.paths.includes(doc.path));
    if (reload && doc !== null && this.canReload) {
      const loaded = await this.store.load(doc.path);
      // The writer may have edited or opened another document meanwhile.
      if (loaded.ok && this.current === doc && this.canReload) {
        view.reloaded = this.present(doc.path, loaded);
      }
    }
    return view;
  }

  /**
   * BR-70, UC-14 3b: merges the open draft with the latest version of `changed`, on the base of the
   * publish's answer (SUC-08). A clean merge is saved at once with `mergedWith` (BR-113); conflicts
   * open the choice of UC-11 (M-24), and `chooseVersions` saves the chosen text the same way.
   */
  async mergeForPublish(changed: ChangedDocument): Promise<Outcome> {
    const doc = this.current;
    if (doc === null || doc.path !== changed.path || this.isReadOnly) {
      return { ok: false, notice: { message: "M-09", actions: [] } };
    }
    // SUC-16 step 5: the latest version is gone or too large to merge.
    if (changed.latest === undefined) return { ok: false, notice: this.offered(NOT_MERGED) };
    const { commit, ...latest } = changed.latest;
    const ours = doc.written;
    const base = changed.base.content;
    // REQ-074: read-only while merging, so nothing typed now is lost when the merged text replaces it.
    const outcome = await this.lock.run("merging", () =>
      merge(
        { base, ours, theirs: latest.content, revision: latest.revision },
        this.reader,
      ).catch(() => null));
    if (outcome !== null && !outcome.ok && outcome.reason === "conflicts") {
      const views = this.conflictViews(ours, latest.content, outcome.conflicts);
      if (views === null) return { ok: false, notice: this.offered(NOT_MERGED) };
      this.choosing = {
        doc,
        sent: ours,
        latest,
        conflicts: outcome.conflicts,
        publish: { base, mergedWith: commit },
      };
      this.phase = "choosing";
      return { ok: false, notice: this.offered(CHOOSE), conflicts: views };
    }
    if (outcome === null || !outcome.ok) return { ok: false, notice: this.offered(NOT_MERGED) };
    return await this.saveMerged(doc, outcome.merged, commit);
  }

  /** BR-113: the merged draft, saved against the file's revision with `mergedWith`; M-14. */
  private async saveMerged(
    doc: OpenDocument,
    merged: string,
    mergedWith: string,
  ): Promise<Outcome> {
    const files = this.pending.toSend(doc);
    const outcome = await this.lock.run(
      "saving",
      () => this.store.save(doc.path, doc.revision, merged, files, mergedWith),
    );
    if (!outcome.ok) {
      const notice = outcome.reason === "conflict"
        ? this.offered(NOT_MERGED)
        : SAVE_FAILURE[outcome.reason].notice;
      return { ok: false, notice };
    }
    this.pending.markStored(files);
    this.current = this.document(doc.path, outcome.revision, merged);
    this.unsavedChanges.delete(this.projectName, doc.path);
    this.draftMark = "saved";
    return {
      ok: true,
      blocks: toViewBlocks(merged, this.current.blocks),
      notice: { message: "M-14", actions: [] },
    };
  }

  /** BR-105: the open document can be replaced without losing anything. */
  private get canReload(): boolean {
    return !this.isDirty && !this.lock.saving && !this.lock.switching && this.phase === "editing" &&
      this.pending.unsaved.length === 0;
  }

  /**
   * SM-02, REQ-069, BR-30: waits for a running save and stays unless it saved; stores unsaved text
   * as a draft at once, or stays with M-20; loads the chosen document while the current one stays
   * shown and read-only, and replaces it only once it has loaded.
   */
  async switchTo(path: string): Promise<SwitchOutcome> {
    if (this.current === null) return { kind: "stayed" };
    if (this.lock.saving) {
      this.choice = path;
      await this.lock.running;
      if (this.choice !== path || this.lock.saving || this.lock.switching) {
        return { kind: "stayed" };
      }
      this.choice = null;
      // A failed save leaves the text unsaved; a conflict also disables Open (canOpen).
      if (this.isDirty) return { kind: "stayed" };
    }
    if (!this.canOpen) return { kind: "stayed" };
    const doc = this.current;
    // SM-02 Switching: read-only from here, so no edit falls between the draft and the switch.
    const outcome = await this.lock.run("switching", async (): Promise<LoadOutcome | null> => {
      if (this.isDirty && this.offeredChanges === null) {
        const stored = await this.unsavedChanges.store(
          this.projectName,
          doc.path,
          this.unsaved(doc),
        );
        if (!stored) return null;
      }
      // BR-30, REQ-112: every draft write, files included, ends before another document opens.
      await this.unsavedChanges.settled();
      return await this.store.load(path);
    });
    if (outcome === null) {
      return { kind: "stayed", notice: { message: "M-20", actions: ["keep-copy"] } };
    }
    if (!outcome.ok) {
      return { kind: "stayed", notice: { message: LOAD_MESSAGE[outcome.reason], actions: [] } };
    }
    return { kind: "opened", state: this.present(path, outcome) };
  }

  /**
   * UC-01 step 4: records the current paragraph contents. An edit whose source would not read back
   * as the editor shows it is refused and changes nothing (BR-19, REQ-075).
   */
  edit(change: FinalSequence | ReadonlyMap<number, readonly Run[]>): EditResult {
    const doc = this.current;
    // REQ-015, REQ-022: input that still arrives while the text is read-only is not taken over.
    if (doc === null || this.isReadOnly) return { accepted: true, dirty: this.isDirty };
    const shown = isSequence(change) ? change : withParagraphRuns(doc.shown, change);
    const sequence = inBlockIds(shown, doc.origins, doc.tables);
    const plan = doc.writer.plan(sequence);
    // BR-17: a sequence that loses, repeats or reorders a fixed block is never written.
    if (plan === null) return { accepted: false, dirty: this.isDirty };
    const changed = changedRegions(doc.plan, plan);
    if (changed.length > 0) {
      const written = doc.writer.writePlan(plan);
      if (
        written === null ||
        !readsBackAround(this.reader, doc.base, doc.blocks, doc.writer, plan, changed)
      ) {
        return { accepted: false, dirty: this.isDirty };
      }
      doc.written = written;
    }
    doc.shown = shown;
    doc.sequence = sequence;
    doc.plan = plan;
    this.storeDraftSoon();
    return { accepted: true, dirty: this.isDirty };
  }

  /** SM-01 Dirty -> Saving -> Clean, Dirty, Conflict or blocked (REQ-015 to REQ-017). Null: nothing to save. */
  async save(): Promise<Outcome | null> {
    const doc = this.current;
    if (doc === null || !this.canSave || this.isReadOnly) return null;
    // SUC-07: before a save the whole document must read back as shown.
    if (!readsBackWhole(this.reader, doc.base, doc.blocks, doc.writer, doc.plan)) {
      return { ok: false, notice: { message: "M-22", actions: ["keep-copy"] } };
    }
    const sent = doc.written;
    let merged: Outcome | null = null;
    // REQ-113: the new files the document refers to and no save stored yet.
    const files = this.pending.toSend(doc);
    const mergedWith = doc.publishedIn;
    // A switch waits for the save; it resumes only after this method has taken the outcome over.
    const outcome = await this.lock.run("saving", async () => {
      const answer = await this.store.save(doc.path, doc.revision, sent, files, mergedWith);
      // SM-02 Merging: still read-only and "Saving…" (REQ-074).
      if (!answer.ok && answer.reason === "conflict" && answer.latest !== undefined) {
        merged = await this.mergeWith(doc, sent, answer.latest);
      }
      return answer;
    });
    if (merged !== null) return merged;
    // BR-134: a refused commit (the upstream lost it, say) is not sent again.
    if (!outcome.ok && outcome.reason === "failed") delete doc.publishedIn;
    if (!outcome.ok) {
      const failure = SAVE_FAILURE[outcome.reason];
      this.phase = failure.phase;
      if (outcome.reason === "name-taken") return await this.renameTaken(doc, outcome.path);
      if (outcome.reason === "invalid-file") {
        return { ok: false, notice: { message: INVALID_FILE[outcome.file], actions: [] } };
      }
      if (outcome.reason === "not-clean") {
        return { ok: false, notice: { ...failure.notice, name: doc.path } };
      }
      return { ok: false, notice: this.offered(failure.notice) };
    }
    this.pending.markStored(files);
    // REQ-016: the saved source becomes the loaded one, with its revision as the new base. BR-28:
    // the editor keeps its blocks and their keys.
    const unwritten = unwrittenFences(doc.plan, doc.sequence);
    this.current = this.document(doc.path, outcome.revision, sent, doc.shown, unwritten);
    this.unsavedChanges.delete(this.projectName, doc.path); // REQ-024
    const blocks = toViewBlocks(sent, this.current.blocks);
    // BR-61: a Git-mode save that wrote a draft says so (M-36).
    this.draftMark = outcome.draft === "saved" ? "saved" : this.draftMark;
    const saved: Outcome = this.current.shown === doc.shown
      ? { ok: true, blocks, kept: true }
      : { ok: true, blocks };
    if (outcome.draft === "saved") saved.notice = { message: "M-36", actions: [] };
    return saved;
  }

  /**
   * SUC-08, REQ-072: merges the sent text with the latest version, from the loaded or last saved
   * source (a restored draft does not change the base). On success the latest version is the new
   * base and the merged text is unsaved, with a draft and a new editor (empty undo history, BR-28).
   * Null when the merge fails; the save then ends as a conflict (REQ-073).
   */
  private async mergeWith(
    doc: OpenDocument,
    sent: string,
    latest: StoredVersion,
  ): Promise<Outcome | null> {
    const input = {
      base: doc.source,
      ours: sent,
      theirs: latest.content,
      revision: latest.revision,
    };
    // A merge that throws, for example on a hostile latest version, fails like any other (REQ-073).
    const outcome = await merge(input, this.reader).catch(() => null);
    if (outcome !== null && !outcome.ok && outcome.reason === "conflicts") {
      // SM-03 Merging -> Choosing (REQ-117).
      const views = this.conflictViews(sent, latest.content, outcome.conflicts);
      if (views === null) return null;
      this.choosing = { doc, sent, latest, conflicts: outcome.conflicts };
      this.phase = "choosing";
      return { ok: false, notice: this.offered(CHOOSE), conflicts: views };
    }
    if (outcome === null || !outcome.ok) return null;
    return await this.adoptMerge(doc, latest, outcome.merged);
  }

  /**
   * REQ-072, REQ-118: the merged text, unsaved on the latest version, with M-14. REQ-123: if its
   * draft is not stored, the text lives only in the editor: M-20 instead.
   */
  private async adoptMerge(
    doc: OpenDocument,
    latest: StoredVersion,
    merged: string,
  ): Promise<Outcome> {
    const current = {
      ...this.document(doc.path, latest.revision, merged),
      source: latest.content,
    };
    this.current = current;
    const blocks = toViewBlocks(merged, current.blocks);
    if (!this.isDirty) {
      this.unsavedChanges.delete(this.projectName, doc.path);
      return { ok: true, blocks, notice: { message: "M-14", actions: [] } };
    }
    const stored = await this.unsavedChanges.store(
      this.projectName,
      doc.path,
      this.unsaved(current),
    );
    return { ok: true, blocks, notice: stored ? { message: "M-14", actions: [] } : DRAFT_LOST };
  }

  /**
   * REQ-117: each conflict's two versions, read in their own text. Null when a side cannot be read
   * (the merge then fails as any other, REQ-119).
   */
  private conflictViews(
    ours: string,
    theirs: string,
    conflicts: readonly Conflict[],
  ): ConflictView[] | null {
    try {
      const read = (source: string) => {
        const blocks = this.reader.read(source);
        return { blocks, views: toViewBlocks(source, blocks) };
      };
      const sides = { ours: read(ours), theirs: read(theirs) };
      const part = (side: "ours" | "theirs", c: Conflict) => {
        const { from, lines } = c[side];
        return sides[side].views.filter((_, i) => {
          const { startLine, endLine } = sides[side].blocks[i].range;
          return startLine >= from && endLine < from + lines.length;
        });
      };
      return conflicts.map((c) => ({ ours: part("ours", c), theirs: part("theirs", c) }));
    } catch {
      return null;
    }
  }

  /**
   * SM-03 Choosing -> Dirty (REQ-118): the merge with one choice per conflict, unsaved on the latest
   * version, with M-14 and an empty undo history. If the result fails the check: M-07 (REQ-119).
   * Null: no choice is open.
   */
  async chooseVersions(choices: readonly Choice[]): Promise<Outcome | null> {
    const choosing = this.choosing;
    if (choosing === null) return null;
    const { doc, sent, latest, conflicts, publish } = choosing;
    this.choosing = null;
    let outcome;
    try {
      outcome = resolveConflicts(
        { base: publish?.base ?? doc.source, ours: sent, theirs: latest.content },
        conflicts,
        choices,
        this.reader,
      );
    } catch {
      outcome = null;
    }
    if (outcome === null || !outcome.ok) {
      // At a publish the draft stays as it was; the next publish answers again (UC-14 3b).
      this.phase = publish === undefined ? "conflict" : "editing";
      return { ok: false, notice: this.offered(publish === undefined ? CONFLICT : NOT_MERGED) };
    }
    this.phase = "editing";
    if (publish !== undefined) {
      return await this.saveMerged(doc, outcome.merged, publish.mergedWith);
    }
    return await this.adoptMerge(doc, latest, outcome.merged);
  }

  /** SM-03 Choosing -> Conflict (REQ-119, UC-11 3a): the writer cancels the choice. */
  cancelChoice(): Outcome | null {
    if (this.choosing === null) return null;
    const atPublish = this.choosing.publish !== undefined;
    this.choosing = null;
    // At a publish the draft stays as it was and editable; nothing was saved (UC-14 3b).
    this.phase = atPublish ? "editing" : "conflict";
    return { ok: false, notice: this.offered(atPublish ? NOT_MERGED : CONFLICT) };
  }

  /** BR-76: *Hand over to a developer* only while the status allows a publish. */
  private get handOverAllowed(): boolean {
    const git = this.gitConnection;
    return git === null || git.publish === "possible";
  }

  /** BR-76: the notice without *Hand over to a developer* where the status forbids it. */
  private offered(notice: Notice): Notice {
    if (this.handOverAllowed) return notice;
    return { ...notice, actions: notice.actions.filter((a) => a !== "hand-over") };
  }

  /**
   * UC-15 steps 1 to 3: the writer's version of the open document goes to a new branch (SUC-17):
   * the text the choice was about (M-24), or the text of M-07, on the revision the writer started
   * from, with the new pictures no save stored. Read-only meanwhile and afterwards, until the
   * writer closes the note and the latest version loads (BR-78). A failure keeps the text and ends
   * an open choice as *Cancel* would (BR-91, BR-126).
   */
  async handOver(): Promise<HandoverView> {
    const doc = this.current;
    if (doc === null || !this.handOverAllowed) {
      return { ok: false, notice: { message: "M-09", actions: [] } };
    }
    // BR-126: while another request runs, the message keeps the copy and the choices.
    if (this.lock.saving || this.lock.switching || this.publishing) {
      return { ok: false, notice: { message: "M-09", actions: this.afterFailedHandOver() } };
    }
    const choosing = this.choosing;
    // The text the choice is about: read-only since the conflict, so the one the editor shows.
    const content = doc.written;
    const files = this.pending.toSend(doc);
    const outcome = await this.lock.run(
      "saving",
      () => this.store.handover(doc.path, doc.revision, content, files),
    );
    this.choosing = null;
    if (outcome.kind !== "handed-over") {
      const atPublish = choosing?.publish !== undefined;
      if (choosing !== null) this.phase = atPublish ? "editing" : "conflict";
      const message = outcome.kind === "unreachable" ? "M-08" : "M-09";
      return { ok: false, notice: { message, actions: this.afterFailedHandOver() } };
    }
    // The new branch holds the text now; nothing is typed until the latest version is shown.
    this.phase = "conflict";
    const note = handoverNote({
      documents: [doc.path],
      branch: outcome.branch,
      remote: outcome.remote,
      commit: outcome.commit,
      parentFound: outcome.parentFound,
    });
    // BR-44: Wiki mode names no branch outside the note.
    const notice: Notice = this.gitConnection === null
      ? { message: "M-45", actions: [] }
      : { message: "M-45-git", actions: [], values: { branch: outcome.branch } };
    return { ok: true, notice, note };
  }

  /** BR-126: the actions of M-08 or M-09 after a hand-over that did not happen. */
  private afterFailedHandOver(): Action[] {
    return this.phase === "conflict"
      ? ["keep-copy", "load-latest", "hand-over"]
      : ["keep-copy", "hand-over"];
  }

  /**
   * BR-78, BR-125: the writer closed the note; the latest version replaces the handed-over text,
   * whose unsaved changes and new pictures the branch holds now.
   */
  async afterHandOver(): Promise<
    { ok: true; state: ViewState } | { ok: false; notice: Notice } | null
  > {
    const latest = await this.loadLatest();
    // Until the latest version shows, the pictures stay with the text the writer may copy.
    if (latest?.ok) this.pending.clear();
    return latest;
  }

  /**
   * REQ-022, REQ-023: applies the draft. A draft of another revision is merged with the loaded
   * version on its base text, as a save conflict is (BR-53); without a base text it is refused with
   * M-07 (BR-127). Null: no draft offered. REQ-112: brings back the draft's new files still stored.
   */
  async restoreDraft(): Promise<Outcome | null> {
    const doc = this.current;
    const draft = this.offeredChanges;
    if (doc === null || draft === null || this.phase !== "draft-offered") return null;
    const other = draft.baseRevision !== doc.revision;
    if (other && draft.baseText === undefined) return this.outdated();
    if (other) {
      // No second decision on the draft meanwhile (restore, discard). REQ-074: read-only and no
      // switch while merging, so the merged text replaces nothing typed.
      this.offeredChanges = null;
      return await this.lock.run("merging", () => this.mergeDraft(doc, draft, draft.baseText!));
    }
    const files = await this.unsavedChanges.filesOf(this.projectName, doc.path, draft);
    // The writer may have decided otherwise while the files were read.
    if (this.current !== doc || this.offeredChanges !== draft) return null;
    this.pending.restore(files);
    this.offeredChanges = null;
    this.phase = "editing";
    this.current = { ...this.document(doc.path, doc.revision, draft.content), source: doc.source };
    return { ok: true, blocks: toViewBlocks(draft.content, this.current.blocks) };
  }

  /** REQ-023, BR-127: the draft belongs to another revision and cannot be merged (M-07). */
  private outdated(): Outcome {
    this.phase = "draft-outdated";
    return { ok: false, notice: { message: "M-07", actions: ["keep-copy", "discard"] } };
  }

  /**
   * BR-53, UC-01-R3 1b: the draft, on the revision and text it started from, merged with the loaded
   * version as a save conflict is (SUC-08 in R2): clean, it is unsaved on the loaded version with
   * M-14; with conflicts the writer chooses (UC-11) or hands it over (UC-15) and sees their text
   * meanwhile. A merge that fails offers the draft as outdated (M-07).
   */
  private async mergeDraft(
    loaded: OpenDocument,
    draft: UnsavedChanges,
    baseText: string,
  ): Promise<Outcome> {
    let mine: OpenDocument | null = null;
    try {
      mine = { ...this.document(loaded.path, draft.baseRevision, draft.content), source: baseText };
    } catch {
      // A draft the reader cannot read is offered as outdated.
    }
    const latest = { revision: loaded.revision, content: loaded.source };
    this.pending.restore(await this.unsavedChanges.filesOf(this.projectName, loaded.path, draft));
    const merged = mine === null ? null : await this.mergeWith(mine, draft.content, latest);
    if (merged === null) {
      this.pending.clear();
      this.offeredChanges = draft;
      return this.outdated();
    }
    if (merged.ok) {
      this.phase = "editing";
      return merged;
    }
    // SM-03 Choosing: the writer sees their own text while choosing.
    this.current = mine;
    return { ...merged, blocks: toViewBlocks(draft.content, mine!.blocks) };
  }

  /** REQ-024: the writer discards the offered draft and edits the loaded version. */
  discardDraft(): void {
    if (this.current === null || this.offeredChanges === null) return;
    this.unsavedChanges.delete(this.projectName, this.current.path);
    this.offeredChanges = null;
    this.phase = "editing";
  }

  /**
   * REQ-019 after the writer confirmed; REQ-024 deletes the draft. If the latest version cannot be
   * loaded, the writer's text, its draft and the conflict stay as they are.
   */
  async loadLatest(): Promise<
    { ok: true; state: ViewState } | { ok: false; notice: Notice } | null
  > {
    const doc = this.current;
    if (doc === null) return null;
    const outcome = await this.store.load(doc.path);
    if (!outcome.ok) {
      return {
        ok: false,
        notice: { message: LOAD_MESSAGE[outcome.reason], actions: ["keep-copy", "load-latest"] },
      };
    }
    this.unsavedChanges.delete(this.projectName, doc.path);
    return { ok: true, state: this.present(doc.path, outcome) };
  }

  /** REQ-018: the written-back source, or the offered draft, named like the document. */
  copy(): DocumentCopy | null {
    if (this.current === null) return null;
    const content = this.offeredChanges !== null
      ? this.offeredChanges.content
      : this.current.written;
    return { fileName: this.current.path.split("/").pop()!, content };
  }

  /**
   * SM-03 "upload a file", storing half (REQ-112): the file joins the open document's new files,
   * and the draft with text and files is stored at once. False: the draft was not stored (M-20).
   */
  async addFile(file: NewFile): Promise<boolean> {
    const doc = this.current;
    if (doc === null || this.isReadOnly) return false;
    this.pending.add(file);
    return await this.unsavedChanges.store(this.projectName, doc.path, this.unsaved(doc));
  }

  /** The draft of `doc` as it stands: the written-back text and the new files not stored yet. */
  private unsaved(doc: OpenDocument) {
    return {
      baseRevision: doc.revision,
      content: doc.written,
      baseText: doc.source, // BR-53, BR-79
      files: this.pending.unsaved,
    };
  }

  /**
   * UC-09 7 and 8: the picked file, checked and named (`PendingFiles.name`), joins the draft.
   * `images`: the project's image files (SUC-10). The editor then inserts `target`.
   */
  async upload(
    picked: { name: string; bytes: Uint8Array },
    images: ReadonlySet<string>,
  ): Promise<Upload> {
    const doc = this.current;
    if (doc === null || this.isReadOnly) return { ok: false, message: "M-19" };
    const named = await this.pending.name(picked, doc, images);
    // The writer may have switched documents or started a save meanwhile.
    if (this.current !== doc || this.isReadOnly) return { ok: false, message: "M-19" };
    if (!named.ok) return named;
    const kept = await this.addFile({ path: named.path, bytes: picked.bytes });
    const upload: Upload = { ...named };
    if (!kept) upload.draftLost = true;
    return upload;
  }

  /** REQ-105, VR-23: how the open document names the project file `path`. */
  targetFor(path: string, images: ReadonlySet<string>): string | null {
    const doc = this.current;
    if (doc === null) return null;
    return pictureTarget(
      path,
      doc.path,
      headerImagesdir(doc.written),
      imageTargets(doc.shown),
      images,
    );
  }

  /**
   * SM-03 Saving -> Dirty on `409 NAME_TAKEN`: the pending file gets the next free number, its
   * targets the new name, and the writer M-27 with that name (BR-38: the backend never renames).
   * File and targets change in one step (#100): if the text refuses the new targets, neither
   * changes and the writer sees M-09.
   */
  private async renameTaken(doc: OpenDocument, path: string): Promise<Outcome> {
    const failed: Outcome = { ok: false, notice: { message: "M-09", actions: [] } };
    const renaming = await this.pending.renaming(path, doc);
    if (!renaming.ok) return { ok: false, notice: { message: renaming.message, actions: [] } };
    if (this.current !== doc) return failed;
    const { renamed } = renaming;
    const to = new Map(renamed.map((r) => [r.target, r.to]));
    if (!this.edit(withImageTargets(doc.shown, to)).accepted || this.current !== doc) return failed;
    this.pending.rename(path, renaming.path);
    // REQ-123: a draft that is not stored leaves the text only in the editor: M-20 instead of M-27.
    const stored = await this.unsavedChanges.store(this.projectName, doc.path, this.unsaved(doc));
    return {
      ok: false,
      notice: stored ? { message: "M-27", actions: [], name: renaming.name } : DRAFT_LOST,
      renamed: [...new Map(renamed.map((r) => [r.target, r])).values()],
    };
  }

  /** UC-01 steps 1-2: connect, then open the document of the link or ask for a path (REQ-025). */
  async start(token: string | null, doc: string | null): Promise<ViewState> {
    if (token === null) return { kind: "message", message: "M-03" };
    const connection = await this.store.connect();
    if (!connection.ok) {
      return { kind: "message", message: connection.reason === "rejected" ? "M-03" : "M-01" };
    }
    this.projectName = connection.projectName;
    this.gitConnection = connection.mode === "git" ? connection.git : null;
    // BR-79: the project's drafts, read once; the tree and every open ask them synchronously.
    await this.unsavedChanges.open(this.projectName);
    return doc === null
      ? { kind: "ask-path", projectName: this.projectName }
      : await this.open(doc);
  }

  /** SM-01 Loading -> Clean or DraftOffered, or a message; the path field stays available. */
  async open(path: string): Promise<ViewState> {
    this.current = null;
    this.phase = "editing";
    this.offeredChanges = null;
    return this.present(path, await this.store.load(path));
  }

  private present(path: string, outcome: LoadOutcome): ViewState {
    // REQ-113: new files belong to their document; another document starts without any.
    if (this.current?.path !== path) this.pending.clear();
    this.current = null;
    this.phase = "editing";
    this.offeredChanges = null;
    if (!outcome.ok) {
      const message = LOAD_MESSAGE[outcome.reason];
      if (message === "M-03") return { kind: "message", message };
      return { kind: "ask-path", projectName: this.projectName, message };
    }
    const { content, revision } = outcome.document;
    this.current = this.document(path, revision, content);
    this.draftMark = outcome.document.draft ?? "none";
    const view = toViewBlocks(content, this.current.blocks);
    const state: ViewState = {
      kind: "document",
      projectName: this.projectName,
      path,
      blocks: view,
    };
    if (showsOnlyTitle(view)) state.hint = "M-04";
    const draft = this.unsavedChanges.peek(this.projectName, path);
    if (draft !== null && draft.content === content && (draft.files ?? []).length === 0) {
      this.unsavedChanges.delete(this.projectName, path);
    } else if (draft !== null) {
      this.offeredChanges = draft;
      this.phase = "draft-offered";
      state.notice = { message: "M-13", actions: ["restore", "discard"] };
    }
    // BR-60: a Git-mode draft that changed outside the editor shows the file as it is, with M-37.
    if (state.notice === undefined && this.draftMark === "changed-outside") {
      state.notice = { message: "M-37", actions: ["discard-draft"] };
    }
    return state;
  }

  /** A freshly read document; `shown`: what the editor already shows of it, after a save. */
  private document(
    path: string,
    revision: string,
    source: string,
    shown?: FinalSequence,
    unwritten: ReadonlySet<number> = new Set(),
  ): OpenDocument {
    const blocks = this.reader.read(source);
    const writer = new SourceWriter(source, blocks);
    let origins = new Map(blocks.map((_, id) => [id, id]));
    let tables = baseTablesOrigins(blocks);
    let sequence: FinalSequence = writer.sequenceFor(new Map());
    let plan = writer.plan(sequence)!;
    if (shown !== undefined) {
      const saved = savedOrigins(shown, unwritten);
      const savedTables = savedTablesOrigins(shown);
      const keptSequence = inBlockIds(shown, saved, savedTables);
      const kept = writer.plan(keptSequence);
      if (kept !== null) {
        origins = saved;
        tables = savedTables;
        sequence = keptSequence;
        plan = kept;
      } else shown = undefined;
    }
    return {
      path,
      revision,
      source,
      base: source,
      blocks,
      shown: shown ?? sequence,
      origins,
      tables,
      sequence,
      plan,
      written: source,
      writer,
    };
  }

  /** REQ-021: stores the written-back source while it differs; deletes the draft once it does not. */
  private storeDraftSoon(): void {
    const path = this.current?.path ?? null;
    if (path === null || this.draftScheduledFor === path) return;
    // A write scheduled for the document before a switch does not cover this one (Fagan C-04).
    this.draftScheduledFor = path;
    this.soon(() => {
      if (this.draftScheduledFor !== path) return;
      this.draftScheduledFor = null;
      const doc = this.current;
      // An offered draft waits for the writer's decision; a failed save keeps the newest text.
      // After a switch the draft was stored at once; the next document is not this one (BR-30).
      if (doc === null || this.offeredChanges !== null || doc.path !== path) return;
      if (this.isDirty) {
        // REQ-112, REQ-123, F-05: a draft that was not stored is reported at once (M-20).
        void this.unsavedChanges.store(this.projectName, doc.path, this.unsaved(doc)).then(
          (stored) => {
            if (!stored && this.current === doc) this.onDraftLost();
          },
        );
      } else this.unsavedChanges.delete(this.projectName, doc.path);
    });
  }
}
