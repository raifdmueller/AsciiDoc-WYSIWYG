// BR-84, BR-94, SUC-01-R3, #19: one backend per clone, held by an operating-system lock.
import { assert, assertEquals } from "@std/assert";
import { acquireCloneLock } from "../src/adapters/clone-lock.ts";

async function withDir(fn: (dir: string) => Promise<void>) {
  const dir = await Deno.makeTempDir({ prefix: "aw-lock-" });
  try {
    await fn(dir);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

Deno.test("BR-84: a second lock on the same clone is refused and names the holder", () =>
  withDir(async (dir) => {
    const path = `${dir}/asciidoc-wysiwyg/serve.lock`;
    const first = await acquireCloneLock(path);
    assert(first.ok);
    try {
      const second = await acquireCloneLock(path);
      assertEquals(second, { ok: false, holder: Deno.pid });
    } finally {
      await first.release();
    }
  }));

Deno.test("BR-84: after a release the lock can be taken again", () =>
  withDir(async (dir) => {
    const path = `${dir}/asciidoc-wysiwyg/serve.lock`;
    const first = await acquireCloneLock(path);
    assert(first.ok);
    await first.release();
    const again = await acquireCloneLock(path);
    assert(again.ok);
    await again.release();
  }));

Deno.test("BR-94: a lock file that no running process holds is taken over", () =>
  withDir(async (dir) => {
    const path = `${dir}/asciidoc-wysiwyg/serve.lock`;
    await Deno.mkdir(`${dir}/asciidoc-wysiwyg`);
    await Deno.writeTextFile(path, JSON.stringify({ pid: 999999999 }));
    const lock = await acquireCloneLock(path);
    assert(lock.ok);
    try {
      assertEquals(JSON.parse(await Deno.readTextFile(path)).pid, Deno.pid);
    } finally {
      await lock.release();
    }
  }));

Deno.test("epic-review-r3.feature: A lock file that is a link stops the start", async (t) => {
  for (const linked of ["file", "folder"]) {
    await t.step(linked, () =>
      withDir(async (dir) => {
        const target = `${dir}/elsewhere`;
        await Deno.mkdir(target);
        await Deno.writeTextFile(`${target}/serve.lock`, "keep me");
        await Deno.mkdir(`${dir}/git`);
        if (linked === "folder") {
          await Deno.symlink(target, `${dir}/git/asciidoc-wysiwyg`);
        } else {
          await Deno.mkdir(`${dir}/git/asciidoc-wysiwyg`);
          await Deno.symlink(`${target}/serve.lock`, `${dir}/git/asciidoc-wysiwyg/serve.lock`);
        }
        const lock = await acquireCloneLock(`${dir}/git/asciidoc-wysiwyg/serve.lock`);
        assertEquals(lock, { ok: false, linked: true });
        assertEquals(await Deno.readTextFile(`${target}/serve.lock`), "keep me");
      }));
  }
});
