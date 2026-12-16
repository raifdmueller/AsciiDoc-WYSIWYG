/**
 * Serializer (SUC-07 "writing back", ADR-003, ADR-007, ADR-008): turns the editor's final sequence
 * back into source. Read-only and hidden blocks, and unchanged paragraphs in source order, are
 * anchors that keep their bytes; the lines between two anchors form a region. A region with the old
 * paragraphs in the old order is rewritten paragraph by paragraph with R0's word aligner (BR-05,
 * BR-19); any other region is aligned as one token stream with break tokens (BR-16). Empty
 * paragraphs are not written (BR-09, BR-18); line endings, BOM and final newline follow BR-13.
 */
import { needsLineGuard } from "./block-syntax.ts";
import { writeUnit } from "./canonical-writer.ts";
import type { Block, FinalSequence, SequenceItem } from "./document.ts";
import { guardLine, withoutGuard } from "./escapes.ts";
import { type Inline, type Run, toUnits, type Unit, unitKey } from "./inline.ts";
import { type LinePlan, mapWords } from "./line-mapping.ts";
import { setextLevel } from "./patterns.ts";

interface Line {
  text: string;
  eol: string;
}

const BOM = "\ufeff";
/** A run of blank lines between blocks; unit keys never start with U+0001. */
const BREAK = "\u0001";
/** Review F-21: larger regions are rewritten block by block instead of aligned as a whole. */
const MAX_REGION_WORDS = 20_000;

/** The edited source, or null if an edited unit cannot be written so that it reads back (REQ-075). */
export function writeBack(
  source: string,
  blocks: readonly Block[],
  edits: ReadonlyMap<number, readonly Run[]>,
): string | null {
  return new SourceWriter(source, blocks).write(edits);
}

type ParagraphItem = Extract<SequenceItem, { paragraph: number | null }>;
type EditableParagraph = Extract<Block, { kind: "paragraph" }> & { content: Inline };

/**
 * SUC-07: the anchors of a final sequence (base block ids, in source order) and the paragraphs of
 * the regions between them: region k lies before anchor k; the last region follows the last anchor.
 */
export interface Plan {
  anchors: number[];
  regions: ParagraphItem[][];
}

/**
 * Writes final sequences into one base source (REQ-082): the base is split into lines once, and
 * each paragraph's rewrite is kept until its runs change.
 */
export class SourceWriter {
  private readonly bom: string;
  private readonly lines: readonly Line[];
  private readonly finalNewline: boolean;
  private readonly eol: string;
  private readonly rewritten = new Map<number, { runs: readonly Run[]; lines: Line[] | null }>();
  private readonly unchanged = new Map<number, { runs: readonly Run[]; same: boolean }>();
  private readonly fixedCount: number;

  constructor(private readonly source: string, private readonly blocks: readonly Block[]) {
    this.bom = source.startsWith(BOM) ? BOM : "";
    this.lines = toLines(source.slice(this.bom.length));
    this.finalNewline = this.lines.length === 0 || this.lines[this.lines.length - 1].eol !== "";
    this.eol = this.lines.find((l) => l.eol !== "")?.eol ?? "\n";
    this.fixedCount = blocks.filter((_, id) => !this.isEditable(id)).length;
  }

  get lineCount(): number {
    return this.lines.length;
  }

  /** The base as a final sequence with these paragraph edits (R0 and #28 callers). */
  sequenceFor(edits: ReadonlyMap<number, readonly Run[]>): SequenceItem[] {
    return this.blocks.map((b, id) =>
      this.isEditable(id)
        ? { paragraph: id, runs: edits.get(id) ?? (b as EditableParagraph).content.runs }
        : { fixed: id }
    );
  }

  /** The whole edited source; null if an edited unit cannot be written. */
  write(edits: ReadonlyMap<number, readonly Run[]>): string | null {
    if (edits.size === 0) return this.source;
    return this.writeSequence(this.sequenceFor(edits));
  }

  /** The whole source for a final sequence; null if it breaks BR-17 or a unit cannot be written. */
  writeSequence(sequence: FinalSequence): string | null {
    const plan = this.plan(sequence);
    return plan === null ? null : this.writePlan(plan);
  }

  /** The whole source for a plan of `plan()`. */
  writePlan(plan: Plan): string | null {
    const lines = this.render(plan, -1, plan.anchors.length);
    if (lines === null) return null;
    const last = lines.length - 1;
    if (!this.finalNewline && last >= 0) lines[last] = { text: lines[last].text, eol: "" };
    else if (this.finalNewline && last >= 0 && lines[last].eol === "") {
      lines[last] = { text: lines[last].text, eol: this.eol };
    }
    return this.bom + join(lines);
  }

  /**
   * Anchors and regions of a sequence; null if the sequence drops, repeats or reorders a fixed block
   * (BR-17). A paragraph is an anchor if it is unchanged and its id lies between
   * the anchors around it; of two paragraphs with the same id, at most one qualifies.
   */
  plan(sequence: FinalSequence): Plan | null {
    const nextFixed: number[] = new Array(sequence.length + 1);
    nextFixed[sequence.length] = this.blocks.length;
    for (let i = sequence.length - 1; i >= 0; i--) {
      const item = sequence[i];
      nextFixed[i] = "fixed" in item ? item.fixed : nextFixed[i + 1];
    }
    const anchors: number[] = [];
    const regions: ParagraphItem[][] = [[]];
    let last = -1;
    let fixed = 0;
    for (let i = 0; i < sequence.length; i++) {
      const item = sequence[i];
      if ("fixed" in item) {
        if (this.isEditable(item.fixed) || item.fixed <= last || item.fixed >= this.blocks.length) {
          return null;
        }
        fixed++;
      } else {
        const id = item.paragraph;
        const anchor = id !== null && id > last && id < nextFixed[i + 1] &&
          this.isEditable(id) && this.isUnchanged(id, item.runs);
        if (!anchor) {
          regions[regions.length - 1].push(item);
          continue;
        }
      }
      last = "fixed" in item ? item.fixed : item.paragraph!;
      anchors.push(last);
      regions.push([]);
    }
    return fixed === this.fixedCount ? { anchors, regions } : null;
  }

  /**
   * The written lines from anchor `from` to anchor `to` (anchor indices of `plan`), with the regions
   * between them; -1 and `plan.anchors.length` stand for the start and the end of the document.
   */
  window(plan: Plan, from: number, to: number): string | null {
    const lines = this.render(plan, from, to);
    return lines === null ? null : join(lines);
  }

  private render(plan: Plan, from: number, to: number): Line[] | null {
    const out: Line[] = [];
    // The last base line may lack a line end (BR-13); a line that gets a successor needs one.
    const push = (lines: readonly Line[]) => {
      for (const l of lines) {
        const last = out.length - 1;
        if (last >= 0 && out[last].eol === "") out[last] = { text: out[last].text, eol: this.eol };
        out.push(l);
      }
    };
    for (let k = Math.max(0, from); k <= to; k++) {
      if (k > from) {
        const region = this.region(plan, k);
        if (region === null) return null;
        push(region);
      }
      if (k < plan.anchors.length) {
        const { startLine, endLine } = this.blocks[plan.anchors[k]].range;
        push(this.lines.slice(startLine, endLine + 1));
      }
    }
    return out;
  }

  /** The lines of region k, between anchor k - 1 and anchor k. */
  private region(plan: Plan, k: number): Line[] | null {
    const before = k === 0 ? -1 : plan.anchors[k - 1];
    const after = k === plan.anchors.length ? this.blocks.length : plan.anchors[k];
    const from = before === -1 ? 0 : this.blocks[before].range.endLine + 1;
    const to = after === this.blocks.length
      ? this.lines.length - 1
      : this.blocks[after].range.startLine - 1;
    const items = plan.regions[k];
    const old: number[] = [];
    for (let id = before + 1; id < after; id++) old.push(id);
    if (items.length === 0 && old.length === 0) return this.lines.slice(from, to + 1);
    const atEnd = after === this.blocks.length;
    if (items.length === old.length && items.every((it, i) => it.paragraph === old[i])) {
      return this.paragraphByParagraph(from, to, items, atEnd);
    }
    return new RegionWriter(this, from, to, old, items, before !== -1, !atEnd).write();
  }

  /** Text-only edits: each paragraph keeps its lines and is rewritten on its own (R0, BR-05). */
  private paragraphByParagraph(from: number, to: number, items: ParagraphItem[], atEnd: boolean) {
    const lines = this.lines.slice(from, to + 1);
    for (let i = items.length - 1; i >= 0; i--) {
      const id = items[i].paragraph!;
      const written = this.rewrite(id, items[i].runs);
      if (written === null) return null;
      const start = this.blocks[id].range.startLine - from;
      const end = this.blocks[id].range.endLine - from;
      if (written.length > 0) lines.splice(start, end - start + 1, ...written);
      else removeParagraph(lines, start, end, atEnd);
    }
    return lines;
  }

  rewrite(id: number, runs: readonly Run[]): Line[] | null {
    const cached = this.rewritten.get(id);
    if (cached?.runs === runs) return cached.lines;
    const block = this.blocks[id] as EditableParagraph;
    const { startLine, endLine } = block.range;
    const old = this.lines.slice(startLine, endLine + 1);
    const lines = rewriteParagraph(old, block.content, runs, this.lines[endLine + 1]?.text);
    this.rewritten.set(id, { runs, lines });
    return lines;
  }

  /** Base lines `from` to `to` as text. */
  baseText(from: number, to: number): string {
    return join(this.lines.slice(from, to + 1));
  }

  /** Base lines and blocks for the region writer. */
  baseLine(l: number): Line | undefined {
    return this.lines[l];
  }

  baseBlock(id: number): EditableParagraph {
    return this.blocks[id] as EditableParagraph;
  }

  get lineEnd(): string {
    return this.eol;
  }

  private isEditable(id: number): boolean {
    const b = this.blocks[id];
    return b?.kind === "paragraph" && b.content !== null;
  }

  private isUnchanged(id: number, runs: readonly Run[]): boolean {
    const cached = this.unchanged.get(id);
    if (cached?.runs === runs) return cached.same;
    const same = sameUnits(runs, (this.blocks[id] as EditableParagraph).content.runs);
    this.unchanged.set(id, { runs, same });
    return same;
  }
}

/** Same units, so the same source (whitespace between units is not content). */
export function sameUnits(a: readonly Run[], b: readonly Run[]): boolean {
  const x = toUnits(a).map(unitKey);
  const y = toUnits(b).map(unitKey);
  return x.length === y.length && x.every((k, i) => k === y[i]);
}

/** A base line of a region, with the blank lines before it folded in as a break token. */
interface TokenLine {
  blanks: Line[];
  line: Line | null;
  units: Unit[];
  tokens: string[];
}

/**
 * BR-16: one region with structural changes. Old and new paragraphs become one token stream: units,
 * and a break token for each run of blank lines, attached to the line after it (a run before the
 * next anchor sits on an end line of its own). R0's aligner maps the streams; lines are cut at
 * break tokens.
 */
class RegionWriter {
  private readonly rebuilt = new Set<number>();
  private readonly out: Line[] = [];

  constructor(
    private readonly w: SourceWriter,
    private readonly from: number,
    private readonly to: number,
    private readonly old: number[],
    private readonly items: ParagraphItem[],
    private readonly blockBefore: boolean,
    private readonly blockAfter: boolean,
  ) {}

  write(): Line[] | null {
    const tokenLines = this.tokenLines();
    const hasText = tokenLines.some((t) => t.line !== null);
    const lead = hasText ? tokenLines[0].blanks.length > 0 : this.blockBefore;
    const end = hasText ? tokenLines[tokenLines.length - 1].line === null : this.blockAfter;
    const paragraphs = this.items.map((it) => toUnits(it.runs)).filter((u) => u.length > 0);
    if (paragraphs.length === 0) return this.separator(tokenLines);
    // BR-17: blocks that touch may be one structure for Asciidoctor (a list item with an attached
    // block); a paragraph between them could change both, so it is refused.
    if (tokenLines.length === 0 && this.blockBefore && this.blockAfter) return null;
    const words = paragraphs.reduce((n, p) => n + p.length, 0) +
      tokenLines.reduce((n, t) => n + t.tokens.length, 0);
    if (!hasText && tokenLines.length === 0 || words > MAX_REGION_WORDS) {
      return this.fresh(tokenLines, lead, end);
    }
    const stream: string[] = lead ? [BREAK] : [];
    const typed = new Map<string, Run[]>();
    paragraphs.forEach((units, i) => {
      if (i > 0) stream.push(BREAK);
      for (const u of units) {
        const key = unitKey(u);
        typed.set(key, u);
        stream.push(key);
      }
    });
    if (end) stream.push(BREAK);
    const plans = mapWords(tokenLines.map((t) => t.tokens), stream);
    for (let i = 0; i < tokenLines.length; i++) {
      if (!this.renderLine(tokenLines[i], plans[i], typed)) return null;
    }
    this.guardTitles();
    return this.out;
  }

  private tokenLines(): TokenLine[] {
    const unitsByLine = new Map<number, Unit[]>();
    for (const id of this.old) {
      const block = this.w.baseBlock(id);
      for (const u of block.content.units) {
        const l = block.range.startLine + u.line;
        if (!unitsByLine.has(l)) unitsByLine.set(l, []);
        unitsByLine.get(l)!.push(u);
      }
    }
    const result: TokenLine[] = [];
    let blanks: Line[] = [];
    for (let l = this.from; l <= this.to; l++) {
      const line = this.w.baseLine(l)!;
      if (line.text.trim() === "") {
        blanks.push(line);
        continue;
      }
      const units = unitsByLine.get(l) ?? [];
      const tokens = [...(blanks.length > 0 ? [BREAK] : []), ...units.map((u) => unitKey(u.runs))];
      result.push({ blanks, line, units, tokens });
      blanks = [];
    }
    if (blanks.length > 0) result.push({ blanks, line: null, units: [], tokens: [BREAK] });
    return result;
  }

  private renderLine(t: TokenLine, plan: LinePlan, typed: Map<string, Run[]>): boolean {
    if (plan === "unchanged") {
      this.out.push(...t.blanks);
      if (t.line !== null) this.out.push(t.line);
      return true;
    }
    const eol = t.line?.eol ?? t.blanks[0]?.eol ?? this.w.lineEnd;
    const offset = t.tokens[0] === BREAK ? 1 : 0;
    let words: string[] = [];
    const flush = () => {
      if (words.length === 0) return;
      const text = words.join(" ");
      this.rebuilt.add(this.out.length);
      this.out.push({ text: needsLineGuard(text) ? guardLine(text) : text, eol });
      words = [];
    };
    for (const piece of plan) {
      if ("kept" in piece) {
        if (t.tokens[piece.kept] === BREAK) {
          flush();
          this.out.push(...t.blanks);
        } else words.push(keptSource(t.units[piece.kept - offset]));
      } else if (piece.typed === BREAK) {
        flush();
        this.out.push({ text: "", eol });
      } else {
        const written = writeUnit(typed.get(piece.typed)!);
        if (written === null) return false;
        words.push(written);
      }
    }
    flush();
    return true;
  }

  /**
   * BR-16: a region without paragraphs. Between two blocks one run of blank lines stays, the one
   * after the last deleted block; at the start or the end of the document nothing stays.
   */
  private separator(tokenLines: TokenLine[]): Line[] {
    if (!this.blockBefore || !this.blockAfter) return [];
    const last = tokenLines[tokenLines.length - 1];
    if (last?.line === null) return last.blanks;
    return tokenLines.find((t) => t.blanks.length > 0)?.blanks ??
      [{ text: "", eol: this.w.lineEnd }];
  }

  /** No old lines to align with, or too many words: each paragraph is written on its own. */
  private fresh(tokenLines: TokenLine[], lead: boolean, end: boolean): Line[] | null {
    const blankRun = (t: TokenLine | undefined) =>
      t !== undefined && t.blanks.length > 0 ? t.blanks : [{ text: "", eol: this.w.lineEnd }];
    const paragraphs: Line[][] = [];
    for (const item of this.items) {
      if (toUnits(item.runs).length === 0) continue;
      const lines = item.paragraph !== null && this.old.includes(item.paragraph)
        ? this.w.rewrite(item.paragraph, item.runs)
        : writeFresh(item.runs, this.w.lineEnd);
      if (lines === null) return null;
      if (lines.length > 0) paragraphs.push(lines);
    }
    if (lead) this.out.push(...blankRun(tokenLines[0]));
    paragraphs.forEach((lines, i) => {
      if (i > 0) this.out.push({ text: "", eol: this.w.lineEnd });
      for (const l of lines) {
        this.rebuilt.add(this.out.length);
        this.out.push(l);
      }
    });
    if (end) this.out.push(...blankRun(tokenLines[tokenLines.length - 1]));
    this.guardTitles();
    return this.out;
  }

  /** C-07b: a rebuilt first line of a paragraph must not become a two-line title (SPEC-12). */
  private guardTitles(): void {
    const out = this.out;
    for (let i = 0; i < out.length; i++) {
      if (out[i].text.trim() === "" || (i > 0 && out[i - 1].text.trim() !== "")) continue;
      if (!this.rebuilt.has(i) && !this.rebuilt.has(i + 1)) continue;
      const below = i + 1 < out.length ? out[i + 1].text : this.w.baseLine(this.to + 1)?.text;
      const first = out[i].text.trimEnd();
      if (setextLevel(first, below?.trimEnd()) !== null) {
        out[i] = { text: guardLine(first), eol: out[i].eol };
      }
    }
  }
}

/** A new paragraph: all its units written canonically on one line. */
function writeFresh(runs: readonly Run[], eol: string): Line[] | null {
  const parts: string[] = [];
  for (const unit of toUnits(runs)) {
    const written = writeUnit(unit);
    if (written === null) return null;
    parts.push(written);
  }
  const text = parts.join(" ");
  return [{ text: needsLineGuard(text) ? guardLine(text) : text, eol }];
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

/**
 * BR-09 (SPEC-11): the blank line after; for the last block of the document the blank line
 * before; else none. `lines` is one region; `atEnd` says that no block follows it.
 */
function removeParagraph(lines: Line[], start: number, end: number, atEnd: boolean): void {
  const isBlank = (i: number) => i >= 0 && i < lines.length && lines[i].text.trim() === "";
  if (isBlank(end + 1)) lines.splice(start, end - start + 2);
  else if (atEnd && end + 1 >= lines.length && isBlank(start - 1)) {
    lines.splice(start - 1, end - start + 2);
  } else lines.splice(start, end - start + 1);
}
