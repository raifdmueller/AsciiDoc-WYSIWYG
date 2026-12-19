// SUC-14, SUC-15, BR-46, BR-55, BR-87, BR-107: the draft list and discard against a real `git`.
import { assert, assertEquals } from "@std/assert";
import { revisionOf } from "../src/domain/document-service.ts";
import type { Setup } from "./draft-fixture.ts";
import { CHANGED, enc, GUIDE, PNG, read, withSetup } from "./draft-fixture.ts";

const WITH_PICTURE = "= Guide\n:imagesdir: images\n\nimage::new.png[New]\n";

/** Saves guide.adoc as a draft that refers to a new picture images/new.png. */
async function draftWithPicture({ service, base }: Setup) {
  const saved = await service.save("guide.adoc", base, WITH_PICTURE, [
    { path: "images/new.png", bytes: PNG },
  ]);
  assert(saved.ok, JSON.stringify(saved));
}

async function listed(s: Setup) {
  const result = await s.service.list();
  assert(result.ok, JSON.stringify(result));
  return result.drafts;
}

const exists = (path: string) =>
  Deno.stat(path).then(() => true, (e) => {
    if (e instanceof Deno.errors.NotFound) return false;
    throw e;
  });

Deno.test("SUC-14: documents and pictures, sorted by path, with state, revision, branch and pictures", () =>
  withSetup(async (s) => {
    assertEquals(await listed(s), []);
    await draftWithPicture(s);
    const drafts = await listed(s);
    assertEquals(drafts.map((d) => [d.kind, d.path, d.state, d.branch]), [
      ["document", "guide.adoc", "saved", "main"],
      ["picture", "images/new.png", "saved", "main"],
    ]);
    assertEquals(drafts[0].revision, await revisionOf(enc(WITH_PICTURE)));
    assertEquals(drafts[1].revision, await revisionOf(PNG));
    assertEquals(drafts[0].pictures, ["images/new.png"]);
    assertEquals(drafts[0].unused, undefined);
    assertEquals([drafts[1].unused, drafts[1].pictures], [false, undefined]);
    assert(!Number.isNaN(Date.parse(drafts[0].savedAt)));
  }));

Deno.test("SUC-14, SM-04: a changed file is changed-outside, a removed one missing, a picture unused", () =>
  withSetup(async (s) => {
    await draftWithPicture(s);
    // The document no longer refers to the picture once the developer rewrote it.
    await Deno.writeTextFile(`${s.f.clone}/guide.adoc`, "= Guide\n\nRewritten.\n");
    let drafts = await listed(s);
    assertEquals(drafts.map((d) => d.state), ["changed-outside", "saved"]);
    assertEquals([drafts[0].pictures, drafts[1].unused], [[], true]);
    await Deno.remove(`${s.f.clone}/guide.adoc`);
    drafts = await listed(s);
    assertEquals(drafts.map((d) => d.state), ["missing", "saved"]);
    assertEquals(drafts[1].unused, true);
  }));

Deno.test("SUC-14, BR-55: the list reconciles first; a pending entry without its bytes is gone", () =>
  withSetup(async (s) => {
    await Deno.mkdir(s.recordPath.slice(0, s.recordPath.lastIndexOf("/")), { recursive: true });
    await Deno.writeTextFile(
      s.recordPath,
      JSON.stringify({
        version: 2,
        entries: [{
          kind: "document",
          path: "guide.adoc",
          sha256: (await revisionOf(enc(CHANGED))).slice(7),
          branch: "main",
          upstream: "origin/main",
          baseCommit: s.f.git(s.f.clone, "rev-parse", "HEAD"),
          time: "2026-12-19T10:00:00.000Z",
          pending: true,
        }],
      }),
    );
    assertEquals(await listed(s), []);
    assertEquals(await s.record(), []);
  }));

Deno.test("SUC-15, BR-107: a discard restores HEAD's bytes, keeps the index and the picture", () =>
  withSetup(async (s) => {
    await draftWithPicture(s);
    const tree = s.f.git(s.f.clone, "write-tree");
    const [doc] = await listed(s);
    assertEquals(await s.service.discard("guide.adoc", doc.revision), { ok: true, restored: true });
    assertEquals(await read(s.f, "guide.adoc"), GUIDE);
    assertEquals(s.f.git(s.f.clone, "write-tree"), tree);
    assertEquals(s.f.git(s.f.clone, "status", "--porcelain"), "?? images/");
    const drafts = await listed(s);
    assertEquals(drafts.map((d) => [d.path, d.unused]), [["images/new.png", true]]);
    assert(await exists(`${s.f.clone}/images/new.png`));
  }));

Deno.test("SUC-15: the restored file gets the checkout filters, as git checkout would write it", () =>
  withSetup(async (s) => {
    const f = s.f;
    await Deno.writeTextFile(`${f.clone}/.gitattributes`, "*.adoc text eol=crlf\n");
    f.git(f.clone, "add", ".gitattributes");
    f.git(f.clone, "commit", "--quiet", "-m", "crlf");
    await Deno.remove(`${f.clone}/guide.adoc`);
    f.git(f.clone, "checkout", "--", "guide.adoc");
    const checkedOut = await read(f, "guide.adoc");
    assertEquals(checkedOut, GUIDE.replaceAll("\n", "\r\n"));
    const saved = await s.service.save("guide.adoc", await revisionOf(enc(checkedOut)), "x\r\n");
    assert(saved.ok, JSON.stringify(saved));
    const [doc] = await listed(s);
    assertEquals((await s.service.discard("guide.adoc", doc.revision)).ok, true);
    assertEquals(await read(f, "guide.adoc"), checkedOut);
  }));

Deno.test("SUC-15: NO_DRAFT, PICTURE_IN_USE, DRAFT_CHANGED and invalid input change nothing", () =>
  withSetup(async (s) => {
    await draftWithPicture(s);
    const drafts = await listed(s);
    const before = JSON.stringify(await s.record());
    const error = async (path: string, revision: string) => {
      const r = await s.service.discard(path, revision);
      return r.ok ? "ok" : r.error;
    };
    assertEquals(await error("intro.adoc", drafts[0].revision), "NO_DRAFT");
    assertEquals(await error("images/new.png", drafts[1].revision), "PICTURE_IN_USE");
    assertEquals(await error("guide.adoc", await revisionOf(enc("stale"))), "DRAFT_CHANGED");
    assertEquals(await error("../guide.adoc", drafts[0].revision), "INVALID_PATH");
    assertEquals(await error("guide.adoc", "sha256:xyz"), "INVALID_REQUEST");
    assertEquals(JSON.stringify(await s.record()), before);
    assertEquals(await read(s.f, "guide.adoc"), WITH_PICTURE);
  }));

Deno.test("SUC-15, BR-46: a file changed outside or removed stays as it is; only the entry goes", () =>
  withSetup(async (s) => {
    await s.service.save("guide.adoc", s.base, CHANGED);
    const [doc] = await listed(s);
    await Deno.writeTextFile(`${s.f.clone}/guide.adoc`, "developer's text\n");
    assertEquals(await s.service.discard("guide.adoc", doc.revision), {
      ok: true,
      restored: false,
    });
    assertEquals(await read(s.f, "guide.adoc"), "developer's text\n");
    assertEquals(await listed(s), []);
    // The same for a file that is gone: nothing is written.
    await s.service.save("intro.adoc", await revisionOf(enc("= Intro\n")), "= Intro\n\nx\n");
    const [intro] = await listed(s);
    await Deno.remove(`${s.f.clone}/intro.adoc`);
    assertEquals(await s.service.discard("intro.adoc", intro.revision), {
      ok: true,
      restored: false,
    });
    assertEquals(await exists(`${s.f.clone}/intro.adoc`), false);
    assertEquals(await listed(s), []);
  }));

Deno.test("SUC-15: a discard accepts the revision of the file as it is now", () =>
  withSetup(async (s) => {
    await s.service.save("guide.adoc", s.base, CHANGED);
    await Deno.writeTextFile(`${s.f.clone}/guide.adoc`, "developer's text\n");
    const now = await revisionOf(enc("developer's text\n"));
    assertEquals(await s.service.discard("guide.adoc", now), { ok: true, restored: false });
    assertEquals(await listed(s), []);
  }));

Deno.test("SUC-15, BR-87: an unused untracked picture is removed; a tracked one stays", async (t) => {
  for (
    const [name, track, removed] of [["untracked", false, true], ["staged", true, false]] as const
  ) {
    await t.step(name, () =>
      withSetup(async (s) => {
        await draftWithPicture(s);
        await Deno.writeTextFile(`${s.f.clone}/guide.adoc`, GUIDE); // no reference any more
        if (track) s.f.git(s.f.clone, "add", "images/new.png");
        const picture = (await listed(s)).find((d) => d.kind === "picture")!;
        assertEquals(picture.unused, true);
        assertEquals(await s.service.discard("images/new.png", picture.revision), {
          ok: true,
          restored: removed,
        });
        assertEquals(await exists(`${s.f.clone}/images/new.png`), !removed);
        assertEquals((await listed(s)).filter((d) => d.kind === "picture"), []);
      }));
  }
});

Deno.test("SUC-15, R-46: a restore whose file changed before the rename keeps it; no temporary file", () =>
  withSetup(async (s) => {
    const result = await s.wc.restoreDocument(
      "guide.adoc",
      enc("not what the file holds"),
      enc("x"),
    );
    assertEquals(result, "changed");
    assertEquals(await read(s.f, "guide.adoc"), GUIDE);
    assertEquals(s.f.git(s.f.clone, "status", "--porcelain", "--untracked-files=all"), "");
  }));

Deno.test("SUC-15, T-028: a picture entry whose path became a link removes nothing", () =>
  withSetup(async (s) => {
    await draftWithPicture(s);
    await Deno.writeTextFile(`${s.f.clone}/guide.adoc`, GUIDE);
    const picture = (await listed(s)).find((d) => d.kind === "picture")!;
    await Deno.writeFile(`${s.f.clone}/images/other.png`, PNG);
    await Deno.remove(`${s.f.clone}/images/new.png`);
    await Deno.symlink(`${s.f.clone}/images/other.png`, `${s.f.clone}/images/new.png`);
    assertEquals(await s.service.discard("images/new.png", picture.revision), {
      ok: true,
      restored: false,
    });
    assert(await exists(`${s.f.clone}/images/other.png`));
  }));
