// BR-63, BR-100, BR-101, VR-27: the draft record on the file system.
import { assertEquals } from "@std/assert";
import { FileDraftStore } from "../src/adapters/file-draft-store.ts";
import type { DraftEntry } from "../src/domain/draft-record.ts";

const ENTRY: DraftEntry = {
  kind: "document",
  path: "guide.adoc",
  sha256: "a".repeat(64),
  branch: "main",
  time: "2026-12-19T10:00:00.000Z",
  pending: false,
  baseCommit: "c".repeat(40),
  upstream: "origin/main",
};

async function withDir(fn: (dir: string) => Promise<void>) {
  const dir = await Deno.makeTempDir({ prefix: "aw-drafts-" });
  try {
    await fn(dir);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

Deno.test("BR-63: no record means no drafts; a written record reads back", () =>
  withDir(async (dir) => {
    const store = new FileDraftStore(`${dir}/git/asciidoc-wysiwyg/drafts.json`);
    assertEquals(await store.read(), { entries: [], problems: [] });
    assertEquals(await store.write([ENTRY]), "written");
    assertEquals(await store.read(), { entries: [ENTRY], problems: [] });
    // Nothing but the record is left in its folder: no temporary file.
    const names = [...Deno.readDirSync(`${dir}/git/asciidoc-wysiwyg`)].map((e) => e.name);
    assertEquals(names, ["drafts.json"]);
  }));

Deno.test("BR-100: a record or record folder behind a link is neither read nor written", () =>
  withDir(async (dir) => {
    await Deno.writeTextFile(`${dir}/notes.txt`, "notes");
    await Deno.mkdir(`${dir}/git/asciidoc-wysiwyg`, { recursive: true });
    await Deno.symlink(`${dir}/notes.txt`, `${dir}/git/asciidoc-wysiwyg/drafts.json`);
    const store = new FileDraftStore(`${dir}/git/asciidoc-wysiwyg/drafts.json`);
    assertEquals(await store.read(), "linked");
    assertEquals(await store.write([ENTRY]), "linked");
    assertEquals(await Deno.readTextFile(`${dir}/notes.txt`), "notes");

    await Deno.mkdir(`${dir}/elsewhere`);
    await Deno.symlink(`${dir}/elsewhere`, `${dir}/git/linked-folder`);
    const viaFolder = new FileDraftStore(`${dir}/git/linked-folder/drafts.json`);
    assertEquals(await viaFolder.read(), "linked");
    assertEquals(await viaFolder.write([ENTRY]), "linked");
    assertEquals([...Deno.readDirSync(`${dir}/elsewhere`)], []);
  }));

// BR-101: the record of guide.adoc stays when the write of a new one stops before the rename.
Deno.test("git-mode-drafts.feature: A draft record write that stops halfway leaves the old record (backend)", () =>
  withDir(async (dir) => {
    const path = `${dir}/asciidoc-wysiwyg/drafts.json`;
    const store = new FileDraftStore(path);
    await store.write([ENTRY]);
    // A temporary file left by a backend that stopped halfway is not the record.
    await Deno.writeTextFile(`${path}.stopped.tmp`, '{"version": 2, "entries": [');
    assertEquals(await store.read(), { entries: [ENTRY], problems: [] });
  }));

Deno.test("VR-27: a record larger than 1 MiB counts as no drafts", () =>
  withDir(async (dir) => {
    const path = `${dir}/drafts.json`;
    await Deno.writeFile(path, new Uint8Array(1024 * 1024 + 10).fill(32));
    const read = await new FileDraftStore(path).read();
    assertEquals(read !== "linked" && read.entries, []);
  }));
