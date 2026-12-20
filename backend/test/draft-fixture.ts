// Shared setup of the Draft Service tests: a real `git` fixture with guide.adoc and intro.adoc
// committed and pushed, a GitWorkingCopy and a FileDraftStore under the Git directory.
import { GitCli } from "../src/adapters/git-cli.ts";
import { GitWorkingCopy } from "../src/adapters/git-working-copy.ts";
import { FileDraftStore } from "../src/adapters/file-draft-store.ts";
import { revisionOf } from "../src/domain/document-service.ts";
import { DraftService } from "../src/domain/draft-service.ts";
import { createFixture, type Fixture } from "./git-fixture.ts";

export const enc = (s: string) => new TextEncoder().encode(s);

/** Another clone changes `path` and pushes. */
export function developerPushes(f: Fixture, path: string, text: string) {
  const other = `${f.dir}/dev-${crypto.randomUUID()}`;
  f.git(f.dir, "clone", "--quiet", f.remote, other);
  Deno.writeTextFileSync(`${other}/${path}`, text);
  f.git(other, "add", path);
  f.git(other, "-c", "user.name=Dev", "-c", "user.email=d@x", "commit", "--quiet", "-m", "dev");
  f.git(other, "push", "--quiet", "origin", "HEAD:main");
}
export const GUIDE = "= Guide\n\nOld text.\n";
export const CHANGED = "= Guide\n\nNew text.\n";
/** A PNG whose bytes a text filter would change (CRLF, a lone LF). */
export const PNG = new Uint8Array([
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a,
  0,
  0,
  0,
  13,
  0x49,
  0x48,
  0x44,
  0x52,
  0,
  0,
  0,
  1,
  0,
  0,
  0,
  1,
  0x0d,
  0x0a,
  0x0a,
  7,
]);

export interface Setup {
  f: Fixture;
  wc: GitWorkingCopy;
  service: DraftService;
  recordPath: string;
  base: string;
  /** What the adapter and the service logged. */
  lines: string[];
  /** HOME of the backend's git: its `.gitconfig` is the trusted global configuration (BR-132). */
  home: string;
  /** HEAD, the index tree and the remote branch: what a draft save never changes (BR-47). */
  gitHeads(): string;
  record(): Promise<Record<string, unknown>[]>;
}

export async function withSetup(
  fn: (s: Setup) => Promise<void>,
  wrap: (wc: GitWorkingCopy) => GitWorkingCopy = (wc) => wc,
) {
  const f = await createFixture();
  const home = await Deno.makeTempDir({ prefix: "aw-home-" });
  const git = await GitCli.create("git", {
    PATH: Deno.env.get("PATH") ?? "",
    HOME: home,
    XDG_CONFIG_HOME: home,
  });
  try {
    await Deno.writeTextFile(`${f.clone}/guide.adoc`, GUIDE);
    await Deno.writeTextFile(`${f.clone}/intro.adoc`, "= Intro\n");
    f.git(f.clone, "add", ".");
    f.git(f.clone, "commit", "--quiet", "-m", "add guide");
    f.git(f.clone, "push", "--quiet");
    const lines: string[] = [];
    const wc = wrap(new GitWorkingCopy(git, f.clone, (l) => lines.push(l)));
    const recordPath = `${f.clone}/${
      f.git(f.clone, "rev-parse", "--git-path", "asciidoc-wysiwyg/drafts.json")
    }`;
    const service = new DraftService(wc, new FileDraftStore(recordPath), (l) => lines.push(l));
    await fn({
      lines,
      home,
      f,
      wc,
      service,
      recordPath,
      base: await revisionOf(enc(GUIDE)),
      gitHeads: () =>
        [
          f.git(f.clone, "rev-parse", "HEAD"),
          f.git(f.clone, "write-tree"),
          f.git(f.remote, "rev-parse", "main"),
        ].join(" "),
      record: async () => {
        try {
          return JSON.parse(await Deno.readTextFile(recordPath)).entries;
        } catch {
          return [];
        }
      },
    });
  } finally {
    await git.dispose();
    await f.cleanup();
    await Deno.remove(home, { recursive: true });
  }
}

export const read = (f: Fixture, path: string) => Deno.readTextFile(`${f.clone}/${path}`);
