// SUC-10, D-R2-9, VR-04, T-010 against a real repository: which image files the backend lists and
// serves. A link out of the project, a device, a pipe, an ignored file and a missing file all answer
// the same NOT_FOUND.
import { assertEquals } from "@std/assert";
import { GitCli, locateGit } from "../src/adapters/git-cli.ts";
import { GitWorkingCopy, readRegularFile } from "../src/adapters/git-working-copy.ts";
import { ImageService, MAX_IMAGE_BYTES, RequestQueue } from "../src/domain/image-service.ts";
import { createFixture } from "./git-fixture.ts";

const posix = Deno.build.os !== "windows";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7]);

Deno.test("SUC-10: the Git adapter lists and serves images as D-R2-9 and VR-04 demand", async () => {
  const f = await createFixture();
  const git = await GitCli.create(locateGit(Deno.env.get("PATH") ?? "", Deno.build.os)!, {
    ...Deno.env.toObject(),
  });
  const write = (path: string, bytes: Uint8Array) => Deno.writeFile(`${f.clone}/${path}`, bytes);
  try {
    await Deno.mkdir(`${f.clone}/docs/images`, { recursive: true });
    await Deno.mkdir(`${f.clone}/build`);
    await Deno.mkdir(`${f.clone}/docs/dir.png`);
    await write("docs/dir.png/inner.png", PNG);
    await write("docs/images/logo.png", PNG);
    await write("docs/images/new.png", PNG);
    await write("docs/images/a*.png", PNG);
    await write("build/out.png", PNG);
    await write(".gitignore", new TextEncoder().encode("build/\n"));
    const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
    big.set(PNG);
    await write("docs/images/big.png", big);
    f.git(
      f.clone,
      "add",
      ".gitignore",
      "docs/images/logo.png",
      "docs/images/big.png",
      "docs/dir.png/inner.png",
    );
    if (posix) {
      await Deno.symlink("/etc/hostname", `${f.clone}/docs/images/out.png`);
      await Deno.symlink(`${f.clone}/.git/config`, `${f.clone}/docs/images/config.png`);
      await Deno.symlink("/dev/zero", `${f.clone}/docs/images/zero.png`);
      new Deno.Command("mkfifo", { args: [`${f.clone}/docs/images/pipe.png`] }).outputSync();
      f.git(f.clone, "add", "docs/images/out.png", "docs/images/zero.png");
    }
    f.git(f.clone, "commit", "--quiet", "-m", "images");
    const wc = new GitWorkingCopy(git, f.clone);
    const service = new ImageService(wc, new RequestQueue());

    assertEquals(await service.list(), {
      ok: true,
      paths: ["docs/dir.png/inner.png", "docs/images/big.png", "docs/images/logo.png"],
      truncated: false,
    });
    const served = { ok: true, bytes: PNG, type: "image/png" } as const;
    assertEquals(await service.read("docs/images/logo.png"), served);
    // D-R2-9: an untracked file that Git does not ignore is served, an ignored one is not.
    assertEquals(await service.read("docs/images/new.png"), served);
    assertEquals(await service.read("docs/images/a*.png"), served);
    assertEquals(await service.read("docs/images/a?.png"), { ok: false, error: "NOT_FOUND" });
    assertEquals(await service.read("build/out.png"), { ok: false, error: "NOT_FOUND" });
    assertEquals(await service.read("docs/dir.png"), { ok: false, error: "NOT_FOUND" });
    // A folder that holds tracked files is no visible file of its own.
    assertEquals(await wc.isVisible("docs/dir.png"), false);
    assertEquals(await wc.isVisible("docs/dir.png/inner.png"), true);
    assertEquals(await service.read("docs/images/none.png"), { ok: false, error: "NOT_FOUND" });
    assertEquals(await service.read("docs/images/big.png"), { ok: false, error: "TOO_LARGE" });
    if (posix) {
      for (const name of ["out", "config", "zero", "pipe"]) {
        assertEquals(
          await service.read(`docs/images/${name}.png`),
          { ok: false, error: "NOT_FOUND" },
          name,
        );
      }
    }
  } finally {
    await f.cleanup();
  }
});

Deno.test("SUC-10, T-010: only a regular file is read, even after the path check", async () => {
  if (!posix) return;
  // A device swapped in after the path check is opened, but never read.
  assertEquals(await readRegularFile("/dev/zero", 16), { kind: "not-found" });
  const dir = await Deno.makeTempDir();
  try {
    await Deno.writeFile(`${dir}/a.png`, PNG);
    assertEquals(await readRegularFile(`${dir}/a.png`, 16), { kind: "found", bytes: PNG });
    assertEquals(await readRegularFile(`${dir}/a.png`, 9), { kind: "too-large" });
    assertEquals(await readRegularFile(dir, 16), { kind: "not-found" });
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
