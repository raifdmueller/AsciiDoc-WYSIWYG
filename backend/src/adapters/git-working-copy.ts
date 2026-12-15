/** Working Copy Adapter: anti-corruption layer around the file system and `git` (arc42 chapter 5). */
import { isGitSegment } from "../domain/document-path.ts";
import type { Readiness, WorkingCopy } from "../domain/working-copy.ts";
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
    const root = await realPathOrNull(this.project);
    const real = await realPathOrNull(`${this.project}/${path}`);
    if (root === null || real === null) return "not-found";
    const relative = relativeInside(root, real);
    if (relative === null || relative.split(/[\\/]/).some(isGitSegment)) return "not-found";
    const info = await Deno.stat(real);
    return info.isFile ? "found" : "not-found";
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
