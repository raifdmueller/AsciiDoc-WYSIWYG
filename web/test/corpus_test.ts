// ARCH-13, ARCH-14, BR-01, R-02, VR-14: every file of the pinned corpus round-trips byte for byte,
// and every paragraph the classifier calls editable is one for Asciidoctor.js 3.0.4, with the same
// runs. CI sets CORPUS=required.
import { assert, assertEquals } from "@std/assert";
import { corpusFiles, corpusRoots } from "./corpus.ts";
import { disagreements } from "./oracle.ts";
import { roundTripProblems } from "./round-trip.ts";

const { roots, missing } = await corpusRoots();
const required = Deno.env.get("CORPUS") === "required";
if (missing.length > 0 && !required) {
  console.warn(`Pinned corpus not fetched (${missing.join(", ")}); run: deno task corpus:fetch`);
}

Deno.test("ARCH-14: the pinned corpus is present", { ignore: !required }, () => {
  assertEquals(missing, []);
});

Deno.test("round-trip-r1.feature: Every corpus document reads and writes back unchanged", async (t) => {
  // R1's round trip writes every unit of every editable paragraph: R0's scenario, stronger.
  await t.step("round-trip.feature: Saving without changes writes nothing", async () => {
    const failures: string[] = [];
    let files = 0;
    for await (const { name, source } of corpusFiles(roots)) {
      files++;
      for (const p of roundTripProblems(source)) failures.push(`${name}: ${p}`);
    }
    assert(files > 0);
    assertEquals(failures, []);
  });
});

Deno.test("round-trip-r1.feature: The inline reader agrees with Asciidoctor", async () => {
  const failures: string[] = [];
  for await (const { name, source } of corpusFiles(roots)) {
    for (const d of disagreements(source)) {
      failures.push(`${name}:${d.line} ${d.why}: ${d.text.slice(0, 60)}`);
    }
  }
  assertEquals(failures, []);
});
