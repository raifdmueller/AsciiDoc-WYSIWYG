// SUC-11, SUC-12, BR-38, BR-42, VR-24 against a real `git` with a local bare remote: new image
// files go into the save's one commit, unchanged by filters; names that the project, Windows or
// macOS would see as taken, and paths Git would treat specially, are refused.
import { assertEquals } from "@std/assert";
import { GitCli, locateGit } from "../src/adapters/git-cli.ts";
import { GitWorkingCopy } from "../src/adapters/git-working-copy.ts";
import { DocumentService, revisionOf } from "../src/domain/document-service.ts";
import { createFixture, type Fixture } from "./git-fixture.ts";
import { prepareSave } from "./prepare-save.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const GUIDE = "= Guide\n\nOld text.\n";
const CHANGED = "= Guide\n\nimage::new.png[New]\n";
/** A PNG whose bytes a text filter would change (CRLF, a lone LF). */
const PNG = new Uint8Array([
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
const posix = Deno.build.os !== "windows";

async function withRepo(
  fn: (f: Fixture, wc: GitWorkingCopy, service: DocumentService) => Promise<void>,
  prepare: (f: Fixture) => Promise<void> = () => Promise.resolve(),
) {
  const f = await createFixture();
  const git = await GitCli.create(locateGit(Deno.env.get("PATH") ?? "", Deno.build.os)!, {
    ...Deno.env.toObject(),
  });
  try {
    await Deno.writeTextFile(`${f.clone}/guide.adoc`, GUIDE);
    await prepare(f);
    f.git(f.clone, "add", ".");
    f.git(f.clone, "commit", "--quiet", "-m", "setup");
    f.git(f.clone, "push", "--quiet");
    const wc = new GitWorkingCopy(git, f.clone);
    await fn(f, wc, new DocumentService(wc));
  } finally {
    await git.dispose();
    await f.cleanup();
  }
}

Deno.test("SUC-11, BR-42: the document and a new picture are one pushed commit, bytes unchanged", () =>
  withRepo(async (f, _wc, service) => {
    const base = await revisionOf(enc(GUIDE));
    const r = await service.save("guide.adoc", base, CHANGED, [
      { path: "docs/images/new.png", bytes: PNG },
    ]);
    assertEquals(r, { ok: true, revision: await revisionOf(enc(CHANGED)), unchanged: false });
    // One commit on the remote with both files.
    assertEquals(f.git(f.remote, "log", "--format=%s", "main").split("\n")[0], "Update guide.adoc");
    assertEquals(
      f.git(f.remote, "show", "--name-only", "--format=", "main").split("\n").sort(),
      ["docs/images/new.png", "guide.adoc"],
    );
    const stored = new Deno.Command("git", {
      args: ["-C", f.remote, "cat-file", "blob", "main:docs/images/new.png"],
      stdout: "piped",
    }).outputSync().stdout;
    assertEquals(stored, PNG);
    // Adopted: the working copy holds the file and is clean.
    assertEquals(await Deno.readFile(`${f.clone}/docs/images/new.png`), PNG);
    assertEquals(f.git(f.clone, "status", "--porcelain"), "");
  }, async (f) => {
    // Line-ending conversion for every file Git takes for text: the picture must be stored
    // without it.
    f.git(f.clone, "config", "core.autocrlf", "true");
    await Deno.writeTextFile(`${f.clone}/.gitattributes`, "*.adoc text eol=lf\n");
  }));

Deno.test("SUC-12, VR-24: the new-file check against a real working copy", () =>
  withRepo(async (f, wc) => {
    // After the setup commit: an untracked file in the working tree.
    await Deno.writeFile(`${f.clone}/images/draft.png`, PNG);
    const check = (path: string) => wc.checkNewPath(path);
    assertEquals(await check("images/new.png"), { kind: "free" });
    assertEquals(await check("Neuer Ordner/new.png"), { kind: "free" });
    // Taken in the project, by the comparison key, untracked, or a folder of the path as a file.
    assertEquals(await check("images/logo.png"), { kind: "taken", existing: "images/Logo.png" });
    assertEquals(await check("images/LOGO.png"), { kind: "taken", existing: "images/Logo.png" });
    assertEquals(await check("images/draft.png"), { kind: "taken", existing: "images/draft.png" });
    assertEquals(await check("notes/a.png"), { kind: "taken", existing: "notes" });
    assertEquals(await check("odd.png"), { kind: "taken", existing: "odd.png" });
    assertEquals(await check("odd.png/a.png"), { kind: "free" });
    // A tracked folder may keep a name a new folder could not have; a new one may not.
    assertEquals(await check("Ordner Ä/new.png"), { kind: "free" });
    assertEquals(await check("Ordner Ü/new.png"), { kind: "refused", reason: "folder" });
    // A folder that Windows and macOS would merge with an existing one.
    assertEquals(await check("IMAGES/new.png"), { kind: "refused", reason: "folder" });
    // A taken name comes first, also under such a folder: the editor renames it.
    assertEquals(await check("IMAGES/logo.png"), { kind: "taken", existing: "images/Logo.png" });
    assertEquals(await check("build/out.png"), { kind: "refused", reason: "ignored" });
    assertEquals(await check("big/a.png"), { kind: "lfs" });
    assertEquals(await check("text/a.png"), { kind: "refused", reason: "attributes" });
    assertEquals(await check("binary/a.png"), { kind: "free" });
    if (posix) {
      // A tracked link is a file to Git; an untracked one leads elsewhere.
      assertEquals(await check("linked/a.png"), { kind: "taken", existing: "linked" });
      await Deno.symlink(`${f.clone}/images`, `${f.clone}/elsewhere`);
      assertEquals(await check("elsewhere/a.png"), { kind: "refused", reason: "folder" });
      assertEquals(await check("Elsewhere/a.png"), { kind: "refused", reason: "folder" });
    }
    assertEquals(
      f.git(f.clone, "status", "--porcelain"),
      posix ? "?? elsewhere\n?? images/draft.png" : "?? images/draft.png",
    );
  }, async (f) => {
    const c = f.clone;
    for (const dir of ["images", "Ordner Ä", "build", "big", "text", "binary"]) {
      await Deno.mkdir(`${c}/${dir}`, { recursive: true });
    }
    await Deno.writeFile(`${c}/images/Logo.png`, PNG);
    await Deno.writeFile(`${c}/Ordner Ä/a.png`, PNG);
    await Deno.writeTextFile(`${c}/notes`, "a file named like a folder\n");
    await Deno.mkdir(`${c}/odd.png`);
    await Deno.writeTextFile(`${c}/odd.png/readme.txt`, "a folder named like a picture\n");
    await Deno.writeTextFile(`${c}/.gitignore`, "build/\n");
    await Deno.writeTextFile(
      `${c}/.gitattributes`,
      "big/*.png filter=lfs diff=lfs merge=lfs -text\ntext/*.png text\nbinary/*.png -text\n",
    );
    if (posix) await Deno.symlink(`${c}/images`, `${c}/linked`);
  }));

Deno.test("SUC-11: an untracked file with the same name is taken; nothing is committed", () =>
  withRepo(async (f, wc, service) => {
    await Deno.mkdir(`${f.clone}/images`);
    await Deno.writeFile(`${f.clone}/images/new.png`, new Uint8Array([...PNG, 1]));
    const before = f.git(f.remote, "rev-parse", "main");
    const r = await service.save("guide.adoc", await revisionOf(enc(GUIDE)), CHANGED, [
      { path: "images/new.png", bytes: PNG },
    ]);
    assertEquals(r, { ok: false, error: "NAME_TAKEN", path: "images/new.png" });
    assertEquals(f.git(f.remote, "rev-parse", "main"), before);
    assertEquals(await Deno.readTextFile(`${f.clone}/guide.adoc`), GUIDE);
    assertEquals((await wc.checkNewPath("images/other.png")).kind, "free");
  }));

Deno.test("SUC-11: the commit refuses a new path its tree already holds, as file or folder", () =>
  withRepo(async (_f, wc) => {
    const changed = enc(CHANGED);
    for (const path of ["notes", "notes/a.png", "odd.png"]) {
      const r = await prepareSave(wc, "guide.adoc", changed, "m", [{ path, bytes: PNG }]);
      assertEquals(r, { kind: "taken", path });
    }
    const free = await prepareSave(wc, "guide.adoc", changed, "m", [
      { path: "images/a.png", bytes: PNG },
    ]);
    assertEquals(free.kind, "prepared");
    // Two new files where one is the folder of the other.
    const both = await prepareSave(wc, "guide.adoc", changed, "m", [
      { path: "fresh.png", bytes: PNG },
      { path: "fresh.png/b.png", bytes: PNG },
    ]);
    assertEquals(both, { kind: "taken", path: "fresh.png/b.png" });
  }, async (f) => {
    await Deno.writeTextFile(`${f.clone}/notes`, "a file\n");
    await Deno.mkdir(`${f.clone}/odd.png`);
    await Deno.writeTextFile(`${f.clone}/odd.png/readme.txt`, "x\n");
  }));

Deno.test("SUC-11: a new file that appears before the adoption stops it before anything moves", () =>
  withRepo(async (f, wc) => {
    const before = enc(GUIDE);
    const after = enc(CHANGED);
    const files = [{ path: "images/new.png", bytes: PNG }];
    const r = await prepareSave(wc, "guide.adoc", after, "Update guide.adoc", files);
    if (r.kind !== "prepared") throw new Error(r.kind);
    assertEquals(await wc.push(r.commit, { kind: "upstream" }), { kind: "accepted" });
    await Deno.mkdir(`${f.clone}/images`);
    await Deno.writeTextFile(`${f.clone}/images/new.png`, "mine");
    assertEquals(await wc.adopt("guide.adoc", r.commit, r.parent, before, after, files), false);
    assertEquals(await Deno.readTextFile(`${f.clone}/guide.adoc`), GUIDE);
    assertEquals(await Deno.readTextFile(`${f.clone}/images/new.png`), "mine");
    assertEquals(f.git(f.clone, "rev-parse", "HEAD"), r.parent);
  }));
