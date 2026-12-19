/**
 * Hand-over (SUC-17, UC-15, ADR-014): the writer's version of one document goes to a new branch
 * for a developer, in both modes. Nothing in the clone changes (BR-122), except that in Git mode
 * the document's draft ends once the remote has the branch (BR-123).
 */
import { handoverBranchName } from "../../../shared/branch-name.ts";
import {
  detailOf,
  type InputProblem,
  type InvalidFileReason,
  saveInputProblem,
} from "./document-service.ts";
import { comparisonKey } from "../../../shared/new-file-path.ts";
import { cleanReason, logged, overBudget } from "./publish.ts";
import { displayRemote, UNNAMED_REMOTE } from "./remote-display.ts";
import type { SaveQueue } from "./save-queue.ts";
import type { HandoverWorkingCopy, NewFile, PublishTarget, SearchLimit } from "./working-copy.ts";

/** D-R3-7: the search for the commit the writer started from. */
export const PARENT_SEARCH: SearchLimit = { commits: 200, ms: 5000 };
/** SUC-17 step 7: after three taken names the hand-over gives up. */
export const MAX_BRANCH_TRIES = 3;

export interface HandoverRequest {
  path: string;
  /** The revision the writer's text started from. */
  baseRevision: string;
  content: string;
  files: readonly NewFile[];
}

export type HandoverError =
  | "INVALID_PATH"
  | "INVALID_REQUEST"
  | "LENGTH_REQUIRED"
  | "TOO_LARGE"
  | "NOT_FOUND"
  | "NO_BRANCH"
  | "NAME_TAKEN"
  | "LFS"
  | "INVALID_FILE"
  | "WORKING_COPY_NOT_READY"
  | "REMOTE_REJECTED"
  | "REMOTE_UNREACHABLE"
  | "BUSY"
  | "INTERNAL";

export type HandoverResult =
  | { ok: true; branch: string; commit: string; parentFound: boolean; remote: string }
  | {
    ok: false;
    error: HandoverError;
    detail?: string;
    /** `NAME_TAKEN`, `LFS`, `INVALID_FILE`: the new file the answer is about. */
    path?: string;
    /** `INVALID_FILE`: why. */
    reason?: InvalidFileReason;
    /** `REMOTE_REJECTED`: the remote's reason, cleaned (SUC-16 step 8). */
    remoteReason?: string;
  };

/**
 * Git mode (BR-123, D-R3-7): what the hand-over asks of the drafts. Both run inside the save
 * queue the hand-over shares with the Draft Service.
 */
export interface HandoverDrafts {
  /** The base commit of the document's draft entry, or null without one. */
  baseCommitOf(path: string): Promise<string | null>;
  /**
   * SUC-17 step 2, as SUC-16 step 3: the picture entries the handed-over text refers to, read from
   * their files; a picture whose file has other bytes than its entry is left out (BR-46).
   */
  picturesFor(path: string, bytes: Uint8Array): Promise<NewFile[]>;
  /**
   * BR-123: SUC-15 for the document's draft, if its file still has the recorded bytes (BR-46);
   * pictures stay (BR-107). Never undoes the hand-over.
   */
  endHandedOver(path: string): Promise<void>;
}

/** The mode the hand-over serves; only Git mode has drafts (ADR-014). */
export type HandoverMode = { mode: "wiki" } | { mode: "git"; drafts: HandoverDrafts };

export class HandoverService {
  private readonly drafts: HandoverDrafts | null;

  constructor(
    private readonly workingCopy: HandoverWorkingCopy,
    private readonly queue: SaveQueue,
    private readonly context: HandoverMode = { mode: "wiki" },
    private readonly log: (line: string) => void = () => {},
    private readonly now: () => Date = () => new Date(),
    private readonly search: SearchLimit = PARENT_SEARCH,
  ) {
    this.drafts = context.mode === "git" ? context.drafts : null;
  }

  /** ARCH-12: no further request fits into the save queue; checked before the body is read. */
  get isBusy(): boolean {
    return this.queue.isBusy;
  }

  /** SUC-17: validates as a save does (SUC-11), then hands over behind every earlier save. */
  handover(request: HandoverRequest): Promise<HandoverResult> {
    const bytes = new TextEncoder().encode(request.content);
    const invalid = saveInputProblem(request.path, request.baseRevision, bytes, request.files);
    if (invalid !== null) return Promise.resolve(failed(invalid));
    if (this.queue.isBusy) return Promise.resolve({ ok: false, error: "BUSY" });
    return this.queue.run(async () => {
      let result: HandoverResult;
      try {
        result = await this.handoverNow(request, bytes);
      } catch (e) {
        result = { ok: false, error: "INTERNAL", detail: detailOf(e) };
      }
      this.log(handoverLine(request.path, result));
      return result;
    });
  }

  private async handoverNow(request: HandoverRequest, bytes: Uint8Array): Promise<HandoverResult> {
    const wc = this.workingCopy;
    const { path } = request;
    const local = await this.localFileProblem(request.files);
    if (local !== null) return local;
    const files = await this.withDraftPictures(path, bytes, request.files);
    if (overBudget([bytes.length, ...files.map((f) => f.bytes.length)])) {
      return { ok: false, error: "TOO_LARGE" };
    }
    const target = await wc.publishTarget();
    if (target === null) return { ok: false, error: "NO_BRANCH" };
    const fetched = await wc.fetchUpstream(target);
    if (fetched.kind === "unreachable") return { ok: false, error: "REMOTE_UNREACHABLE" };
    if (fetched.kind === "target-changed") return { ok: false, error: "NO_BRANCH" };
    const tip = fetched.tip;
    const found = await this.parentOf(path, request.baseRevision, tip);
    const parent = found ?? tip;
    const taken = await this.takenFile(files, parent, tip);
    if (taken !== null) return { ok: false, error: "NAME_TAKEN", path: taken };
    const held = await wc.holds(parent, files.map((f) => ({ kind: "new-file", ...f })));
    const added = files.filter((f) => !held.has(f.path)).map((f) => ({
      kind: "new-file" as const,
      ...f,
    }));
    const message = `Writer's version of ${path}`;
    let prepared = await wc.prepareCommit(
      parent,
      [{ kind: "document", path, bytes }, ...added],
      message,
    );
    if (prepared.kind === "not-found") {
      // UC-15 2b: the parent no longer has the document; the writer's version comes back as new.
      prepared = await wc.prepareCommit(
        parent,
        [{ kind: "new-file", path, bytes }, ...added],
        message,
      );
    }
    if (prepared.kind === "not-found") return { ok: false, error: "NOT_FOUND" };
    if (prepared.kind === "taken") return { ok: false, error: "NAME_TAKEN", path: prepared.path };
    if (prepared.kind !== "prepared") {
      return { ok: false, error: "WORKING_COPY_NOT_READY", detail: prepared.kind };
    }
    const pushed = await this.pushToNewBranch(target, path, prepared.commit);
    if (!pushed.ok) return pushed;
    // The remote has the branch (BR-81): from here on the hand-over counts.
    await this.endDraft(path);
    return {
      ok: true,
      branch: pushed.branch,
      commit: prepared.commit,
      parentFound: found !== null,
      remote: await this.remoteName(target),
    };
  }

  /** Step 2: the request's new files, then the draft's pictures no sent file replaces. */
  private async withDraftPictures(
    path: string,
    bytes: Uint8Array,
    sent: readonly NewFile[],
  ): Promise<readonly NewFile[]> {
    if (this.drafts === null) return sent;
    const keys = new Set(sent.map((f) => comparisonKey(f.path)));
    const stored = await this.drafts.picturesFor(path, bytes);
    return [...sent, ...stored.filter((f) => !keys.has(comparisonKey(f.path)))];
  }

  /** SUC-11 "check new paths", the checks of the clone: ignored, attributes, LFS, folders. */
  private async localFileProblem(files: readonly NewFile[]): Promise<HandoverResult | null> {
    if (files.length === 0) return null;
    const wc = this.workingCopy;
    const readiness = await wc.readiness(this.context.mode);
    if (!readiness.ready) {
      return { ok: false, error: "WORKING_COPY_NOT_READY", detail: readiness.reason };
    }
    for (const f of files) {
      const state = await wc.checkNewPath(f.path);
      if (state.kind === "lfs") return { ok: false, error: "LFS", path: f.path };
      if (state.kind === "refused") {
        return { ok: false, error: "INVALID_FILE", path: f.path, reason: state.reason };
      }
      // A name the working tree takes does not matter: the branch is built off the clone.
    }
    return null;
  }

  /** Step 3, D-R3-7: the draft's base commit, else the commit whose file has the base revision. */
  private async parentOf(path: string, revision: string, tip: string): Promise<string | null> {
    const wc = this.workingCopy;
    const base = await this.drafts?.baseCommitOf(path) ?? null;
    if (base !== null && await wc.isAncestor(base, tip)) return base;
    return await wc.commitWithRevision(tip, path, revision, this.search);
  }

  /**
   * Step 4, D2 of #135: the first new file whose name the parent's or the tip's tree takes with
   * other bytes; the same bytes at the same path are no conflict.
   */
  private async takenFile(
    files: readonly NewFile[],
    parent: string,
    tip: string,
  ): Promise<string | null> {
    if (files.length === 0) return null;
    const wc = this.workingCopy;
    for (const commit of parent === tip ? [tip] : [parent, tip]) {
      const held = await wc.holds(commit, files.map((f) => ({ kind: "new-file", ...f })));
      const taken = await wc.takenIn(commit, files.filter((f) => !held.has(f.path)));
      if (taken !== null) return taken;
    }
    return null;
  }

  /**
   * Step 7: the branch of today, then `-2` and `-3` while the name is taken. A lost answer counts
   * if the remote's branch has the commit (UC-14 5c).
   */
  private async pushToNewBranch(
    target: PublishTarget,
    path: string,
    commit: string,
  ): Promise<{ ok: true; branch: string } | HandoverResult & { ok: false }> {
    const wc = this.workingCopy;
    const day = this.now();
    for (let n = 1; n <= MAX_BRANCH_TRIES; n++) {
      const branch = handoverBranchName(path, day, n);
      if (!(await wc.branchNameValid(branch))) {
        return { ok: false, error: "INVALID_REQUEST", detail: "branch: check-ref-format" };
      }
      const pushed = await wc.push(commit, { kind: "new-branch", branch, from: target.branch });
      if (pushed.kind === "accepted") return { ok: true, branch };
      if (pushed.kind === "taken") continue;
      if (pushed.kind === "refused") {
        return { ok: false, error: "REMOTE_REJECTED", remoteReason: cleanReason(pushed.reason) };
      }
      if (pushed.kind === "unreachable") {
        const tip = await wc.remoteBranchTip(branch, target.branch);
        return tip.kind === "found" && tip.tip === commit
          ? { ok: true, branch }
          : { ok: false, error: "REMOTE_UNREACHABLE" };
      }
      return { ok: false, error: "INTERNAL", detail: pushed.kind };
    }
    return { ok: false, error: "BUSY", detail: "three branch names taken" };
  }

  /** BR-123 after the push: a draft that cannot end never undoes the hand-over (BR-81). */
  private async endDraft(path: string): Promise<void> {
    try {
      await this.drafts?.endHandedOver(path);
    } catch (e) {
      this.log(`handover: draft of ${logged(path)} not ended: ${detailOf(e)}`);
    }
  }

  /** T-029: the remote by its allow-list; a failure to read it never undoes the hand-over. */
  private async remoteName(target: PublishTarget): Promise<string> {
    try {
      const url = await this.workingCopy.remoteUrl(target.branch);
      return url === null ? UNNAMED_REMOTE : displayRemote(url);
    } catch (e) {
      this.log(`handover: remote not read: ${detailOf(e)}`);
      return UNNAMED_REMOTE;
    }
  }
}

/** A refused save input, as the hand-over answers it. */
function failed(result: InputProblem): HandoverResult {
  const answer: HandoverResult = { ok: false, error: result.error };
  if (result.path !== undefined) answer.path = result.path;
  if (result.reason !== undefined) answer.reason = result.reason;
  return answer;
}

/** BR-130: one log line per hand-over, with names and reasons escaped. */
export function handoverLine(path: string, result: HandoverResult): string {
  if (result.ok) {
    const found = result.parentFound ? "" : " (parent not found)";
    return `handover ${logged(path)}: ${result.commit} to new branch ${result.branch}${found}`;
  }
  const why = result.remoteReason !== undefined ? ` (${logged(result.remoteReason)})` : "";
  return `handover ${logged(path)}: ${result.error}${why}`;
}
