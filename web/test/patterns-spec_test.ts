// SUC-05: the pattern table of the specification and the code are identical, character for character.
// Reads: src/docs/spec/**
import { assertEquals } from "@std/assert";
import { P } from "../src/model/patterns.ts";

const NAMES: Record<string, keyof typeof P> = { "ATTR-CONT": "ATTR_CONTINUES" };

Deno.test("SUC-05: patterns in the specification equal the patterns in the code", async () => {
  const spec = await Deno.readTextFile(
    new URL("../../src/docs/spec/r0/_03-system-use-cases.adoc", import.meta.url),
  );
  const block = spec.split(".Patterns (regular expressions, applied per normalised line)")[1]
    .split("----")[1];
  const fromSpec: Record<string, string> = {};
  for (const m of block.matchAll(/^P-([A-Z-]+)\s+(.+)$/gm)) {
    fromSpec[NAMES[m[1]] ?? m[1].replace(/-/g, "_")] = m[2];
  }
  const fromCode = Object.fromEntries(
    // A regex literal must write "/" as "\/"; both mean the same.
    Object.keys(fromSpec).map((k) => [k, P[k as keyof typeof P]?.source.replaceAll("\\/", "/")]),
  );
  assertEquals(fromCode, fromSpec);
  assertEquals(Object.keys(fromSpec).length, 20);
});

Deno.test("SUC-09: the R2 pattern P-IMAGE in the specification equals the code", async () => {
  const spec = await Deno.readTextFile(
    new URL("../../src/docs/spec/r2/_03-system-use-cases.adoc", import.meta.url),
  );
  const line = spec.match(/^P-IMAGE\s+(.+)$/m);
  assertEquals(line?.[1], P.IMAGE.source);
});
