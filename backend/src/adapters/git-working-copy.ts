/** Working Copy Adapter: anti-corruption layer around the file system and `git` (arc42 chapter 5). */
import { hasDocumentExtension, isGitSegment } from "../domain/document-path.ts";
import type { DocumentFile, Readiness, WorkingCopy } from "../domain/working-copy.ts";
import type { GitCli } from "./git-cli.ts";

export class GitWorkingCopy implements WorkingCopy {
  constructor(private readonly git: GitCli, private readonly project: string) {}

  async readiness(): Promise<Readiness> {
    const root = await realPathOrNull(this.project);
    const top = await this.git.run(this.project, ["rev-parse", "--show-toplevel"]);
    if (root === null || top.code !== 0) return { ready: false, reason: "not-a-working-copy" };
    if ((await realPathOrNull(top.stdout.trim())) !== root) {
      return { ready: false, reason: "not-top-level" };
    }
    const upstream = await this.git.run(root, ["rev-parse", "--verify", "--quiet", "@{upstream}"]);
    if (upstream.code !== 0) return { ready: false, reason: "no-upstream" };
    const ahead = await this.git.run(root, ["rev-list", "--count", "@{upstream}..HEAD"]);
    if (ahead.code !== 0 || ahead.stdout.trim() !== "0") {
      return { ready: false, reason: "unshared-commits" };
    }
    return { ready: true, root, name: baseName(root) };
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

  /** VR-04: the real path is a regular file inside the project; VR-02 and VR-03 hold for it too (SEC-02). */
  private async resolve(path: string): Promise<{ real: string; size: number } | null> {
    const root = await realPathOrNull(this.project);
    const real = await realPathOrNull(`${this.project}/${path}`);
    if (root === null || real === null) return null;
    const relative = relativeInside(root, real);
    if (relative === null || !hasDocumentExtension(relative)) return null;
    if (relative.split(/[\\/]/).some(isGitSegment)) return null;
    const info = await Deno.stat(real);
    return info.isFile ? { real, size: info.size } : null;
  }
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
