// In-memory WorkingCopy for service tests (Chicago style: a fake with Git-like behaviour, not a mock).
import type {
  CommitResult,
  DocumentFile,
  DocumentStatus,
  FetchResult,
  Incoming,
  PushResult,
  Readiness,
  SavingWorkingCopy,
  Snapshot,
} from "../src/domain/working-copy.ts";
import { WorkingCopyFailure } from "../src/domain/working-copy.ts";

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
  pushResults: PushResult[] = [];
  failOn: string | null = null;
  /** Called before each push, commit or fetch; lets a test act while a save runs. */
  beforePush: () => Promise<void> = () => Promise.resolve();
  beforeCommit: () => void = () => {};
  afterFetch: () => void = () => {};
  /** Commit ids pushed, in order. */
  readonly pushedCommits: string[] = [];
  restores = 0;
  /** Paths Git tracks besides `files`, as raw bytes; they do not resolve (deleted, links out, folders). */
  readonly trackedOnly: Uint8Array[] = [];
  resolveCalls = 0;
  /** Lets a test act while a listing runs. */
  beforeList: () => Promise<void> = () => Promise.resolve();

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
    return Promise.resolve({ ready: true, root: "/project", name: "project" });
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

  writeAndCommit(path: string, bytes: Uint8Array, message: string): Promise<CommitResult> {
    this.beforeCommit();
    this.check("commit");
    this.files.set(path, new Uint8Array(bytes));
    if (!this.identity) return Promise.resolve({ kind: "no-identity" });
    const files = new Map(this.head);
    files.set(path, new Uint8Array(bytes));
    this.history.push({ message, files });
    const commit = String(this.history.length);
    return Promise.resolve({ kind: "committed", commit, parent: String(this.history.length - 1) });
  }

  async push(commit: string): Promise<PushResult> {
    await this.beforePush();
    this.check("push");
    const result = this.pushResults.shift() ?? "accepted";
    if (result === "accepted") {
      this.pushed.push(this.history[Number(commit) - 1].message);
      this.pushedCommits.push(commit);
    }
    return result;
  }

  restore(path: string, to: string, commit: string | null): Promise<void> {
    this.restores++;
    if (commit !== null) {
      if (String(this.history.length) !== commit) {
        return Promise.reject(new WorkingCopyFailure("update-ref: branch moved"));
      }
      this.history.length = Number(to);
    }
    const committed = this.history[Number(to) - 1].files.get(path);
    if (committed) this.files.set(path, committed);
    return Promise.resolve();
  }
}
