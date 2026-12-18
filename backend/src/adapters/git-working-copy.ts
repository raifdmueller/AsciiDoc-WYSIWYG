/** Working Copy Adapter: anti-corruption layer around the file system and `git` (arc42 chapter 5). */
import { hasDocumentExtension, isGitSegment } from "../../../shared/document-path.ts";
import { extensionType } from "../../../shared/image-type.ts";
import {
  type DocumentFile,
  type DocumentStatus,
  type FetchResult,
  type Incoming,
  NETWORK_TIMEOUT_MS,
  type PrepareResult,
  type PushResult,
  type Readiness,
  type SavingWorkingCopy,
  type Snapshot,
  WorkingCopyFailure,
} from "../domain/working-copy.ts";
import type { GitCli, GitResult } from "./git-cli.ts";

interface Resolved {
  root: string;
  real: string;
  relative: string;
  size: number;
}

export class GitWorkingCopy implements SavingWorkingCopy {
  constructor(
    private readonly git: GitCli,
    private readonly project: string,
    private readonly log: (line: string) => void = () => {},
    private readonly networkTimeoutMs = NETWORK_TIMEOUT_MS,
  ) {}

  async readiness(): Promise<Readiness> {
    const root = await realPathOrNull(this.project);
    const top = await this.git.run(this.project, ["rev-parse", "--show-toplevel"]);
    if (root === null || top.code !== 0) return { ready: false, reason: "not-a-working-copy" };
    if ((await realPathOrNull(top.stdout.trim())) !== root) {
      return { ready: false, reason: "not-top-level" };
    }
    const unsafe = await this.unsafeLocalSetting(root);
    if (unsafe !== null) return { ready: false, reason: "unsafe-configuration", detail: unsafe };
    const upstream = await this.git.run(root, ["rev-parse", "--verify", "--quiet", "@{upstream}"]);
    if (upstream.code !== 0) return { ready: false, reason: "no-upstream" };
    const ahead = await this.git.run(root, ["rev-list", "--count", "@{upstream}..HEAD"]);
    if (ahead.code !== 0 || ahead.stdout.trim() !== "0") {
      return { ready: false, reason: "unshared-commits" };
    }
    return { ready: true, root, name: baseName(root) };
  }

  /**
   * T-013, OWASP review F-1: the first setting of the working copy's own configuration (scopes
   * local and worktree, includes followed) that makes `git` run a program or reach elsewhere.
   * The machine's own system and global configuration is trusted.
   */
  private async unsafeLocalSetting(root: string): Promise<string | null> {
    const r = await this.git.run(root, ["config", "--list", "--show-scope", "--name-only", "-z"]);
    if (r.code !== 0) throw failure("config", r);
    const fields = r.stdout.split("\0");
    for (let i = 0; i + 1 < fields.length; i += 2) {
      const [scope, name] = [fields[i], fields[i + 1].toLowerCase()];
      if ((scope === "local" || scope === "worktree") && UNSAFE_SETTING.test(name)) return name;
    }
    return null;
  }

  async listDocuments(): Promise<Uint8Array[]> {
    const r = await this.git.runBytes(await this.root(), ["ls-files", "-z"]);
    if (r.code !== 0) throw failure("ls-files", { ...r, stdout: "" });
    const paths: Uint8Array[] = [];
    let start = 0;
    for (let i = 0; i < r.stdout.length; i++) {
      if (r.stdout[i] !== 0) continue;
      if (i > start) paths.push(r.stdout.slice(start, i));
      start = i + 1;
    }
    return paths;
  }

  async resolveDocument(path: string): Promise<"found" | "not-found"> {
    return (await this.resolve(path)) === null ? "not-found" : "found";
  }

  async readDocument(path: string, maxBytes: number): Promise<DocumentFile> {
    const resolved = await this.resolve(path);
    if (resolved === null) return { kind: "not-found" };
    if (resolved.size > maxBytes) return { kind: "too-large" };
    try {
      return { kind: "found", bytes: await Deno.readFile(resolved.real) };
    } catch {
      return { kind: "not-found" };
    }
  }

  async readImage(path: string, maxBytes: number): Promise<DocumentFile> {
    const resolved = await this.resolve(path, isImageName);
    if (resolved === null) return { kind: "not-found" };
    return await readRegularFile(resolved.real, maxBytes);
  }

  async resolveImage(path: string): Promise<"found" | "not-found"> {
    return (await this.resolve(path, isImageName)) === null ? "not-found" : "found";
  }

  async isVisible(path: string): Promise<boolean> {
    // D-R2-9: tracked, or untracked and not ignored. `--literal-pathspecs` keeps `*` literal.
    const r = await this.git.run(await this.root(), [
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      path,
    ]);
    if (r.code !== 0) throw failure("ls-files", { ...r, stdout: "" });
    return r.stdout.split("\0").includes(path);
  }

  async documentStatus(path: string): Promise<DocumentStatus> {
    // A document that is gone, for example deleted by a fast-forward, is not tracked any more.
    const doc = await this.resolve(path);
    if (doc === null) return "untracked";
    const tracked = await this.git.run(doc.root, [
      "ls-files",
      "--error-unmatch",
      "--",
      doc.relative,
    ]);
    if (tracked.code !== 0) return "untracked";
    const diff = await this.git.run(doc.root, ["diff", "--quiet", "HEAD", "--", doc.relative]);
    if (diff.code > 1) throw failure("diff", diff);
    return diff.code === 0 ? "clean" : "modified";
  }

  async hasUnsharedCommits(): Promise<boolean> {
    return (await this.count("@{upstream}..HEAD")) > 0;
  }

  async fetch(): Promise<FetchResult> {
    const { remote } = await this.upstream();
    const r = await this.git.run(
      await this.root(),
      [...this.stallLimit(), "fetch", "--quiet", remote],
      this.networkTimeoutMs,
    );
    if (r.code === 0) return "fetched";
    this.log(`fetch failed: ${describe(r)}`);
    return "unreachable";
  }

  async incoming(path: string): Promise<Incoming> {
    const doc = await this.resolveOrFail(path);
    const commits = await this.count("HEAD..@{upstream}");
    if (commits === 0) return { commits, touchesDocument: false };
    const touching = await this.git.run(doc.root, [
      "rev-list",
      "-1",
      "HEAD..@{upstream}",
      "--",
      doc.relative,
    ]);
    if (touching.code !== 0) throw failure("rev-list", touching);
    return { commits, touchesDocument: touching.stdout.trim() !== "" };
  }

  async fastForward(): Promise<boolean> {
    const r = await this.git.run(await this.root(), [
      "merge",
      "--ff-only",
      "--quiet",
      "@{upstream}",
    ]);
    if (r.code !== 0) this.log(`fast-forward failed: ${describe(r)}`);
    return r.code === 0;
  }

  async snapshot(): Promise<Snapshot> {
    const r = await this.git.run(await this.root(), ["rev-parse", "--verify", "HEAD"]);
    if (r.code !== 0) throw failure("rev-parse", r);
    return { head: r.stdout.trim() };
  }

  async prepareCommit(path: string, bytes: Uint8Array, message: string): Promise<PrepareResult> {
    const doc = await this.resolve(path); // SEC-09: again, right before building the commit
    if (doc === null) return { kind: "not-found" };
    const head = await this.git.run(doc.root, ["rev-parse", "--verify", "HEAD"]);
    if (head.code !== 0) throw failure("rev-parse", head);
    const parent = head.stdout.trim();
    // ADR-012: a temporary index in a private folder; the working tree and its index stay as they are.
    const folder = await Deno.makeTempDir({ prefix: "aw-save-" });
    const indexFile = `${folder}/index`;
    const run = (args: string[], input?: Uint8Array) =>
      this.git.run(doc.root, args, undefined, { indexFile, input });
    try {
      const read = await run(["read-tree", parent]);
      if (read.code !== 0) throw failure("read-tree", read);
      const entry = await run(["ls-files", "--stage", "-z", "--", doc.relative]);
      const mode = /^(\d{6}) /.exec(entry.stdout)?.[1];
      if (entry.code !== 0 || mode === undefined) throw failure("ls-files", entry);
      // The attributes Git applies to the path, as `git add` would (S-03).
      const blob = await run(["hash-object", "-w", `--path=${doc.relative}`, "--stdin"], bytes);
      if (blob.code !== 0) throw failure("hash-object", blob);
      const update = await run([
        "update-index",
        "--cacheinfo",
        `${mode},${blob.stdout.trim()},${doc.relative}`,
      ]);
      if (update.code !== 0) throw failure("update-index", update);
      const tree = await run(["write-tree"]);
      if (tree.code !== 0) throw failure("write-tree", tree);
      return await this.commitTree(doc.root, tree.stdout.trim(), parent, message);
    } finally {
      await Deno.remove(folder, { recursive: true }).catch(() => {});
    }
  }

  /** REQ-130: identity, message encoding and signing as `git commit` would use them. */
  private async commitTree(
    root: string,
    tree: string,
    parent: string,
    message: string,
  ): Promise<PrepareResult> {
    const sign = await this.git.run(root, ["config", "--type=bool", "--get", "commit.gpgSign"]);
    const signed = sign.code === 0 && sign.stdout.trim() === "true";
    const r = await this.git.run(root, [
      "commit-tree",
      tree,
      "-p",
      parent,
      ...(signed ? ["-S"] : []),
      "-m",
      message,
    ]);
    if (r.code === 0) return { kind: "prepared", commit: r.stdout.trim(), parent };
    if (/tell me who you are|empty ident|unable to auto-detect|identity unknown/i.test(r.stderr)) {
      return { kind: "no-identity" };
    }
    if (signed) {
      this.log(`signing failed: ${describe(r)}`);
      return { kind: "signing-failed" };
    }
    throw failure("commit-tree", r);
  }

  async push(commit: string): Promise<PushResult> {
    const { remote, ref } = await this.upstream();
    const r = await this.git.run(
      await this.root(),
      [...this.stallLimit(), "push", "--porcelain", remote, `${commit}:${ref}`],
      this.networkTimeoutMs,
    );
    if (r.code === 0) return "accepted";
    this.log(`push failed: ${describe(r)}`);
    if (r.timedOut) return "unreachable";
    const line = r.stdout.split("\n").find((l) => l.startsWith("!")) ?? "";
    if (line.includes("[remote rejected]")) return "rejected";
    if (line.includes("[rejected]")) {
      return /fetch first|non-fast-forward|stale info/.test(line) ? "outdated" : "rejected";
    }
    return /returned error: 403|permission to .* denied/i.test(r.stderr)
      ? "rejected"
      : "unreachable";
  }

  async adopt(
    path: string,
    commit: string,
    parent: string,
    before: Uint8Array,
    after: Uint8Array,
  ): Promise<boolean> {
    const doc = await this.resolve(path);
    if (doc === null || !equalBytes(await Deno.readFile(doc.real), before)) return false;
    const entry = await this.git.run(doc.root, ["ls-tree", "-z", commit, "--", doc.relative]);
    const found = /^(\d{6}) blob ([0-9a-f]+)\t/.exec(entry.stdout);
    if (entry.code !== 0 || found === null) throw failure("ls-tree", entry);
    // Compare and swap: the old value makes update-ref refuse if the branch moved meanwhile.
    const moved = await this.git.run(doc.root, [
      "update-ref",
      "-m",
      "save",
      "HEAD",
      commit,
      parent,
    ]);
    if (moved.code !== 0) {
      this.log(`adopt: branch moved: ${describe(moved)}`);
      return false;
    }
    // The saved bytes, not a checkout: line-ending conversion could give other bytes than the
    // editor's revision. The blob was made from exactly these bytes (prepareCommit).
    let written = false;
    try {
      // ATAM A-06: the file may have changed while the branch moved. A newer edit is never
      // overwritten; it stays as a change on top of the save, which the index takes over anyway.
      const untouched = equalBytes(await Deno.readFile(doc.real), before);
      if (untouched) {
        await writeAtomically(doc.real, after);
        written = true;
      }
      const index = await this.git.run(doc.root, [
        "update-index",
        "--cacheinfo",
        `${found[1]},${found[2]},${doc.relative}`,
      ]);
      if (index.code !== 0) throw failure("update-index", index);
      if (!untouched) this.log("adopt: the document changed while the branch moved; kept it");
      return untouched;
    } catch (e) {
      // ADR-012: the only restore left, for an adoption that failed halfway; only the bytes this
      // adoption wrote are taken back, never an edit made since.
      if (written && equalBytes(await Deno.readFile(doc.real).catch(() => null), after)) {
        await writeAtomically(doc.real, before);
      }
      const back = await this.git.run(doc.root, [
        "update-ref",
        "-m",
        "undo save",
        "HEAD",
        parent,
        commit,
      ]);
      if (back.code !== 0) throw failure("update-ref", back);
      throw e;
    }
  }

  /**
   * Fagan F-04: a killed `git` leaves its transport helper running. An HTTP(S) helper gives up by
   * itself once the transfer stalls for the network timeout. SSH helpers follow the user's SSH settings.
   */
  private stallLimit(): string[] {
    const seconds = Math.max(1, Math.round(this.networkTimeoutMs / 1000));
    return ["-c", "http.lowSpeedLimit=1", "-c", `http.lowSpeedTime=${seconds}`];
  }

  private async upstream(): Promise<{ remote: string; ref: string }> {
    const root = await this.root();
    const branch = await this.git.run(root, ["symbolic-ref", "-q", "HEAD"]);
    if (branch.code !== 0) throw failure("symbolic-ref", branch);
    const r = await this.git.run(root, [
      "for-each-ref",
      "--format=%(upstream:remotename)%00%(upstream:remoteref)",
      branch.stdout.trim(),
    ]);
    const [remote, ref] = r.stdout.trim().split("\0");
    if (r.code !== 0 || !remote || !ref) throw failure("for-each-ref", r);
    return { remote, ref };
  }

  private async count(range: string): Promise<number> {
    const r = await this.git.run(await this.root(), ["rev-list", "--count", range]);
    if (r.code !== 0) throw failure("rev-list", r);
    return Number(r.stdout.trim());
  }

  private async root(): Promise<string> {
    const root = await realPathOrNull(this.project);
    if (root === null) throw new WorkingCopyFailure("project directory is gone");
    return root;
  }

  private async resolveOrFail(path: string): Promise<Resolved> {
    const doc = await this.resolve(path);
    if (doc === null) throw new WorkingCopyFailure("document is gone");
    return doc;
  }

  /**
   * VR-04: the real path is a regular file inside the project with a document (or, for images, an
   * image) extension; VR-02 and VR-03 hold for it too (SEC-02).
   */
  private async resolve(
    path: string,
    named: (name: string) => boolean = hasDocumentExtension,
  ): Promise<Resolved | null> {
    const root = await realPathOrNull(this.project);
    const real = await realPathOrNull(`${this.project}/${path}`);
    if (root === null || real === null) return null;
    const relative = relativeInside(root, real);
    if (relative === null || !named(relative)) return null;
    if (relative.split(/[\\/]/).some(isGitSegment)) return null;
    const info = await Deno.stat(real);
    return info.isFile
      ? { root, real, relative: relative.replaceAll("\\", "/"), size: info.size }
      : null;
  }
}

/**
 * T-013: settings that run programs (filters, diff and merge drivers, SSH and proxy commands,
 * credential helpers, signing programs, remote commands), redirect remotes, allow dangerous
 * transports, or pull in more configuration.
 */
const UNSAFE_SETTING = new RegExp(
  "^(" + [
    String.raw`filter\..+\.(clean|smudge|process)`,
    String.raw`diff\..+\.(textconv|command)`,
    String.raw`diff\.external`,
    String.raw`merge\..+\.driver`,
    String.raw`core\.(sshcommand|gitproxy|askpass|alternaterefscommand)`,
    String.raw`credential\.(.+\.)?helper`,
    String.raw`gpg\.(.+\.)?program`,
    String.raw`gpg\.ssh\.defaultkeycommand`,
    String.raw`trailer\..+\.(command|cmd)`,
    String.raw`url\..+\.(push)?insteadof`,
    String.raw`remote\..+\.(uploadpack|receivepack)`,
    String.raw`protocol\.(.+\.)?allow`,
    String.raw`include\.path`,
    String.raw`includeif\..+\.path`,
  ].join("|") + ")$",
);

/**
 * SEC-07: credentials in URLs never reach the log; output is cut to a sane length. Everything up to
 * the last `@` of a URL is hidden, because a password may contain `@` or `/` (OWASP review F-3).
 */
export function redact(text: string): string {
  return text.replace(/([a-z][a-z0-9+.-]*:\/\/)\S*@/gi, "$1***@").trim().slice(0, 2000);
}

/** Fagan F-06: a reader never sees a half-written document; mode bits are kept. */
async function writeAtomically(target: string, bytes: Uint8Array): Promise<void> {
  const slash = Math.max(target.lastIndexOf("/"), target.lastIndexOf("\\"));
  const temp = `${target.slice(0, slash + 1)}.aw-${crypto.randomUUID()}.tmp`;
  try {
    const mode = (await Deno.stat(target)).mode;
    await Deno.writeFile(temp, bytes, { createNew: true });
    if (mode !== null && Deno.build.os !== "windows") await Deno.chmod(temp, mode & 0o7777);
    await Deno.rename(temp, target);
  } catch (e) {
    await Deno.remove(temp).catch(() => {});
    throw e;
  }
}

function equalBytes(a: Uint8Array | null, b: Uint8Array): boolean {
  return a !== null && a.length === b.length && a.every((x, i) => x === b[i]);
}

function describe(r: GitResult): string {
  return r.timedOut ? "timed out" : `exit ${r.code}: ${redact(r.stderr).replaceAll("\n", " | ")}`;
}

function failure(command: string, r: GitResult): WorkingCopyFailure {
  return new WorkingCopyFailure(`git ${command} failed (${describe(r)})`);
}

async function realPathOrNull(p: string): Promise<string | null> {
  try {
    return await Deno.realPath(p);
  } catch {
    return null;
  }
}

function relativeInside(root: string, real: string): string | null {
  const prefix = root.endsWith("/") || root.endsWith("\\")
    ? root
    : root + (root.includes("\\") ? "\\" : "/");
  return real.startsWith(prefix) ? real.slice(prefix.length) : null;
}

function baseName(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p;
}

/** SUC-10: a real path that keeps an image extension (VR-19). */
function isImageName(name: string): boolean {
  return extensionType(name) !== null;
}

/** SUC-10: at most `maxBytes + 1` bytes of a regular file; a device or pipe is not found. */
export async function readRegularFile(real: string, maxBytes: number): Promise<DocumentFile> {
  let file: Deno.FsFile;
  try {
    file = await Deno.open(real, { read: true });
  } catch {
    return { kind: "not-found" };
  }
  try {
    // SUC-10: the opened file, not only the path checked before, must be a regular file.
    const info = await file.stat();
    if (!info.isFile) return { kind: "not-found" };
    const chunks: Uint8Array[] = [];
    let size = 0;
    const buffer = new Uint8Array(64 * 1024);
    while (size <= maxBytes) {
      const n = await file.read(buffer);
      if (n === null) break;
      chunks.push(buffer.slice(0, n));
      size += n;
    }
    if (size > maxBytes) return { kind: "too-large" };
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const c of chunks) {
      bytes.set(c, offset);
      offset += c.length;
    }
    return { kind: "found", bytes };
  } catch {
    return { kind: "not-found" };
  } finally {
    file.close();
  }
}
