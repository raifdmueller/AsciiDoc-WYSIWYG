/** Working Copy Adapter: anti-corruption layer around the file system and `git` (arc42 chapter 5). */
import { hasDocumentExtension, isGitSegment } from "../domain/document-path.ts";
import {
  type CommitResult,
  type DocumentFile,
  type DocumentStatus,
  type FetchResult,
  type Incoming,
  NETWORK_TIMEOUT_MS,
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

  async writeAndCommit(path: string, bytes: Uint8Array, message: string): Promise<CommitResult> {
    const doc = await this.resolve(path); // SEC-09: again, right before writing
    if (doc === null) return { kind: "not-found" };
    await writeAtomically(doc.real, bytes);
    const r = await this.git.run(doc.root, [
      "commit",
      "--quiet",
      "-m",
      message,
      "--only",
      "--",
      doc.relative,
    ]);
    if (r.code !== 0) {
      if (
        /tell me who you are|empty ident|unable to auto-detect|identity unknown/i.test(r.stderr)
      ) {
        return { kind: "no-identity" };
      }
      throw failure("commit", r);
    }
    const ids = await this.git.run(doc.root, ["rev-parse", "HEAD", "HEAD^"]);
    if (ids.code !== 0) throw failure("rev-parse", ids);
    const [commit, parent] = ids.stdout.trim().split("\n");
    return { kind: "committed", commit, parent };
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

  async restore(path: string, to: string, commit: string | null): Promise<void> {
    const root = await this.root();
    const relative = (await this.resolve(path))?.relative ?? path;
    if (commit !== null) {
      // The old value makes update-ref refuse if the branch no longer points at our commit.
      const moved = await this.git.run(root, ["update-ref", "-m", "restore", "HEAD", to, commit]);
      if (moved.code !== 0) throw failure("update-ref", moved);
    }
    const file = await this.git.run(root, ["checkout", to, "--", relative]);
    if (file.code !== 0) throw failure("checkout", file);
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

  /** VR-04: the real path is a regular file inside the project; VR-02 and VR-03 hold for it too (SEC-02). */
  private async resolve(path: string): Promise<Resolved | null> {
    const root = await realPathOrNull(this.project);
    const real = await realPathOrNull(`${this.project}/${path}`);
    if (root === null || real === null) return null;
    const relative = relativeInside(root, real);
    if (relative === null || !hasDocumentExtension(relative)) return null;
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
