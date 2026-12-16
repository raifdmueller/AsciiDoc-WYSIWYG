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
  identity = true;
  pushResults: PushResult[] = [];
  failOn: string | null = null;
  /** Called before each push; lets a test act while a save runs. */
  beforePush: () => Promise<void> = () => Promise.resolve();
  restores = 0;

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

  async resolveDocument(path: string): Promise<"found" | "not-found"> {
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
    return Promise.resolve(this.reachable ? "fetched" : "unreachable");
  }

  incoming(): Promise<Incoming> {
    return Promise.resolve({
      commits: this.incomingCommits,
      touchesDocument: this.incomingTouches,
    });
  }

  fastForward(): Promise<boolean> {
    if (this.fastForwardWorks) this.incomingCommits = 0;
    return Promise.resolve(this.fastForwardWorks);
  }

  snapshot(): Promise<Snapshot> {
    return Promise.resolve({ head: String(this.history.length) });
  }

  writeAndCommit(path: string, bytes: Uint8Array, message: string): Promise<CommitResult> {
    this.check("commit");
    this.files.set(path, new Uint8Array(bytes));
    if (!this.identity) return Promise.resolve("no-identity");
    const files = new Map(this.head);
    files.set(path, new Uint8Array(bytes));
    this.history.push({ message, files });
    return Promise.resolve("committed");
  }

  async push(): Promise<PushResult> {
    await this.beforePush();
    this.check("push");
    const result = this.pushResults.shift() ?? "accepted";
    if (result === "accepted") this.pushed.push(this.history[this.history.length - 1].message);
    return result;
  }

  restore(snapshot: Snapshot, path: string): Promise<void> {
    this.restores++;
    this.history.length = Number(snapshot.head);
    const committed = this.head.get(path);
    if (committed) this.files.set(path, committed);
    return Promise.resolve();
  }
}
