/**
 * Serializer (SUC-07 "writing back", ADR-003, ADR-008): turns edited paragraphs back into source.
 * Unedited lines keep their bytes (BR-01 to BR-03). In an edited paragraph, R0's word aligner aligns
 * units: a kept unit keeps its bytes, a new or changed unit is written canonically (BR-19, VR-15).
 * Emptied paragraphs follow BR-09; line endings, BOM and final newline follow BR-13.
 */
import { needsLineGuard } from "./block-syntax.ts";
import { writeUnit } from "./canonical-writer.ts";
import type { Block } from "./document.ts";
import { guardLine, withoutGuard } from "./escapes.ts";
import { type Inline, type Run, toUnits, type Unit, unitKey } from "./inline.ts";
import { type LinePlan, mapWords } from "./line-mapping.ts";
import { setextLevel } from "./patterns.ts";

interface Line {
  text: string;
  eol: string;
}

const BOM = "\ufeff";

/** The edited source, or null if an edited unit cannot be written so that it reads back (REQ-075). */
export function writeBack(
  source: string,
  blocks: readonly Block[],
  edits: ReadonlyMap<number, readonly Run[]>,
): string | null {
  return new SourceWriter(source, blocks).write(edits);
}

type EditableParagraph = Extract<Block, { kind: "paragraph" }> & { content: Inline };

/**
 * Writes edits into one base source (REQ-082): the base is split into lines once, and each
 * paragraph's rewrite is kept until its runs change, so a keystroke rewrites one paragraph.
 */
export class SourceWriter {
  private readonly bom: string;
  private readonly lines: readonly Line[];
  private readonly finalNewline: boolean;
  private readonly rewritten = new Map<number, { runs: readonly Run[]; lines: Line[] | null }>();

  constructor(private readonly source: string, private readonly blocks: readonly Block[]) {
    this.bom = source.startsWith(BOM) ? BOM : "";
    this.lines = toLines(source.slice(this.bom.length));
    this.finalNewline = this.lines.length === 0 || this.lines[this.lines.length - 1].eol !== "";
  }

  get lineCount(): number {
    return this.lines.length;
  }

  /** The whole edited source; null if an edited unit cannot be written. */
  write(edits: ReadonlyMap<number, readonly Run[]>): string | null {
    if (edits.size === 0) return this.source;
    const lines = this.apply(0, this.lines.length - 1, edits);
    if (lines === null) return null;
    const last = lines.length - 1;
    if (!this.finalNewline && last >= 0) lines[last] = { text: lines[last].text, eol: "" };
    return this.bom + join(lines);
  }

  /** Base lines `from` to `to` with the edits inside them; null if an edited unit cannot be written. */
  region(from: number, to: number, edits: ReadonlyMap<number, readonly Run[]>): string | null {
    const lines = this.apply(from, to, edits);
    return lines === null ? null : join(lines);
  }

  private apply(from: number, to: number, edits: ReadonlyMap<number, readonly Run[]>) {
    const lines = this.lines.slice(from, to + 1);
    const paragraphs: { id: number; block: EditableParagraph; runs: readonly Run[] }[] = [];
    for (const [id, runs] of edits) {
      const block = this.blocks[id];
      if (block?.kind !== "paragraph" || block.content === null) continue;
      if (block.range.startLine < from || block.range.endLine > to) continue;
      paragraphs.push({ id, block: block as EditableParagraph, runs });
    }
    paragraphs.sort((x, y) => y.block.range.startLine - x.block.range.startLine);
    for (const { id, block, runs } of paragraphs) {
      const written = this.rewrite(id, block, runs);
      if (written === null) return null;
      const start = block.range.startLine - from;
      const end = block.range.endLine - from;
      if (written.length > 0) lines.splice(start, end - start + 1, ...written);
      else removeParagraph(lines, start, end);
    }
    return lines;
  }

  private rewrite(id: number, block: EditableParagraph, runs: readonly Run[]): Line[] | null {
    const cached = this.rewritten.get(id);
    if (cached?.runs === runs) return cached.lines;
    const { startLine, endLine } = block.range;
    const old = this.lines.slice(startLine, endLine + 1);
    const lines = rewriteParagraph(old, block.content, runs, this.lines[endLine + 1]?.text);
    this.rewritten.set(id, { runs, lines });
    return lines;
  }
}

function join(lines: readonly Line[]): string {
  return lines.map((l) => l.text + l.eol).join("");
}

function toLines(body: string): Line[] {
  const parts = body.split("\n");
  const lines = parts.map((part, i) => {
    if (i === parts.length - 1) return { text: part, eol: "" };
    return part.endsWith("\r")
      ? { text: part.slice(0, -1), eol: "\r\n" }
      : { text: part, eol: "\n" };
  });
  if (lines.length > 0 && lines[lines.length - 1].text === "") lines.pop();
  return lines;
}

/** BR-05, BR-19 and VR-11 for one paragraph; an empty result means every unit was deleted. */
function rewriteParagraph(
  old: readonly Line[],
  content: Inline,
  runs: readonly Run[],
  after: string | undefined,
): Line[] | null {
  const oldUnits: Unit[][] = old.map(() => []);
  for (const u of content.units) oldUnits[u.line].push(u);
  const newUnits = toUnits(runs);
  const typed = new Map(newUnits.map((u) => [unitKey(u), u]));
  const plans = mapWords(
    oldUnits.map((line) => line.map((u) => unitKey(u.runs))),
    newUnits.map(unitKey),
  );
  const result: Line[] = [];
  for (let i = 0; i < plans.length; i++) {
    const line = rebuild(old[i], oldUnits[i], plans[i], typed);
    if (line === undefined) return null;
    if (line !== null) result.push(line);
  }
  if (result.length > 0) guardTitleLine(result, after);
  return result;
}

/** The rebuilt line; null if it is removed; undefined if a unit cannot be written. */
function rebuild(
  old: Line,
  units: Unit[],
  plan: LinePlan,
  typed: Map<string, Run[]>,
): Line | null | undefined {
  if (plan === "unchanged") return old;
  if (plan.length === 0) return null;
  const parts: string[] = [];
  for (const p of plan) {
    const part = "kept" in p ? keptSource(units[p.kept]) : writeUnit(typed.get(p.typed)!);
    if (part === null) return undefined;
    parts.push(part);
  }
  const text = parts.join(" ");
  return { text: needsLineGuard(text) ? guardLine(text) : text, eol: old.eol };
}

/** A kept unit keeps its bytes; the line guard of VR-11 rule 3 goes, as it may move. */
function keptSource(unit: Unit): string {
  return unit.start === 0 ? withoutGuard(unit.raw) : unit.raw;
}

/** C-07b: the first line must not become a two-line title with the line below it (SPEC-12). */
function guardTitleLine(lines: Line[], after: string | undefined): void {
  const below = lines.length > 1 ? lines[1].text : after;
  const first = lines[0].text.trimEnd();
  if (setextLevel(first, below?.trimEnd()) !== null) {
    lines[0] = { text: guardLine(first), eol: lines[0].eol };
  }
}

/** BR-09 (SPEC-11): the blank line after; for the last block the blank line before; else none. */
function removeParagraph(lines: Line[], start: number, end: number): void {
  const isBlank = (i: number) => i >= 0 && i < lines.length && lines[i].text.trim() === "";
  if (isBlank(end + 1)) lines.splice(start, end - start + 2);
  else if (end + 1 >= lines.length && isBlank(start - 1)) lines.splice(start - 1, end - start + 2);
  else lines.splice(start, end - start + 1);
}
