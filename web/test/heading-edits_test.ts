// BR-16, BR-24, BR-29, VR-14, VR-16: random heading edits on every corpus document. Title changes,
// level changes and conversions between paragraphs and headings, written back and read by
// Asciidoctor.js, the test oracle (ADR-002).
import Asciidoctor from "@asciidoctor/core";
import { assert, assertEquals } from "@std/assert";
import { classifier } from "../src/model/classifier.ts";
import type { Block, SequenceItem } from "../src/model/document.ts";
import { type Run, runText, toUnits } from "../src/model/inline.ts";
import { readsBackWhole } from "../src/model/self-check.ts";
import { SourceWriter } from "../src/model/serializer.ts";
import { corpusFiles, corpusRoots } from "./corpus.ts";
import { hasAtom, htmlRuns, readerRuns } from "./html-runs.ts";
import { disagreements } from "./oracle.ts";

const { roots } = await corpusRoots();
const asciidoctor = Asciidoctor();
// deno-lint-ignore no-explicit-any
const api = asciidoctor as any;
api.LoggerManager.setLogger(api.NullLogger.create());

type Kind = "retitle" | "level" | "to-heading" | "to-paragraph";
const KINDS: Kind[] = ["retitle", "level", "to-heading", "to-paragraph"];
/** Changed lines per edit: a title change may add the anchor line (BR-29). */
const BUDGET: Record<Kind, (paragraphLines: number) => number> = {
  retitle: () => 2,
  level: () => 1,
  "to-heading": (n) => n,
  "to-paragraph": () => 1,
};
/** Typed titles; those that look like markup stay text (BR-20). */
const TITLES = [
  "Fresh title",
  "*one* and _two_",
  "== not a heading",
  "a + b",
  "x <<y>>",
  "C++ API",
];

function random(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
}

interface Section {
  line: number;
  id: string;
  level: number;
  title: string;
}

/** Asciidoctor's sections, by title line (1-based). */
function sections(source: string): Map<number, Section> {
  const doc = asciidoctor.load(source, { safe: "safe", sourcemap: true });
  const result = new Map<number, Section>();
  // deno-lint-ignore no-explicit-any
  for (const s of doc.findBy({ context: "section" }) as any[]) {
    result.set(s.getLineNumber(), {
      line: s.getLineNumber(),
      id: s.getId(),
      level: s.getLevel(),
      title: s.getTitle() ?? "",
    });
  }
  return result;
}

type Heading = Extract<SequenceItem, { heading: number | null }>;
type Para = Extract<SequenceItem, { paragraph: number | null }>;
const isHeading = (i: SequenceItem | undefined): i is Heading => i !== undefined && "heading" in i;
const isPara = (i: SequenceItem | undefined): i is Para => i !== undefined && "paragraph" in i;

/** BR-24: the level of the section before `at`, and of the next heading after it (or null). */
function levelsAround(s: SequenceItem[], blocks: Block[], at: number): [number, number | null] {
  const level = (i: SequenceItem): number | null => {
    if (isHeading(i)) return i.level;
    if (!("fixed" in i)) return null;
    const b = blocks[i.fixed];
    return b.kind === "header" ? 0 : b.kind === "heading" ? b.level : null;
  };
  let previous = 0;
  for (let i = at - 1; i >= 0; i--) {
    const l = level(s[i]);
    if (l !== null) {
      previous = l;
      break;
    }
  }
  let next: number | null = null;
  for (let i = at + 1; i < s.length; i++) {
    next = level(s[i]);
    if (next !== null) break;
  }
  return [previous, next];
}

interface Edit {
  sequence: SequenceItem[];
  /** The block id the edit touches. */
  block: number;
  /** What Asciidoctor must read at that block: a section of this level and title, or none. */
  expect: { level: number; runs: readonly Run[] } | null;
}

function edit(
  writer: SourceWriter,
  blocks: Block[],
  base: SequenceItem[],
  kind: Kind,
  next: () => number,
): Edit | null {
  const s = [...base];
  const styles = writer.editableHeadings;
  const pick = (list: number[]) => list[Math.floor(next() * list.length)];
  const headings = s.flatMap((item, i) => isHeading(item) ? [i] : []);
  switch (kind) {
    case "retitle": {
      const i = pick(headings);
      if (i === undefined) return null;
      const h = s[i] as Heading;
      const runs = [{ text: TITLES[Math.floor(next() * TITLES.length)], marks: {} }];
      s[i] = { ...h, runs };
      return { sequence: s, block: h.heading!, expect: { level: h.level, runs } };
    }
    case "level": {
      const i = pick(
        headings.filter((i) => styles.get((s[i] as Heading).heading!)!.style !== "none"),
      );
      if (i === undefined) return null;
      const h = s[i] as Heading;
      const [previous, after] = levelsAround(s, blocks, i);
      const levels = [1, 2, 3, 4, 5].filter((l) =>
        l !== h.level && l <= previous + 1 && (after === null || after <= l + 1)
      );
      const level = pick(levels);
      if (level === undefined) return null;
      s[i] = { ...h, level };
      return { sequence: s, block: h.heading!, expect: { level, runs: h.runs } };
    }
    case "to-heading": {
      const i = pick(s.flatMap((item, i) => isPara(item) ? [i] : []));
      if (i === undefined) return null;
      const p = s[i] as Para;
      const [previous, after] = levelsAround(s, blocks, i);
      const level = Math.max(1, previous);
      if (level > 5 || (after !== null && after > level + 1)) return null;
      // REQ-056: the lines of the paragraph become one title line.
      const runs = toUnits(p.runs).flatMap((u, k) =>
        k === 0 ? u : [{ text: " ", marks: {} }, ...u]
      );
      s[i] = { heading: p.paragraph, level, runs };
      return { sequence: s, block: p.paragraph!, expect: { level, runs } };
    }
    case "to-paragraph": {
      const i = pick(headings.filter((i) => {
        if (styles.get((s[i] as Heading).heading!)!.style !== "all") return false;
        const [previous, after] = levelsAround(s, blocks, i);
        return after === null || after <= previous + 1;
      }));
      if (i === undefined) return null;
      const h = s[i] as Heading;
      s[i] = { paragraph: h.heading, runs: h.runs };
      return { sequence: s, block: h.heading!, expect: null };
    }
  }
}

/** Lines that differ, as one hunk: the larger of the removed and the added line counts. */
function changedLines(before: string[], after: string[]): number {
  let p = 0;
  while (p < before.length && p < after.length && before[p] === after[p]) p++;
  let q = 0;
  while (
    q < before.length - p && q < after.length - p &&
    before[before.length - 1 - q] === after[after.length - 1 - q]
  ) q++;
  return Math.max(before.length - p - q, after.length - p - q);
}

/**
 * The title line (1-based) of a block in the written source. The lines before the block are
 * unchanged; the title is the first heading line from there, after any anchor line the writer added.
 */
function titleLine(written: string[], blocks: Block[], block: number): number | null {
  const { startLine, endLine } = blocks[block].range;
  for (let l = startLine; l < written.length && l <= endLine + 1; l++) {
    if (/^={2,6} /.test(written[l])) return l + 1;
  }
  return null;
}

Deno.test("BR-16, BR-24, BR-29: random heading edits stay local and keep section IDs", async (t) => {
  const next = random(3229);
  const failures: string[] = [];
  const counts: Record<string, number> = { written: 0, refused: 0, headings: 0, anchored: 0 };
  for await (const { name, source } of corpusFiles(roots)) {
    const blocks = classifier.read(source);
    if (disagreements(source).length > 0) continue;
    const writer = new SourceWriter(source, blocks);
    const base = writer.sequenceFor(new Map());
    const before = sections(source);
    const lines = source.split(/\r?\n/);
    // VR-14: Asciidoctor renders every editable title as the reader reads it.
    for (const [id] of writer.editableHeadings) {
      const b = blocks[id] as Extract<Block, { kind: "heading" }>;
      if (b.content === null || hasAtom(b.content)) continue;
      counts.headings++;
      const section = before.get(b.range.endLine + 1);
      const theirs = section === undefined ? null : htmlRuns(section.title);
      if (JSON.stringify(theirs) !== JSON.stringify(readerRuns(b.content.runs))) {
        failures.push(`${name}:${b.range.endLine + 1}: title ${JSON.stringify(theirs)}`);
      }
    }
    for (const kind of KINDS) {
      const e = edit(writer, blocks, base, kind, next);
      if (e === null) continue;
      const plan = writer.plan(e.sequence);
      const written = plan && writer.writePlan(plan);
      if (plan === null || written === null) {
        counts.refused++;
        continue;
      }
      if (!readsBackWhole(classifier, source, blocks, writer, plan)) {
        counts.refused++;
        continue;
      }
      counts.written++;
      const where = `${name} ${kind} at ${blocks[e.block].range.startLine + 1}`;
      const after = sections(written);
      // The edited block reads as expected.
      const out = written.split(/\r?\n/);
      const line = titleLine(out, blocks, e.block);
      const section = line === null ? undefined : after.get(line);
      if (e.expect === null) {
        if (section !== undefined) failures.push(`${where}: still a section`);
      } else if (section === undefined) {
        failures.push(`${where}: no section`);
      } else {
        if (section.level !== e.expect.level) failures.push(`${where}: level ${section.level}`);
        const theirs = htmlRuns(section.title);
        const atoms = e.expect.runs.some((r) => "atom" in r);
        if (!atoms && JSON.stringify(theirs) !== JSON.stringify(readerRuns(e.expect.runs))) {
          failures.push(`${where}: title ${section.title}, expected ${runText(e.expect.runs)}`);
        }
      }
      // BR-29: a heading that stays a heading keeps its ID, edited or not. Sections keep their
      // order: the edited heading's own section is left out where it goes or comes.
      const start = blocks[e.block].range.startLine + 1;
      const end = blocks[e.block].range.endLine + 1;
      const olds = [...before.values()].filter((sec) =>
        e.expect !== null || sec.line < start || sec.line > end
      );
      const news = [...after.values()].filter((sec) => kind !== "to-heading" || sec.line !== line);
      if (olds.length !== news.length) {
        failures.push(`${where}: ${olds.length} sections became ${news.length}`);
      } else {
        olds.forEach((old, i) => {
          if (news[i].id !== old.id) {
            failures.push(`${where}: section at ${old.line} has ID ${news[i].id}, was ${old.id}`);
          }
        });
      }
      // BR-16: only the edited heading's lines change, and later headings of the same title gain
      // the anchor line of their old ID.
      const oldIds = new Set(olds.map((sec) => `[[${sec.id}]]`));
      const added = (all: string[]) => all.filter((l) => !oldIds.has(l));
      // The anchor line of a changed title (BR-29) belongs to the edit itself.
      const own = line !== null && /^\[\[/.test(out[line - 2]) && out[line - 2] !== lines[line - 2]
        ? 1
        : 0;
      counts.anchored += out.filter((l) => oldIds.has(l)).length -
        lines.filter((l) => oldIds.has(l)).length - own;
      const p = isPara(base.find((i) => isPara(i) && i.paragraph === e.block));
      const span = blocks[e.block].range.endLine - blocks[e.block].range.startLine + 1;
      const changed = changedLines(added(lines), added(out)) + own;
      if (changed > BUDGET[kind](p ? span : 1)) failures.push(`${where}: ${changed} lines changed`);
      // Asciidoctor reads every editable paragraph as the classifier does.
      for (const d of disagreements(written)) {
        failures.push(`${where}: Asciidoctor disagrees at ${d.line}: ${d.why}`);
      }
    }
  }
  await t.step(`written ${JSON.stringify(counts)}`, () => {});
  assertEquals(failures.slice(0, 15), []);
  assert(counts.written > 1000, JSON.stringify(counts));
  assert(counts.refused < counts.written / 50, JSON.stringify(counts));
});
