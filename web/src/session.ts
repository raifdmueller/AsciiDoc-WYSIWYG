/**
 * Session: the browser's application core (arc42 chapter 5, ARCH-10).
 * Owns the editor states of SM-01 and decides which message and actions the writer sees.
 */
import type { DocumentStore, LoadOutcome, SaveOutcome, StoredVersion } from "./document-store.ts";
import type { Draft, DraftStore } from "./draft-store.ts";
import type { MessageId } from "./messages.ts";
import type { Block, FinalSequence, Reader } from "./model/document.ts";
import { classifier } from "./model/classifier.ts";
import { merge } from "./model/merge.ts";
import { type Run, toUnits } from "./model/inline.ts";
import { changedRegions, readsBackAround, readsBackWhole } from "./model/self-check.ts";
import { type Plan, SourceWriter } from "./model/serializer.ts";
import { showsOnlyTitle, toViewBlocks, type ViewBlock } from "./view-model.ts";

/** Actions the writer can take on a notice (UC-01 2e and 8a). */
export type Action = "keep-copy" | "load-latest" | "restore" | "discard";

export interface Notice {
  message: MessageId;
  actions: Action[];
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
  | { ok: false; notice: Notice };

type SaveFailure = Extract<SaveOutcome, { ok: false }>["reason"];

/** SPEC-07: every failed save has a message, a state and, where the text cannot be saved here, a copy. */
const SAVE_FAILURE: Record<SaveFailure, { notice: Notice; phase: Phase }> = {
  conflict: {
    notice: { message: "M-07", actions: ["keep-copy", "load-latest"] },
    phase: "conflict",
  },
  unreachable: { notice: { message: "M-08", actions: [] }, phase: "editing" },
  failed: { notice: { message: "M-09", actions: [] }, phase: "editing" },
  "not-ready": { notice: { message: "M-10", actions: [] }, phase: "editing" },
  "too-large": { notice: { message: "M-12", actions: [] }, phase: "editing" },
  rejected: { notice: { message: "M-03", actions: ["keep-copy"] }, phase: "blocked" },
  "not-found": { notice: { message: "M-02", actions: ["keep-copy"] }, phase: "blocked" },
};

/** SM-01 states beyond Clean and Dirty; all but "editing" keep the text read-only. */
type Phase = "editing" | "draft-offered" | "draft-outdated" | "conflict" | "blocked";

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
  /** `shown` in block ids of `blocks`. */
  sequence: FinalSequence;
  /** Anchors and regions of `sequence`. */
  plan: Plan;
  /** The source as it would be saved now (SUC-05 writing back). */
  written: string;
  /** Writes edits into `base` (REQ-082). */
  writer: SourceWriter;
}

/** UC-01 step 4: whether the edit was taken over (REQ-075) and whether the document is unsaved. */
export interface EditResult {
  accepted: boolean;
  dirty: boolean;
}

/** UC-06: the documents for the tree, or the message instead of it (M-17, M-01, M-03). */
export type DocumentList =
  | { ok: true; paths: string[]; drafts: Set<string>; message?: MessageId }
  | { ok: false; message: MessageId };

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

/** The sequence in editor keys as block ids; a fixed block without a block id breaks BR-17. */
function inBlockIds(shown: FinalSequence, origins: ReadonlyMap<number, number>): FinalSequence {
  const origin = (key: number | null) => key === null ? null : origins.get(key) ?? null;
  return shown.map((item) => {
    if ("fixed" in item) return { fixed: origins.get(item.fixed) ?? -1 };
    if ("heading" in item) {
      return { heading: origin(item.heading), level: item.level, runs: item.runs };
    }
    if ("item" in item) {
      return { item: origin(item.item), list: item.list, level: item.level, runs: item.runs };
    }
    // BR-25: a separator the editor added is a hidden block of the base once it is saved.
    if ("separator" in item) {
      const id = origin(item.separator);
      return id === null ? { separator: null } : { fixed: id };
    }
    return { paragraph: origin(item.paragraph), runs: item.runs };
  });
}

/** The editor key of an item. */
function keyOf(item: FinalSequence[number]): number | null {
  if ("fixed" in item) return item.fixed;
  if ("separator" in item) return item.separator;
  return "heading" in item ? item.heading : "item" in item ? item.item : item.paragraph;
}

/**
 * BR-28: after a save, the key of every written block names its block in the saved source. The
 * written blocks are the shown ones without the empty paragraphs, headings and items, in order
 * (SUC-07 checked this).
 */
function savedOrigins(shown: FinalSequence): Map<number, number> {
  const origins = new Map<number, number>();
  let id = 0;
  for (const item of shown) {
    if ("runs" in item && toUnits(item.runs).length === 0) continue;
    const key = keyOf(item);
    if (key !== null) origins.set(key, id);
    id++;
  }
  return origins;
}

/** The sequence with new runs for the first paragraph of each origin id in `contents`. */
function withRuns(
  sequence: FinalSequence,
  contents: ReadonlyMap<number, readonly Run[]>,
): FinalSequence {
  const done = new Set<number>();
  return sequence.map((item) => {
    if (!("paragraph" in item) || item.paragraph === null || done.has(item.paragraph)) return item;
    done.add(item.paragraph);
    const runs = contents.get(item.paragraph);
    return runs === undefined ? item : { paragraph: item.paragraph, runs };
  });
}

const NO_DRAFTS: DraftStore = {
  load: () => null,
  save: () => false,
  delete: () => {},
  drafted: () => new Set(),
};

export class Session {
  private projectName = "";
  private current: OpenDocument | null = null;
  private saving = false;
  /** SM-02: the running save, which a switch waits for. */
  private running: Promise<unknown> | null = null;
  /** SM-02 Switching: the chosen document is loading. */
  private switching = false;
  /** SM-02: the latest document chosen during a save; earlier choices are forgotten. */
  private choice: string | null = null;
  private phase: Phase = "editing";
  private draft: Draft | null = null;
  /** The document a draft write is scheduled for, or null. */
  private draftScheduledFor: string | null = null;

  constructor(
    private readonly store: DocumentStore,
    private readonly reader: Reader = classifier,
    private readonly drafts: DraftStore = NO_DRAFTS,
    /** REQ-021: runs the draft write soon after a change, well within one second. */
    private readonly soon: (task: () => void) => void = (task) => setTimeout(task, 300),
  ) {}

  get openDocument(): OpenDocument | null {
    return this.current;
  }

  /** SM-01 Clean <-> Dirty: unsaved means the written-back source differs (REQ-010, REQ-012). */
  get isDirty(): boolean {
    return this.current !== null && this.current.written !== this.current.source;
  }

  /** SM-01: text is read-only while saving (REQ-015), in a conflict, or until a draft is decided (REQ-022). */
  get isReadOnly(): boolean {
    return this.saving || this.switching || this.phase !== "editing";
  }

  /** SM-02, UC-06 5e: Open is disabled in Conflict, DraftOutdated and Switching. */
  get canOpen(): boolean {
    return this.current !== null && !this.switching && this.phase !== "conflict" &&
      this.phase !== "draft-outdated";
  }

  /** UC-06 steps 2-3: the list of SUC-06, with the documents that have drafts (REQ-068). */
  async documents(): Promise<DocumentList> {
    const outcome = await this.store.list();
    if (!outcome.ok) return { ok: false, message: outcome.reason === "rejected" ? "M-03" : "M-01" };
    if (outcome.paths.length === 0) return { ok: false, message: "M-17" };
    const list: DocumentList = {
      ok: true,
      paths: outcome.paths,
      drafts: this.drafts.drafted(this.projectName),
    };
    if (outcome.truncated) list.message = "M-18"; // REQ-071
    return list;
  }

  /**
   * SM-02, REQ-069, BR-30: waits for a running save and stays unless it saved; stores unsaved text
   * as a draft at once, or stays with M-20; loads the chosen document while the current one stays
   * shown and read-only, and replaces it only once it has loaded.
   */
  async switchTo(path: string): Promise<SwitchOutcome> {
    if (this.current === null) return { kind: "stayed" };
    if (this.saving) {
      this.choice = path;
      await this.running;
      if (this.choice !== path || this.saving || this.switching) return { kind: "stayed" };
      this.choice = null;
      // A failed save leaves the text unsaved; a conflict also disables Open (canOpen).
      if (this.isDirty) return { kind: "stayed" };
    }
    if (!this.canOpen) return { kind: "stayed" };
    const doc = this.current;
    if (this.isDirty && this.draft === null) {
      const stored = this.drafts.save(this.projectName, doc.path, {
        baseRevision: doc.revision,
        content: doc.written,
      });
      if (!stored) return { kind: "stayed", notice: { message: "M-20", actions: ["keep-copy"] } };
    }
    this.switching = true;
    let outcome: LoadOutcome;
    try {
      outcome = await this.store.load(path);
    } finally {
      this.switching = false;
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
    const shown = isSequence(change) ? change : withRuns(doc.shown, change);
    const sequence = inBlockIds(shown, doc.origins);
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
    if (doc === null || !this.isDirty || this.isReadOnly) return null;
    // SUC-07: before a save the whole document must read back as shown.
    if (!readsBackWhole(this.reader, doc.base, doc.blocks, doc.writer, doc.plan)) {
      return { ok: false, notice: { message: "M-22", actions: ["keep-copy"] } };
    }
    this.saving = true;
    const sent = doc.written;
    // A switch waits for the save; it resumes only after this method has taken the outcome over.
    let settled = () => {};
    this.running = new Promise<void>((resolve) => settled = resolve);
    let outcome: SaveOutcome;
    let merged: Outcome | null = null;
    try {
      outcome = await this.store.save(doc.path, doc.revision, sent);
      // SM-02 Merging: still read-only and "Saving…" (REQ-074).
      if (!outcome.ok && outcome.reason === "conflict" && outcome.latest !== undefined) {
        merged = await this.mergeWith(doc, sent, outcome.latest);
      }
    } finally {
      this.saving = false;
      settled();
    }
    if (merged !== null) return merged;
    if (!outcome.ok) {
      const failure = SAVE_FAILURE[outcome.reason];
      this.phase = failure.phase;
      return { ok: false, notice: failure.notice };
    }
    // REQ-016: the saved source becomes the loaded one, with its revision as the new base. BR-28:
    // the editor keeps its blocks and their keys.
    this.current = this.document(doc.path, outcome.revision, sent, doc.shown);
    this.drafts.delete(this.projectName, doc.path); // REQ-024
    const blocks = toViewBlocks(sent, this.current.blocks);
    return this.current.shown === doc.shown
      ? { ok: true, blocks, kept: true }
      : { ok: true, blocks };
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
    if (outcome === null || !outcome.ok) return null;
    this.current = {
      ...this.document(doc.path, latest.revision, outcome.merged),
      source: latest.content,
    };
    if (this.isDirty) {
      this.drafts.save(this.projectName, doc.path, {
        baseRevision: latest.revision,
        content: outcome.merged,
      });
    } else this.drafts.delete(this.projectName, doc.path);
    const blocks = toViewBlocks(outcome.merged, this.current.blocks);
    return { ok: true, blocks, notice: { message: "M-14", actions: [] } };
  }

  /** REQ-022, REQ-023: applies the draft, unless it belongs to another revision. Null: no draft offered. */
  restoreDraft(): Outcome | null {
    const doc = this.current;
    const draft = this.draft;
    if (doc === null || draft === null || this.phase !== "draft-offered") return null;
    if (draft.baseRevision !== doc.revision) {
      this.phase = "draft-outdated";
      return { ok: false, notice: { message: "M-07", actions: ["keep-copy", "discard"] } };
    }
    this.current = { ...this.document(doc.path, doc.revision, draft.content), source: doc.source };
    this.draft = null;
    this.phase = "editing";
    return { ok: true, blocks: toViewBlocks(draft.content, this.current.blocks) };
  }

  /** REQ-024: the writer discards the offered draft and edits the loaded version. */
  discardDraft(): void {
    if (this.current === null || this.draft === null) return;
    this.drafts.delete(this.projectName, this.current.path);
    this.draft = null;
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
    this.drafts.delete(this.projectName, doc.path);
    return { ok: true, state: this.present(doc.path, outcome) };
  }

  /** REQ-018: the written-back source, or the offered draft, named like the document. */
  copy(): DocumentCopy | null {
    if (this.current === null) return null;
    const content = this.draft !== null ? this.draft.content : this.current.written;
    return { fileName: this.current.path.split("/").pop()!, content };
  }

  /** UC-01 steps 1-2: connect, then open the document of the link or ask for a path (REQ-025). */
  async start(token: string | null, doc: string | null): Promise<ViewState> {
    if (token === null) return { kind: "message", message: "M-03" };
    const connection = await this.store.connect();
    if (!connection.ok) {
      return { kind: "message", message: connection.reason === "rejected" ? "M-03" : "M-01" };
    }
    this.projectName = connection.projectName;
    return doc === null
      ? { kind: "ask-path", projectName: this.projectName }
      : await this.open(doc);
  }

  /** SM-01 Loading -> Clean or DraftOffered, or a message; the path field stays available. */
  async open(path: string): Promise<ViewState> {
    this.current = null;
    this.phase = "editing";
    this.draft = null;
    return this.present(path, await this.store.load(path));
  }

  private present(path: string, outcome: LoadOutcome): ViewState {
    this.current = null;
    this.phase = "editing";
    this.draft = null;
    if (!outcome.ok) {
      const message = LOAD_MESSAGE[outcome.reason];
      if (message === "M-03") return { kind: "message", message };
      return { kind: "ask-path", projectName: this.projectName, message };
    }
    const { content, revision } = outcome.document;
    this.current = this.document(path, revision, content);
    const view = toViewBlocks(content, this.current.blocks);
    const state: ViewState = {
      kind: "document",
      projectName: this.projectName,
      path,
      blocks: view,
    };
    if (showsOnlyTitle(view)) state.hint = "M-04";
    const draft = this.drafts.load(this.projectName, path);
    if (draft !== null && draft.content === content) this.drafts.delete(this.projectName, path);
    else if (draft !== null) {
      this.draft = draft;
      this.phase = "draft-offered";
      state.notice = { message: "M-13", actions: ["restore", "discard"] };
    }
    return state;
  }

  /** A freshly read document; `shown`: what the editor already shows of it, after a save. */
  private document(
    path: string,
    revision: string,
    source: string,
    shown?: FinalSequence,
  ): OpenDocument {
    const blocks = this.reader.read(source);
    const writer = new SourceWriter(source, blocks);
    let origins = new Map(blocks.map((_, id) => [id, id]));
    let sequence: FinalSequence = writer.sequenceFor(new Map());
    let plan = writer.plan(sequence)!;
    if (shown !== undefined) {
      const saved = savedOrigins(shown);
      const kept = writer.plan(inBlockIds(shown, saved));
      if (kept !== null) {
        origins = saved;
        sequence = inBlockIds(shown, saved);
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
      if (doc === null || this.draft !== null || doc.path !== path) return;
      if (this.isDirty) {
        this.drafts.save(this.projectName, doc.path, {
          baseRevision: doc.revision,
          content: doc.written,
        });
      } else this.drafts.delete(this.projectName, doc.path);
    });
  }
}
