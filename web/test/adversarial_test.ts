// R-02, ADR-002, BR-01: hostile documents, checked against Asciidoctor.js 3.0.4 and for a byte-identical round trip.
import { assertEquals } from "@std/assert";
import { ADVERSARIAL } from "./adversarial.ts";
import { disagreements } from "./oracle.ts";
import { roundTripProblems } from "./round-trip.ts";

Deno.test("round-trip-r1.feature: The inline reader agrees with Asciidoctor (adversarial cases)", async (t) => {
  for (const { origin, source } of ADVERSARIAL) {
    await t.step(origin, () => assertEquals(disagreements(source), []));
  }
});

Deno.test("BR-01: adversarial cases round-trip byte for byte", async (t) => {
  for (const { origin, source } of ADVERSARIAL) {
    await t.step(origin, () => assertEquals(roundTripProblems(source), []));
  }
});
