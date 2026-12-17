// round-trip-r2.feature (C-12, BR-35, ADR-011): the reader finds the simple tables of the pinned
// corpus and reads them as Asciidoctor does, cell by cell; spike S-9's share of them stays simple.
import { assert, assertEquals } from "@std/assert";
import { classify } from "../src/model/classifier.ts";
import type { Block } from "../src/model/document.ts";
import { corpusFiles, corpusRoots } from "./corpus.ts";
import { disagreements } from "./oracle.ts";
import { asciidoctorTables } from "./table-oracle.ts";

const { roots, missing } = await corpusRoots();

Deno.test("round-trip-r2.feature: The reader agrees with Asciidoctor on boxes and tables", async () => {
  const counts = { tables: 0, simple: 0, cells: 0, locked: 0 };
  const failures: string[] = [];
  for await (const { name, source } of corpusFiles(roots)) {
    if (!source.includes("|===") || name.startsWith("src/docs/")) continue;
    const simple = classify(source).filter((b) => b.kind === "table") as Extract<
      Block,
      { kind: "table" }
    >[];
    const at = new Set(simple.map((t) => t.delimiterLine));
    for (const t of asciidoctorTables(source).tables) {
      counts.tables++;
      if (at.has(t.line)) counts.simple++;
    }
    for (const t of simple) {
      const cells = t.rows.flat();
      counts.cells += cells.length;
      counts.locked += cells.filter((c) => c.content === null).length;
    }
    for (const d of disagreements(source)) failures.push(`${name}:${d.line} ${d.why}`);
  }
  assertEquals(failures, []);
  if (missing.length > 0) return;
  // Spike S-9: 125 simple tables, 90 % of their cells readable.
  assert(counts.simple >= 125, JSON.stringify(counts));
  assert(counts.locked * 10 <= counts.cells, JSON.stringify(counts));
  console.log(counts);
});
