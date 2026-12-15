// SUC-01, REQ-042: the default port is derived from the project path.
import { assert, assertEquals } from "@std/assert";
import { stablePort } from "../src/domain/stable-port.ts";

Deno.test("REQ-042: the same project path always yields the same port", async () => {
  assertEquals(await stablePort("/home/w/docs"), await stablePort("/home/w/docs"));
});

Deno.test("REQ-042: the port follows the specified formula", async () => {
  const path = "/home/w/docs";
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(path)),
  );
  const n = new DataView(digest.buffer).getUint32(0, false);
  assertEquals(await stablePort(path), 49152 + (n % 16384));
});

Deno.test("REQ-042: ports stay in the dynamic range 49152..65535", async () => {
  for (let i = 0; i < 200; i++) {
    const port = await stablePort(`/p/${i}`);
    assert(port >= 49152 && port <= 65535, String(port));
  }
});
