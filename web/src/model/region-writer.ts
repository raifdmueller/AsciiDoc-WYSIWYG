/** BR-16: the writer of a region with structural changes, aligned as one token stream. */
import { needsLineGuard } from "./block-syntax.ts";
import { writeUnit } from "./canonical-writer.ts";
import type { TextItem } from "./document.ts";
import { guardLine } from "./escapes.ts";
import { type Run, toUnits, type Unit, unitKey } from "./inline.ts";
import { type LinePlan, mapWords } from "./line-mapping.ts";
import { setextLevel } from "./patterns.ts";
import { keptSource, writeFresh, writeHeading } from "./unit-writers.ts";
import type { WriterBase } from "./writer-base.ts";
import type { Line } from "./written-lines.ts";

/** A run of blank lines between blocks; unit keys never start with U+0001. */
const BREAK = "\u0001";
/** Review F-21: larger regions are rewritten block by block instead of aligned as a whole. */
const MAX_REGION_WORDS = 20_000;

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
export class RegionWriter {
  private readonly rebuilt = new Set<number>();
  private readonly out: Line[] = [];

  constructor(
    private readonly w: WriterBase,
    private readonly from: number,
    private readonly to: number,
    private readonly old: number[],
    private readonly items: TextItem[],
    private readonly blockBefore: boolean,
    private readonly blockAfter: boolean,
    /** Headings come or go: each block is written on its own, without the aligner. */
    private readonly blockwise = false,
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
    if (this.blockwise || !hasText && tokenLines.length === 0 || words > MAX_REGION_WORDS) {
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
      if (!this.renderLine(tokenLines[i], plans[i], typed)) {
        // A unit the old lines cannot take, such as a hard line break that must end its line in a
        // moved paragraph: each paragraph is written on its own instead.
        this.out.length = 0;
        this.rebuilt.clear();
        return this.fresh(tokenLines, lead, end);
      }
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
      const kept = "paragraph" in item && item.paragraph !== null &&
        this.old.includes(item.paragraph) && this.w.isEditable(item.paragraph);
      const lines = "heading" in item
        ? writeHeading(item.level, item.runs, this.w.lineEnd)
        : kept
        ? this.w.rewrite(item.paragraph!, item.runs)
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
