// SUC-17 against a real `git` with a local bare remote: the Working Copy operations a hand-over
// needs besides those of a publish (parent search, new paths against a commit).
import { assert, assertEquals } from "@std/assert";
import { GitCli } from "../src/adapters/git-cli.ts";
import { GitWorkingCopy } from "../src/adapters/git-working-copy.ts";
import { MAX_DOCUMENT_BYTES, revisionOf } from "../src/domain/document-service.ts";
import { createFixture, type Fixture } from "./git-fixture.ts";
import { PNG } from "./draft-fixture.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const MAIN = { branch: "main", upstream: "origin/main" };
const LIMIT = { commits: 200, ms: 5000 };

async function withClone(fn: (f: Fixture, wc: GitWorkingCopy) => Promise<void>) {
  const f = await createFixture();
  const home = await Deno.makeTempDir({ prefix: "aw-home-" });
  try {
    const git = await GitCli.create("git", {
      PATH: Deno.env.get("PATH") ?? "",
      HOME: home,
      XDG_CONFIG_HOME: home,
    });
    await fn(f, new GitWorkingCopy(git, f.clone, () => {}));
  } finally {
    await f.cleanup();
    await Deno.remove(home, { recursive: true });
  }
}

/** Commits `text` as `path` in the clone and pushes; the new commit. */
function commit(f: Fixture, path: string, text: string, message = "edit"): string {
  Deno.writeTextFileSync(`${f.clone}/${path}`, text);
  f.git(f.clone, "add", path);
  f.git(f.clone, "commit", "--quiet", "-m", message);
  f.git(f.clone, "push", "--quiet");
  return f.git(f.clone, "rev-parse", "HEAD");
}

async function tip(wc: GitWorkingCopy): Promise<string> {
  const fetched = await wc.fetchUpstream(MAIN);
  assert(fetched.kind === "fetched");
  return fetched.tip;
}

const rev = (s: string) => revisionOf(enc(s) as Uint8Array<ArrayBuffer>);

Deno.test("SUC-17 3b, D-R3-7: the parent is the newest commit whose file has the base revision", async () => {
  await withClone(async (f, wc) => {
    const first = commit(f, "index.adoc", "Alpha.\n");
    commit(f, "other.adoc", "Other.\n");
    commit(f, "index.adoc", "Alpha dev.\n");
    const found = await wc.commitWithRevision(
      await tip(wc),
      "index.adoc",
      await rev("Alpha.\n"),
      LIMIT,
    );
    assertEquals(found, first);
  });
});

Deno.test("SUC-17 3b: the same text twice in the history finds the newer commit", async () => {
  await withClone(async (f, wc) => {
    commit(f, "index.adoc", "Alpha.\n");
    commit(f, "index.adoc", "Beta.\n");
    const again = commit(f, "index.adoc", "Alpha.\n");
    commit(f, "index.adoc", "Gamma.\n");
    const found = await wc.commitWithRevision(
      await tip(wc),
      "index.adoc",
      await rev("Alpha.\n"),
      LIMIT,
    );
    assertEquals(found, again);
  });
});

Deno.test("SUC-17 3b, UC-15 2b: a revision older than the commit limit is not found", async () => {
  await withClone(async (f, wc) => {
    commit(f, "index.adoc", "Alpha.\n");
    for (let i = 0; i < 3; i++) commit(f, "index.adoc", `Version ${i}.\n`);
    const t = await tip(wc);
    const base = await rev("Alpha.\n");
    assertEquals(
      await wc.commitWithRevision(t, "index.adoc", base, { commits: 3, ms: 5000 }),
      null,
    );
    assert(await wc.commitWithRevision(t, "index.adoc", base, { commits: 4, ms: 5000 }) !== null);
  });
});

Deno.test("SUC-17 3b: the search gives up when its time is spent", async () => {
  await withClone(async (f, wc) => {
    commit(f, "index.adoc", "Alpha.\n");
    const t = await tip(wc);
    const base = await rev("Alpha.\n");
    assertEquals(await wc.commitWithRevision(t, "index.adoc", base, { commits: 200, ms: 0 }), null);
  });
});

Deno.test("SUC-17 3b: a revision the history never had is not found", async () => {
  await withClone(async (f, wc) => {
    commit(f, "index.adoc", "Alpha.\n");
    assertEquals(
      await wc.commitWithRevision(await tip(wc), "index.adoc", await rev("Never.\n"), LIMIT),
      null,
    );
  });
});

Deno.test("SUC-17 3b: with attributes the file is compared as a checkout writes it", async () => {
  await withClone(async (f, wc) => {
    Deno.writeTextFileSync(`${f.clone}/.gitattributes`, "*.adoc text eol=crlf\n");
    f.git(f.clone, "add", ".gitattributes");
    const first = commit(f, "index.adoc", "Alpha.\n");
    commit(f, "index.adoc", "Beta.\n");
    const t = await tip(wc);
    // The checkout writes CRLF; the stored blob has LF.
    assertEquals(
      await wc.commitWithRevision(t, "index.adoc", await rev("Alpha.\r\n"), LIMIT),
      first,
    );
    assertEquals(await wc.commitWithRevision(t, "index.adoc", await rev("Alpha.\n"), LIMIT), null);
  });
});

Deno.test("SUC-17 3b, T-027: a filter driver of the path never runs; the file is compared as stored", async () => {
  await withClone(async (f, wc) => {
    const marker = `${f.dir}/smudged`;
    commit(f, ".gitattributes", "*.adoc filter=mark\n");
    const first = commit(f, "index.adoc", "Alpha.\n");
    commit(f, "index.adoc", "Alpha dev.\n");
    // The fetch checks the configuration first (BR-132); the driver comes after it.
    const head = await tip(wc);
    f.git(f.clone, "config", "filter.mark.smudge", `touch '${marker}'; cat`);
    f.git(f.clone, "config", "filter.mark.clean", "cat");
    const found = await wc.commitWithRevision(
      head,
      "index.adoc",
      await rev("Alpha.\n"),
      LIMIT,
    );
    assertEquals(found, first);
    assertEquals(await Deno.stat(marker).then(() => true, () => false), false);
  });
});

Deno.test("SUC-17 3b: a version larger than a document may be is skipped", async () => {
  await withClone(async (f, wc) => {
    const large = "A".repeat(MAX_DOCUMENT_BYTES) + "\n";
    commit(f, "index.adoc", large);
    commit(f, "index.adoc", "Alpha dev.\n");
    const found = await wc.commitWithRevision(await tip(wc), "index.adoc", await rev(large), LIMIT);
    assertEquals(found, null);
  });
});

Deno.test("SUC-17 3b: only commits of the given path count", async () => {
  await withClone(async (f, wc) => {
    commit(f, "other.adoc", "Alpha.\n");
    commit(f, "index.adoc", "Beta.\n");
    assertEquals(
      await wc.commitWithRevision(await tip(wc), "index.adoc", await rev("Alpha.\n"), LIMIT),
      null,
    );
  });
});

Deno.test("SUC-17 4, VR-24: a commit's tree takes a new file's path or folder by comparison key", async () => {
  await withClone(async (f, wc) => {
    Deno.mkdirSync(`${f.clone}/images`);
    Deno.writeFileSync(`${f.clone}/images/a.png`, PNG);
    f.git(f.clone, "add", "images/a.png");
    const withPicture = commit(f, "index.adoc", "Alpha.\n");
    const png = (path: string) => ({ path, bytes: PNG });
    assertEquals(await wc.takenIn(withPicture, [png("images/b.png")]), null);
    assertEquals(
      await wc.takenIn(withPicture, [png("images/b.png"), png("Images/A.png")]),
      "Images/A.png",
    );
    // A file where a folder of the new path goes.
    assertEquals(await wc.takenIn(withPicture, [png("index.adoc/x.png")]), "index.adoc/x.png");
    // The new path is a folder in the tree.
    assertEquals(await wc.takenIn(withPicture, [png("images")]), "images");
    assertEquals(await wc.takenIn(withPicture, []), null);
  });
});
