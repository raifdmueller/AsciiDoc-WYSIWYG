// round-trip-r2.feature (C-12, BR-35, ADR-011): the reader finds the simple tables of the pinned
// corpus and reads them as Asciidoctor does, cell by cell; spike S-9's share of them stays simple.
import { assert, assertEquals } from "@std/assert";
import { classifier, classify } from "../src/model/classifier.ts";
import type { Block, SequenceItem, TableItem } from "../src/model/document.ts";
import type { Run } from "../src/model/inline.ts";
import { changedRegions, readsBackAround } from "../src/model/self-check.ts";
import { SourceWriter } from "../src/model/serializer.ts";
import { corpusFiles, corpusRoots } from "./corpus.ts";
import { disagreements } from "./oracle.ts";
import { asciidoctorTables } from "./table-oracle.ts";
import { textRuns } from "./runs.ts";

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

/** Texts a writer may type into a cell, with what BR-37 must guard against. */
const HOSTILE = [
  "plain words",
  "a | b",
  "ends in b",
  "ends in 2",
  "|===",
  "// not a comment",
  "*not bold* _x_ `y` #z#",
  "C++ and {attr}",
  "include::x.adoc[]",
  "<<anchor>> [[id]]",
  "tab\there",
  "",
];

/** The base sequence with one cell of table item `at` holding `runs`. */
function withCell(s: SequenceItem[], at: number, row: number, col: number, runs: Run[]) {
  const table = s[at] as TableItem;
  const out = [...s];
  out[at] = {
    ...table,
    rows: table.rows.map((r, i) =>
      i !== row ? r : { ...r, cells: r.cells.map((c, j) => j !== col ? c : { ...c, runs }) }
    ),
  };
  return out;
}

/** Bold on the first word of `runs`. */
function boldFirst(runs: readonly Run[]): Run[] | null {
  const first = runs[0];
  // BR-22: a link carries no other mark.
  if (first === undefined || !("text" in first) || first.marks.link !== undefined) return null;
  const m = first.text.match(/^(\S+)(.*)$/s);
  if (m === null) return null;
  return [
    { text: m[1], marks: { ...first.marks, strong: true } },
    ...(m[2] === "" ? [] : [{ text: m[2], marks: first.marks }]),
    ...runs.slice(1),
  ];
}

Deno.test("BR-36, BR-37: cell edits on every corpus table read back and stay in their lines", async () => {
  // The check while typing reads the table back; the whole-document check is the same reader.
  const counts = { writes: 0, refused: 0 };
  const failures: string[] = [];
  for await (const { name, source } of corpusFiles(roots)) {
    const blocks = classifier.read(source);
    if (!blocks.some((b) => b.kind === "table")) continue;
    const writer = new SourceWriter(source, blocks);
    const base = writer.sequenceFor(new Map());
    const basePlan = writer.plan(base)!;
    const before = source.split("\n");
    for (const [at, item] of base.entries()) {
      if (!("table" in item)) continue;
      const b = blocks[item.table!] as Extract<Block, { kind: "table" }>;
      // A middle, the first and the last readable cell.
      const readable = b.rows.flatMap((r, i) => r.flatMap((c, j) => c.content ? [[i, j]] : []));
      const picks = [...new Set([readable.length >> 1, 0, readable.length - 1])]
        .map((k) => readable[k]).filter((p) => p !== undefined);
      for (const [k, [row, col]] of picks.entries()) {
        const cell = b.rows[row][col];
        const bold = boldFirst(cell.content!.runs);
        // Every hostile text in the middle cell; a plain one at the edges, next to the fences.
        const texts = k === 0 ? HOSTILE : HOSTILE.slice(0, 3);
        const edits = [...texts.map((t) => textRuns(t)), ...(bold === null ? [] : [bold])];
        for (const runs of edits) {
          const sequence = withCell(base, at, row, col, runs);
          const plan = writer.plan(sequence);
          const written = plan && writer.writePlan(plan);
          counts.writes++;
          const where = `${name}:${b.delimiterLine + 1} cell ${row},${col} ${JSON.stringify(runs)}`;
          if (plan === null || written === null) {
            counts.refused++;
            failures.push(`refused ${where}`);
            continue;
          }
          const changed = changedRegions(basePlan, plan);
          if (!readsBackAround(classifier, source, blocks, writer, plan, changed)) {
            failures.push(`reads back otherwise ${where}`);
            continue;
          }
          // Only the lines of the cell change.
          const after = written.split("\n");
          const first = source.slice(0, cell.start).split("\n").length - 1;
          const last = source.slice(0, cell.end).split("\n").length - 1;
          const tail = before.length - 1 - last;
          const outside = before.slice(0, first).every((l, i) => l === after[i]) &&
            before.slice(last + 1).every((l, i) => l === after[after.length - tail + i]);
          if (!outside) failures.push(`changed other lines ${where}`);
          // Asciidoctor reads the written table as the reader does (the table alone, for speed).
          const end = b.range.end + written.length - source.length;
          const oracle = disagreements(written.slice(b.range.start, end));
          if (oracle.length > 0) failures.push(`${where}: ${JSON.stringify(oracle)}`);
        }
      }
    }
  }
  assertEquals(failures.slice(0, 20), []);
  assert(counts.writes > 1000 || missing.length > 0, JSON.stringify(counts));
  console.log(counts);
});
