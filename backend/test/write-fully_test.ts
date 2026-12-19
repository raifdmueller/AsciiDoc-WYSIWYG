// SUC-11, SUC-13: files are written whole, even when one write takes only part of the bytes.
import { assertEquals, assertRejects } from "@std/assert";
import { writeFully } from "../src/adapters/write-fully.ts";

Deno.test("writeFully: short writes add up to every byte, for any chunk size", async () => {
  const bytes = new Uint8Array(1000).map((_, i) => i % 251);
  for (const chunk of [1, 7, 333, 999, 1000, 5000]) {
    const out: number[] = [];
    await writeFully({
      write: (p) => {
        const n = Math.min(chunk, p.length);
        out.push(...p.subarray(0, n));
        return Promise.resolve(n);
      },
    }, bytes);
    assertEquals(out, [...bytes], `chunk ${chunk}`);
  }
});

Deno.test("writeFully: a write that makes no progress fails instead of looping", async () => {
  await assertRejects(() => writeFully({ write: () => Promise.resolve(0) }, new Uint8Array(3)));
});
