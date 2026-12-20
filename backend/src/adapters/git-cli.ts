/**
 * Runs `git` safely (REQ-039, REQ-041, SEC-10):
 * absolute executable, no shell, fixed options, scrubbed environment, no prompts, no repository hooks.
 */
import { execFile } from "node:child_process";

/** ADR-012: what a single call may add: standard input, and a temporary index. */
export interface GitOptions {
  input?: Uint8Array;
  /**
   * False only for a command that reads paths from standard input and refuses pathspec magic
   * (`check-ignore`): its paths are no pathspecs, so `--literal-pathspecs` changes nothing for it.
   */
  literalPathspecs?: boolean;
  /** Sets `GIT_INDEX_FILE` for this call only. */
  indexFile?: string;
}

export interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
  /** The call ran longer than its timeout and was killed. */
  timedOut: boolean;
}

/** As GitResult, with standard output as bytes: names that are not UTF-8 stay as they are (S-07). */
export interface GitBytesResult extends Omit<GitResult, "stdout"> {
  stdout: Uint8Array;
}

/** OWASP review F-2: local `git` commands give up after one minute, so a hang cannot block saves. */
export const LOCAL_TIMEOUT_MS = 60_000;

export class GitCli {
  private constructor(
    readonly executable: string,
    private readonly env: Record<string, string>,
    private readonly emptyHooksDir: string,
    private readonly localTimeoutMs: number,
  ) {}

  static async create(
    executable: string,
    inheritedEnv: Record<string, string>,
    localTimeoutMs = LOCAL_TIMEOUT_MS,
  ): Promise<GitCli> {
    const emptyHooksDir = await Deno.makeTempDir({ prefix: "aw-no-hooks-" });
    return new GitCli(executable, scrubEnvironment(inheritedEnv), emptyHooksDir, localTimeoutMs);
  }

  /** Paths in `args` must follow a `--` separator; `--literal-pathspecs` disables pathspec magic. */
  run(
    cwd: string,
    args: string[],
    timeoutMs = this.localTimeoutMs,
    options: GitOptions = {},
  ): Promise<GitResult> {
    return this.runBytes(cwd, args, timeoutMs, options).then((r) => ({
      ...r,
      stdout: new TextDecoder().decode(r.stdout),
    }));
  }

  /** As `run`, but standard output is returned as raw bytes. */
  runBytes(
    cwd: string,
    args: string[],
    timeoutMs = this.localTimeoutMs,
    options: GitOptions = {},
  ): Promise<GitBytesResult> {
    const fixed = [
      "-c",
      `core.hooksPath=${this.emptyHooksDir}`,
      "-c",
      "core.fsmonitor=false",
      // BR-136: a submodule has its own configuration, which BR-132 does not check.
      "-c",
      "submodule.recurse=false",
      "-c",
      "fetch.recurseSubmodules=false",
      ...(options.literalPathspecs === false ? [] : ["--literal-pathspecs"]),
    ];
    // ADR-012: the one environment override a call may set.
    const env = options.indexFile === undefined
      ? this.env
      : { ...this.env, GIT_INDEX_FILE: options.indexFile };
    return new Promise((resolve) => {
      const child = execFile(
        this.executable,
        [...fixed, ...args],
        {
          cwd,
          env,
          shell: false,
          windowsHide: true,
          maxBuffer: 64 * 1024 * 1024,
          timeout: timeoutMs,
          killSignal: "SIGKILL",
          encoding: "buffer",
        },
        (err, stdout, stderr) => {
          const timedOut = err !== null && err.killed === true;
          const code = err ? (typeof err.code === "number" ? err.code : 128) : 0;
          resolve({
            code,
            stdout: new Uint8Array(stdout),
            stderr: new TextDecoder().decode(stderr),
            timedOut,
          });
        },
      );
      // Without input, standard input stays open, as before (a command that reads it waits).
      if (options.input !== undefined) {
        // A command that exits before reading all input must not crash the backend (EPIPE).
        child.stdin?.on("error", () => {});
        child.stdin?.end(options.input);
      }
    });
  }

  async dispose(): Promise<void> {
    await Deno.remove(this.emptyHooksDir, { recursive: true }).catch(() => {});
  }
}

export function scrubEnvironment(env: Record<string, string>): Record<string, string> {
  const clean = Object.fromEntries(Object.entries(env).filter(([k]) => !/^GIT_/i.test(k)));
  return { ...clean, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };
}

/** Finds `git` on absolute PATH entries only, so the project directory is never searched. */
export function locateGit(pathVariable: string, os: typeof Deno.build.os): string | null {
  const windows = os === "windows";
  const names = windows ? ["git.exe"] : ["git"];
  for (const entry of pathVariable.split(windows ? ";" : ":")) {
    if (!isAbsolute(entry, windows)) continue;
    for (const name of names) {
      const candidate = `${entry.replace(/[\\/]+$/, "")}/${name}`;
      try {
        if (Deno.statSync(candidate).isFile) return candidate;
      } catch {
        // not here
      }
    }
  }
  return null;
}

function isAbsolute(p: string, windows: boolean): boolean {
  return windows ? /^([A-Za-z]:[\\/]|\\\\)/.test(p) : p.startsWith("/");
}
