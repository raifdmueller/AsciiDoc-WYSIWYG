/**
 * Composition root of `serve` (SUC-01): checks, wires the building blocks, listens, stops on signals.
 * Exit codes: 0 stopped, 1 invalid arguments or document, 2 project not ready or served by
 * another backend, 3 port taken.
 */
import type { Mode } from "../../../shared/mode.ts";
import { checkDocumentPath } from "../../../shared/document-path.ts";
import { DocumentService } from "../domain/document-service.ts";
import { ImageService, RequestQueue } from "../domain/image-service.ts";
import { stablePort } from "../domain/stable-port.ts";
import type { NotReadyReason } from "../domain/working-copy.ts";
import { acquireCloneLock } from "../adapters/clone-lock.ts";
import { FileAssets } from "../adapters/file-assets.ts";
import { GitCli, locateGit } from "../adapters/git-cli.ts";
import { GitWorkingCopy } from "../adapters/git-working-copy.ts";
import { createHandler } from "../http/handler.ts";
import { newToken } from "../http/token.ts";
import { VERSION } from "../version.ts";
import { parseServeArgs, type ServeOptions, USAGE } from "./args.ts";

export interface Console {
  out(line: string): void;
  err(line: string): void;
}

const NOT_READY: Record<NotReadyReason, string> = {
  "not-a-working-copy": "is not a Git working copy",
  "not-top-level": "is not the top-level directory of its Git working copy",
  "no-upstream": "is on a branch that tracks no remote branch",
  "unshared-commits":
    "has commits that are not on the remote branch yet; push or remove them first",
  "unsafe-configuration":
    "has its own Git configuration with a setting the editor does not allow, because it may run programs; remove the setting, move it to your global configuration, or start the editor on a trusted copy:",
};

export async function serve(argv: string[], console: Console): Promise<number> {
  const parsed = parseServeArgs(argv);
  if (!parsed.ok) {
    console.err(`error: ${parsed.message}`);
    console.err(USAGE);
    return parsed.exitCode;
  }
  if ("help" in parsed) return (console.out(USAGE), 0);
  if ("version" in parsed) return (console.out(VERSION), 0);
  return await start(parsed.options, console);
}

async function start(options: ServeOptions, console: Console): Promise<number> {
  if (options.doc !== undefined && !checkDocumentPath(options.doc).ok) {
    return invalidDoc(options.doc, console);
  }
  const project = options.project ?? Deno.cwd();
  if (!(await isDirectory(project))) {
    console.err(`error: project directory ${project} does not exist`);
    return 1;
  }
  const gitPath = locateGit(Deno.env.get("PATH") ?? "", Deno.build.os);
  if (gitPath === null) {
    console.err("error: git not found on the PATH");
    return 2;
  }
  const git = await GitCli.create(gitPath, Deno.env.toObject());
  try {
    return await startWithGit(options, project, git, console);
  } finally {
    await git.dispose();
  }
}

async function startWithGit(
  options: ServeOptions,
  project: string,
  git: GitCli,
  console: Console,
): Promise<number> {
  const workingCopy = new GitWorkingCopy(git, project, (line) => console.err(line));
  const readiness = await workingCopy.readiness(options.mode);
  if (!readiness.ready) {
    const detail = readiness.detail === undefined ? "" : ` ${readiness.detail}`;
    console.err(`error: ${project} ${NOT_READY[readiness.reason]}${detail}`);
    return 2;
  }
  if (options.doc !== undefined && (await workingCopy.resolveDocument(options.doc)) !== "found") {
    return invalidDoc(options.doc, console);
  }
  // BR-84, BR-94: one backend per clone; the OS frees the lock of a stopped process.
  const lock = await acquireCloneLock(await workingCopy.cloneLockPath());
  if (!lock.ok) {
    const holder = lock.holder === null
      ? "another backend"
      : `another backend (process ${lock.holder})`;
    console.err(`error: ${holder} already serves ${project}; stop it first or use its address`);
    return 2;
  }
  try {
    return await listenUntilStopped(options, readiness, workingCopy, console);
  } finally {
    await lock.release();
  }
}

async function listenUntilStopped(
  options: ServeOptions,
  readiness: { root: string; name: string },
  workingCopy: GitWorkingCopy,
  console: Console,
): Promise<number> {
  const token = newToken();
  const wanted = options.port ?? await stablePort(readiness.root);
  let server: Deno.HttpServer<Deno.NetAddr>;
  try {
    server = listen(wanted, token, options.mode, readiness.name, services(workingCopy), console);
  } catch (e) {
    if (!(e instanceof Deno.errors.AddrInUse)) throw e;
    if (options.port !== undefined) {
      console.err(`error: port ${options.port} is not available`);
      return 3;
    }
    server = listen(0, token, options.mode, readiness.name, services(workingCopy), console);
    console.err(
      `Port ${wanted} is in use; using port ${server.addr.port}. ` +
        "Unsaved drafts from earlier sessions are not available on this port.",
    );
  }

  const port = server.addr.port;
  const doc = options.doc === undefined ? "" : `&doc=${encodeURIComponent(options.doc)}`;
  console.out(`Editor: http://127.0.0.1:${port}/#token=${token}${doc}`);
  stopOnSignals(server);
  await server.finished;
  return 0;
}

/** The domain services over one working copy; image requests share one queue (SUC-10). */
function services(workingCopy: GitWorkingCopy) {
  return {
    documents: new DocumentService(workingCopy),
    images: new ImageService(workingCopy, new RequestQueue()),
    gitState: () => workingCopy.gitState(),
  };
}

function listen(
  port: number,
  token: string,
  mode: Mode,
  projectName: string,
  { documents, images, gitState }: ReturnType<typeof services>,
  console: Console,
) {
  // The handler needs the real port for the Host check; with port 0 it is known only after binding.
  let actualPort = port;
  const handler = createHandler({
    get port() {
      return actualPort;
    },
    token,
    status: { version: VERSION, mode, projectName },
    gitState,
    assets: new FileAssets(),
    documents,
    images,
    log: (line) => console.err(line),
  });
  const server = Deno.serve(
    { hostname: "127.0.0.1", port, onListen: () => {} },
    handler,
  );
  actualPort = server.addr.port;
  return server;
}

function stopOnSignals(server: Deno.HttpServer) {
  const signals: Deno.Signal[] = Deno.build.os === "windows" ? ["SIGINT"] : ["SIGINT", "SIGTERM"];
  const stop = () => {
    for (const s of signals) Deno.removeSignalListener(s, stop);
    server.shutdown();
  };
  for (const s of signals) Deno.addSignalListener(s, stop);
}

function invalidDoc(doc: string, console: Console): number {
  console.err(`error: --doc ${doc} is not an AsciiDoc file inside the project`);
  return 1;
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await Deno.stat(path)).isDirectory;
  } catch {
    return false;
  }
}
