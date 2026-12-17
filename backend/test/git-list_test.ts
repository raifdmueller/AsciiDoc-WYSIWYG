// SUC-06 against a real repository: tracked paths as raw bytes, filtered by the Document Service.
import { assertEquals } from "@std/assert";
import { execFileSync } from "node:child_process";
import { GitCli, locateGit } from "../src/adapters/git-cli.ts";
import { GitWorkingCopy } from "../src/adapters/git-working-copy.ts";
import { DocumentService } from "../src/domain/document-service.ts";
import { createFixture } from "./git-fixture.ts";

const posix = Deno.build.os !== "windows";

Deno.test("SUC-06: the Git adapter lists tracked files as raw bytes", async () => {
  const f = await createFixture();
  const git = await GitCli.create(locateGit(Deno.env.get("PATH") ?? "", Deno.build.os)!, {
    ...Deno.env.toObject(),
  });
  try {
    await Deno.mkdir(`${f.clone}/docs`);
    await Deno.mkdir(`${f.clone}/.github`);
    await Deno.writeTextFile(`${f.clone}/docs/guide.adoc`, "= Guide\n");
    await Deno.writeTextFile(`${f.clone}/docs/notes.txt`, "notes\n");
    await Deno.writeTextFile(`${f.clone}/.github/hidden.adoc`, "= Hidden\n");
    await Deno.writeTextFile(`${f.clone}/docs/draft.adoc`, "= Untracked\n");
    f.git(f.clone, "add", "docs/guide.adoc", "docs/notes.txt", ".github/hidden.adoc");
    if (posix) {
      // VR-04: a tracked link out of the project, and a name that is not UTF-8 (S-07).
      await Deno.symlink("/etc/hostname", `${f.clone}/link-out.adoc`);
      f.git(f.clone, "add", "link-out.adoc");
      // Arguments reach git as UTF-8, so the index gets the name as raw bytes on stdin:
      // "caf" + 0xE9 (é in ISO-8859-1) + ".adoc".
      const blob = execFileSync("git", ["hash-object", "-w", "--stdin"], {
        cwd: f.clone,
        input: "",
      })
        .toString().trim();
      const entry = new Uint8Array([
        ...new TextEncoder().encode(`100644 ${blob}\tcaf`),
        0xe9,
        ...new TextEncoder().encode(".adoc\0"),
      ]);
      execFileSync("git", ["update-index", "-z", "--index-info"], { cwd: f.clone, input: entry });
    }
    f.git(f.clone, "commit", "--quiet", "-m", "more");

    const wc = new GitWorkingCopy(git, f.clone);
    const raw: number[][] = (await wc.listDocuments()).map((b) => [...b]);
    if (posix) {
      const cafe = [0x63, 0x61, 0x66, 0xe9, 0x2e, 0x61, 0x64, 0x6f, 0x63];
      assertEquals(raw.some((b) => b.join() === cafe.join()), true, "the raw bytes, not U+FFFD");
    }
    assertEquals(await new DocumentService(wc).list(), {
      ok: true,
      paths: ["docs/guide.adoc", "index.adoc"],
      truncated: false,
    });
  } finally {
    await git.dispose();
    await f.cleanup();
  }
});
