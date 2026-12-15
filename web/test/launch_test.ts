// SUC-01, SEC-06: the token arrives in the URL fragment and leaves the address bar after load.
import { assertEquals } from "@std/assert";
import { readLaunch } from "../src/launch.ts";

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
}

Deno.test("SEC-06: token and doc are read from the fragment; the clean fragment keeps doc only", () => {
  const storage = new MemoryStorage();
  assertEquals(readLaunch("#token=abc_-1&doc=src%2Fdocs%2Fa%20b.adoc", storage), {
    token: "abc_-1",
    doc: "src/docs/a b.adoc",
    cleanFragment: "#doc=src%2Fdocs%2Fa%20b.adoc",
  });
  assertEquals(storage.getItem("token"), "abc_-1");
});

Deno.test("SEC-06: after a reload the token comes from session storage", () => {
  const storage = new MemoryStorage();
  readLaunch("#token=first", storage);
  assertEquals(readLaunch("", storage), { token: "first", doc: null, cleanFragment: "" });
});

Deno.test("SUC-01: a new link replaces the stored token", () => {
  const storage = new MemoryStorage();
  readLaunch("#token=old", storage);
  assertEquals(readLaunch("#token=new", storage).token, "new");
});

Deno.test("M-03: without any token the editor has none", () => {
  assertEquals(readLaunch("#doc=a.adoc", new MemoryStorage()).token, null);
});
