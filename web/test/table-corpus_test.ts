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

/** One random table operation that REQ-100 allows, on the item and on the expected grid. */
type Grid = { header: boolean; rows: string[][] };
type Shape = { item: TableItem; grid: Grid; kind: "cell" | "row+" | "row-" | "col+" | "col-" };

/** A seeded pseudo-random number generator: numbers in [0, n). */
function random(seed: number) {
  let s = seed;
  return (n: number) => (s = (s * 1103515245 + 12345) % 2147483648) % n;
}

function operate(item: TableItem, grid: Grid, next: (n: number) => number, word: string): Shape {
  const rows = item.rows.map((r) => ({ ...r, cells: [...r.cells] }));
  const g = grid.rows.map((r) => [...r]);
  const width = rows[0].cells.length;
  const first = grid.header ? 1 : 0;
  const body = rows.length - first;
  const cells = rows.length * width;
  const kinds: Shape["kind"][] = ["cell", "cell"];
  if (cells + width <= 200) kinds.push("row+");
  if (body > 1) kinds.push("row-");
  if (width < 64 && cells + rows.length <= 200) kinds.push("col+");
  if (width > 1) kinds.push("col-");
  const kind = kinds[next(kinds.length)];
  if (kind === "cell") {
    const open = rows.flatMap((r, i) => r.cells.flatMap((c, j) => c.runs !== null ? [[i, j]] : []));
    if (open.length > 0) {
      const [i, j] = open[next(open.length)];
      rows[i].cells[j] = { ...rows[i].cells[j], runs: textRuns(word) };
      g[i][j] = word;
    }
  } else if (kind === "row+") {
    const at = first + next(body + 1);
    rows.splice(at, 0, {
      row: null,
      cells: rows[0].cells.map((c, j) => ({ col: c.col, runs: textRuns(j === 0 ? word : "") })),
    });
    g.splice(at, 0, rows[0].cells.map((_, j) => j === 0 ? word : ""));
  } else if (kind === "row-") {
    const at = first + next(body);
    rows.splice(at, 1);
    g.splice(at, 1);
  } else if (kind === "col+") {
    const at = next(width + 1);
    for (const [i, r] of rows.entries()) {
      r.cells.splice(at, 0, { col: null, runs: textRuns(i === 0 ? word : "") });
      g[i].splice(at, 0, i === 0 ? word : "");
    }
  } else {
    const at = next(width);
    for (const [i, r] of rows.entries()) {
      r.cells.splice(at, 1);
      g[i].splice(at, 1);
    }
  }
  return { item: { ...item, rows }, grid: { header: grid.header, rows: g }, kind };
}

/** Whether `after` is `before` with one block of lines added or taken away. */
function oneBlock(before: string[], after: string[]): boolean {
  const [long, short] = before.length > after.length ? [before, after] : [after, before];
  let i = 0;
  while (i < short.length && short[i] === long[i]) i++;
  const n = long.length - short.length;
  return n > 0 && short.slice(i).every((l, k) => l === long[i + n + k]);
}

Deno.test("round-trip-r2.feature: Random table edits stay local and correct", async () => {
  const counts = { tables: 0, writes: 0 };
  const failures: string[] = [];
  for await (const { name, source } of corpusFiles(roots)) {
    const blocks = classifier.read(source);
    if (!blocks.some((b) => b.kind === "table")) continue;
    const writer = new SourceWriter(source, blocks);
    const base = writer.sequenceFor(new Map());
    const basePlan = writer.plan(base)!;
    for (const [at, item] of base.entries()) {
      if (!("table" in item)) continue;
      const b = blocks[item.table!] as Extract<Block, { kind: "table" }>;
      const text = source.slice(b.range.start, b.range.end);
      const read = asciidoctorTables(text).tables[0];
      const grid = {
        header: read.grid.header,
        rows: read.grid.rows.map((r) => r.map((c) => c.text)),
      };
      counts.tables++;
      const next = random(b.range.start + 7);
      // Six single operations, and one sequence of three.
      const shapes: Shape[] = [];
      for (let k = 0; k < 6; k++) shapes.push(operate(item, grid, next, `word${k}`));
      let three = operate(item, grid, next, "first");
      three = operate(three.item, three.grid, next, "second");
      shapes.push({ ...operate(three.item, three.grid, next, "third"), kind: "cell" });
      for (const shape of shapes) {
        const sequence: SequenceItem[] = [...base];
        sequence[at] = shape.item;
        const where = `${name}:${b.delimiterLine + 1} ${shape.kind}`;
        counts.writes++;
        const plan = writer.plan(sequence);
        const written = plan && writer.writePlan(plan);
        if (plan === null || written === null) {
          failures.push(`refused ${where}`);
          continue;
        }
        if (
          !readsBackAround(classifier, source, blocks, writer, plan, changedRegions(basePlan, plan))
        ) {
          failures.push(`reads back otherwise ${where}`);
          continue;
        }
        // Nothing outside the table changes.
        const end = b.range.end + written.length - source.length;
        if (
          written.slice(0, b.range.start) !== source.slice(0, b.range.start) ||
          written.slice(end) !== source.slice(b.range.end)
        ) {
          failures.push(`changed outside the table ${where}`);
          continue;
        }
        // Asciidoctor reads the expected grid.
        const table = asciidoctorTables(written.slice(b.range.start, end)).tables[0];
        const got = {
          header: table?.grid.header,
          rows: table?.grid.rows.map((r) => r.map((c) => c.text)),
        };
        if (JSON.stringify(got) !== JSON.stringify(shape.grid)) {
          failures.push(
            `${where}: ${JSON.stringify(got)} instead of ${JSON.stringify(shape.grid)}`,
          );
          continue;
        }
        // A row comes or goes as one block of lines.
        const lines = written.slice(b.range.start, end).split("\n");
        if (
          (shape.kind === "row+" || shape.kind === "row-") && !oneBlock(text.split("\n"), lines)
        ) {
          failures.push(`row lines not in one block ${where}`);
        }
      }
    }
  }
  assertEquals(failures.slice(0, 10), [], `${failures.length} failures`);
  assert(counts.tables >= 125 || missing.length > 0, JSON.stringify(counts));
  console.log(counts);
});
