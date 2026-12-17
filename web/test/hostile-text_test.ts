// OWASP S-01 (R1 review), T-019: a hostile document from the remote must not freeze the tab. Opening
// reads the whole source with the classifier and the section-ID scan before any block limit applies,
// so their patterns must run in linear time.
import { assert } from "@std/assert";
import { Session } from "../src/session.ts";
import { FakeStore } from "./fake-store.ts";

const HOSTILE: Record<string, string> = {
  "block macro without a closing bracket": "= T\n\na::" + "[".repeat(200_000) + "\n",
  "nested pass macros": "= T\n\n" + "pass:[".repeat(100_000) + "\n",
  "attribute lists without a closing bracket": "= T\n\n" + "[x".repeat(150_000) + "\n",
  "anchors without an end": "= T\n\n" + "[[a".repeat(100_000) + "\n",
};

Deno.test("OWASP S-01: opening a hostile document takes linear time", async (t) => {
  for (const [name, source] of Object.entries(HOSTILE)) {
    await t.step(name, async () => {
      const store = new FakeStore();
      store.files.set("hostile.adoc", source);
      const session = new Session(store);
      const started = performance.now();
      await session.start("tok", "hostile.adoc");
      const took = performance.now() - started;
      assert(took < 1500, `${name}: ${Math.round(took)} ms for ${source.length} characters`);
    });
  }
});
