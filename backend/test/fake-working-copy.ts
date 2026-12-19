// In-memory WorkingCopy for service tests (Chicago style: a fake with Git-like behaviour, not a mock).
import type {
  Change,
  DocumentFile,
  DocumentStatus,
  FetchResult,
  GitState,
  Incoming,
  NewFile,
  NewPathState,
  PrepareResult,
  PushResult,
  PushTarget,
  Readiness,
  SavingWorkingCopy,
  Snapshot,
} from "../src/domain/working-copy.ts";
import { WorkingCopyFailure } from "../src/domain/working-copy.ts";
import { comparisonKey } from "../../shared/new-file-path.ts";

type Bytes = Uint8Array<ArrayBuffer>;

export class FakeWorkingCopy implements SavingWorkingCopy {
  /** Commits of the local branch; each is the full set of committed files. */
  readonly history: { message: string; files: Map<string, Bytes> }[];
  readonly pushed: string[] = [];
  readonly untracked = new Set<string>();
  unshared = false;
  reachable = true;
  incomingCommits = 0;
  incomingTouches = false;
  fastForwardWorks = true;
  /** Files the incoming commits change; a fast-forward takes them over into a new commit. */
  incomingFiles = new Map<string, Bytes>();
  identity = true;
  signing = true;
  pushResults: PushResult[] = [];
  failOn: string | null = null;
  /** Called before each push, commit or fetch; lets a test act while a save runs. */
  beforePush: () => Promise<void> = () => Promise.resolve();
  beforeCommit: () => void = () => {};
  afterFetch: () => void = () => {};
  /** Commit ids pushed, in order. */
  readonly pushedCommits: string[] = [];
  /** Commits built off the branch by prepareCommit, by id (ADR-012). */
  readonly prepared = new Map<string, { message: string; files: Map<string, Bytes> }>();
  /** Lets a test act after the push, before the adoption. */
  beforeAdopt: () => void = () => {};
  /** Paths Git tracks besides `files`, as raw bytes; they do not resolve (deleted, links out, folders). */
  readonly trackedOnly: Uint8Array[] = [];
  resolveCalls = 0;
  /** Lets a test act while a listing runs. */
  beforeList: () => Promise<void> = () => Promise.resolve();
  /** Files Git ignores (D-R2-9). */
  readonly ignored = new Set<string>();
  /** Lets a test act while an image is read. */
  beforeRead: () => Promise<void> = () => Promise.resolve();
  /** SUC-11: paths Git LFS handles, paths whose attributes change files, folders behind links. */
  readonly lfs = new Set<string>();
  readonly attributes = new Set<string>();
  readonly linkedFolders = new Set<string>();
  /** REQ-047: an unsafe local setting that appeared after the start. */
  unsafeSetting: string | null = null;

  constructor(readonly files: Map<string, Bytes> = new Map()) {
    this.history = [{ message: "init", files: new Map(files) }];
  }

  private get head() {
    return this.history[this.history.length - 1].files;
  }

  private check(operation: string) {
    if (this.failOn === operation) throw new WorkingCopyFailure(`${operation} failed`);
  }

  readiness(): Promise<Readiness> {
    if (this.unsafeSetting !== null) {
      return Promise.resolve({
        ready: false,
        reason: "unsafe-configuration",
        detail: this.unsafeSetting,
      });
    }
    return Promise.resolve({ ready: true, root: "/project", name: "project" });
  }

  /** SUC-02-R3: what the fake reports in Git mode; tests set it. */
  gitStateValue: GitState = {
    branch: "main",
    upstream: "origin/main",
    publish: "possible",
    workingCopy: "ready",
  };

  gitState(): Promise<GitState> {
    return Promise.resolve(this.gitStateValue);
  }

  /** SUC-11 "check new paths": files and folders compared by their comparison key (VR-24). */
  checkNewPath(path: string): Promise<NewPathState> {
    const key = comparisonKey(path);
    for (const existing of this.files.keys()) {
      if (comparisonKey(existing) === key) return Promise.resolve({ kind: "taken", existing });
      // A folder of the new path that exists as a file, or the new path as a folder.
      const k = comparisonKey(existing);
      if (key.startsWith(`${k}/`) || k.startsWith(`${key}/`)) {
        return Promise.resolve({ kind: "taken", existing });
      }
    }
    const folder = path.slice(0, path.lastIndexOf("/"));
    if ([...this.linkedFolders].some((f) => folder === f || folder.startsWith(`${f}/`))) {
      return Promise.resolve({ kind: "refused", reason: "folder" });
    }
    if (this.ignored.has(path)) return Promise.resolve({ kind: "refused", reason: "ignored" });
    if (this.lfs.has(path)) return Promise.resolve({ kind: "lfs" });
    if (this.attributes.has(path)) {
      return Promise.resolve({ kind: "refused", reason: "attributes" });
    }
    return Promise.resolve({ kind: "free" });
  }

  async listDocuments(): Promise<Uint8Array[]> {
    await this.beforeList();
    this.check("list");
    const enc = new TextEncoder();
    return [...[...this.files.keys()].map((p) => enc.encode(p)), ...this.trackedOnly];
  }

  async resolveDocument(path: string): Promise<"found" | "not-found"> {
    this.resolveCalls++;
    return (await this.readDocument(path, Infinity)).kind === "found" ? "found" : "not-found";
  }

  readDocument(path: string, maxBytes: number): Promise<DocumentFile> {
    const bytes = this.files.get(path);
    if (bytes === undefined) return Promise.resolve({ kind: "not-found" });
    if (bytes.length > maxBytes) return Promise.resolve({ kind: "too-large" });
    return Promise.resolve({ kind: "found", bytes });
  }

  async readImage(path: string, maxBytes: number): Promise<DocumentFile> {
    await this.beforeRead();
    const bytes = this.files.get(path);
    if (bytes === undefined) return { kind: "not-found" };
    if (bytes.length > maxBytes) return { kind: "too-large" };
    return { kind: "found", bytes };
  }

  resolveImage(path: string): Promise<"found" | "not-found"> {
    this.resolveCalls++;
    return Promise.resolve(this.files.has(path) ? "found" : "not-found");
  }

  isVisible(path: string): Promise<boolean> {
    return Promise.resolve(this.files.has(path) && !this.ignored.has(path));
  }

  documentStatus(path: string): Promise<DocumentStatus> {
    if (this.untracked.has(path)) return Promise.resolve("untracked");
    const same = String(this.files.get(path)) === String(this.head.get(path));
    return Promise.resolve(same ? "clean" : "modified");
  }

  hasUnsharedCommits(): Promise<boolean> {
    return Promise.resolve(this.unshared);
  }

  fetch(): Promise<FetchResult> {
    this.check("fetch");
    this.afterFetch();
    return Promise.resolve(this.reachable ? "fetched" : "unreachable");
  }

  incoming(): Promise<Incoming> {
    return Promise.resolve({
      commits: this.incomingCommits,
      touchesDocument: this.incomingTouches,
    });
  }

  fastForward(): Promise<boolean> {
    if (!this.fastForwardWorks) return Promise.resolve(false);
    if (this.incomingFiles.size > 0) {
      const files = new Map(this.head);
      for (const [path, bytes] of this.incomingFiles) {
        files.set(path, bytes);
        this.files.set(path, bytes);
      }
      this.history.push({ message: "incoming", files });
      this.incomingFiles = new Map();
    }
    this.incomingCommits = 0;
    return Promise.resolve(true);
  }

  snapshot(): Promise<Snapshot> {
    return Promise.resolve({ head: String(this.history.length) });
  }

  /** A commit made by someone else in the same working copy. */
  commitByOthers(message: string) {
    this.history.push({ message, files: new Map(this.head) });
  }

  /** Builds a commit off the branch: neither the files nor the history change. */
  prepareCommit(base: string, changes: readonly Change[], message: string): Promise<PrepareResult> {
    this.beforeCommit();
    this.check("commit");
    const documents = changes.filter((c) => c.kind === "document");
    if (documents.some((c) => !this.files.has(c.path))) {
      return Promise.resolve({ kind: "not-found" });
    }
    if (!this.identity) return Promise.resolve({ kind: "no-identity" });
    if (!this.signing) return Promise.resolve({ kind: "signing-failed" });
    const files = new Map(this.head);
    for (const c of documents) files.set(c.path, new Uint8Array(c.bytes));
    for (const f of changes.filter((c) => c.kind === "new-file")) {
      if (files.has(f.path)) return Promise.resolve({ kind: "taken", path: f.path });
      files.set(f.path, new Uint8Array(f.bytes));
    }
    const commit = `c${this.prepared.size + 1}`;
    this.prepared.set(commit, { message, files });
    return Promise.resolve({ kind: "prepared", commit, parent: base });
  }

  async push(commit: string, _target: PushTarget): Promise<PushResult> {
    await this.beforePush();
    this.check("push");
    const result = this.pushResults.shift() ?? { kind: "accepted" };
    if (result.kind === "accepted") {
      this.pushed.push(this.prepared.get(commit)!.message);
      this.pushedCommits.push(commit);
    }
    return result;
  }

  /** Compare and swap of the branch, then the document; nothing changes if either moved. */
  adopt(
    path: string,
    commit: string,
    parent: string,
    before: Uint8Array,
    after: Uint8Array,
    newFiles: readonly NewFile[] = [],
  ): Promise<boolean> {
    this.beforeAdopt();
    this.check("adopt");
    if (String(this.files.get(path)) !== String(before)) return Promise.resolve(false);
    if (String(this.history.length) !== parent) return Promise.resolve(false);
    this.history.push(this.prepared.get(commit)!);
    this.files.set(path, new Uint8Array(after));
    // Exclusive creation: a file that appeared meanwhile is kept, and adoption stops there.
    for (const f of newFiles) {
      if (this.files.has(f.path)) return Promise.resolve(false);
      this.files.set(f.path, new Uint8Array(f.bytes));
    }
    return Promise.resolve(true);
  }
}
