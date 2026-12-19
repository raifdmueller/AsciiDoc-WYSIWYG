// Starts the backend as a separate process: the compiled binary if AW_BINARY is set, else `deno run`.
// Uses the same permissions as the release binary (ADR-005), so permission gaps show up here.
// Reads: graph:backend/main.ts, graph:web/src/main.ts, web/index.html, web/app.css, web/favicon.svg

export const PERMISSIONS = [
  "--allow-net=127.0.0.1",
  "--allow-run=git",
  "--allow-read",
  "--allow-write",
  "--allow-env",
];

export interface Backend {
  url: string;
  port: number;
  token: string;
  /** Process ID of the backend (BR-84 names it). */
  pid: number;
  stdout(): string;
  stderr(): string;
  /** Resolves with the exit code. */
  exited: Promise<number>;
  stop(signal?: Deno.Signal): Promise<number>;
}

export function command(args: string[]): [string, string[]] {
  const binary = Deno.env.get("AW_BINARY");
  if (binary) return [binary, args];
  const main = new URL("../backend/main.ts", import.meta.url).pathname;
  return [Deno.execPath(), ["run", ...PERMISSIONS, main, ...args]];
}

/**
 * Runs the backend until it exits by itself. One that still runs after `timeoutMs` is killed, so a
 * backend that should have refused to start fails the test instead of hanging it.
 */
export async function runToExit(
  args: string[],
  env: Record<string, string> = {},
  timeoutMs = 30_000,
) {
  const [cmd, argv] = command(args);
  const signal = AbortSignal.timeout(timeoutMs);
  const out = await new Deno.Command(cmd, {
    args: argv,
    env,
    stdout: "piped",
    stderr: "piped",
    signal,
  }).output();
  if (signal.aborted) throw new Error(`backend still ran after ${timeoutMs} ms: ${args.join(" ")}`);
  const dec = new TextDecoder();
  return { code: out.code, stdout: dec.decode(out.stdout), stderr: dec.decode(out.stderr) };
}

/** Starts the backend and waits for the editor URL. */
export async function startBackend(args: string[]): Promise<Backend> {
  const [cmd, argv] = command(args);
  const child = new Deno.Command(cmd, { args: argv, stdout: "piped", stderr: "piped" }).spawn();
  let out = "";
  let err = "";
  const pump = async (stream: ReadableStream<Uint8Array>, add: (s: string) => void) => {
    const decoder = new TextDecoder();
    for await (const chunk of stream) add(decoder.decode(chunk, { stream: true }));
  };
  const pumps = Promise.all([
    pump(child.stdout, (s) => (out += s)),
    pump(child.stderr, (s) => (err += s)),
  ]);
  const exited = child.status.then(async (s) => (await pumps, s.code));
  const deadline = Date.now() + 15_000;
  let match: RegExpMatchArray | null = null;
  while (!(match = out.match(/http:\/\/127\.0\.0\.1:(\d+)\/#token=([A-Za-z0-9_-]+)\S*/))) {
    if (Date.now() > deadline) throw new Error(`backend did not start:\n${out}\n${err}`);
    const done = await Promise.race([exited.then(() => true), delay(50).then(() => false)]);
    if (done && !out.includes("Editor:")) throw new Error(`backend exited:\n${out}\n${err}`);
  }
  return {
    url: match[0],
    port: Number(match[1]),
    token: match[2],
    pid: child.pid,
    stdout: () => out,
    stderr: () => err,
    exited,
    stop: async (signal: Deno.Signal = "SIGINT") => {
      try {
        child.kill(signal);
      } catch {
        // already gone
      }
      return await exited;
    },
  };
}

export function delay(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Plain HTTP/1.1 over TCP, so tests control every header, including Host. */
export async function rawGet(
  port: number,
  path: string,
  headers: Record<string, string>,
): Promise<{ status: number; headers: Headers; body: string }> {
  const conn = await Deno.connect({ hostname: "127.0.0.1", port });
  const lines = [`GET ${path} HTTP/1.1`, ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`)];
  await conn.write(new TextEncoder().encode(lines.join("\r\n") + "\r\nconnection: close\r\n\r\n"));
  let text = "";
  const decoder = new TextDecoder();
  for await (const chunk of conn.readable) text += decoder.decode(chunk, { stream: true });
  const [head, ...rest] = text.split("\r\n\r\n");
  const [statusLine, ...headerLines] = head.split("\r\n");
  const h = new Headers();
  for (const l of headerLines) {
    const i = l.indexOf(":");
    h.append(l.slice(0, i).trim(), l.slice(i + 1).trim());
  }
  return { status: Number(statusLine.split(" ")[1]), headers: h, body: rest.join("\r\n\r\n") };
}
