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
import type {
  Block,
  FinalSequence,
  ListItem,
  ListKind,
  RegionItem,
  SequenceItem,
  TextItem,
} from "./document.ts";
import { guardLine, withoutGuard } from "./escapes.ts";
import { type Inline, type Run, toUnits, type Unit, unitKey } from "./inline.ts";
import { editableHeadings, type HeadingInfo, marker } from "./headings.ts";
import { KeptIds } from "./kept-ids.ts";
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
export type HeadingItem = Extract<SequenceItem, { heading: number | null }>;
type EditableParagraph = Extract<Block, { kind: "paragraph" }> & { content: Inline };
type EditableHeading = Extract<Block, { kind: "heading" }> & { content: Inline };
type EditableItem = Extract<Block, { kind: "item" }>;
/** A paragraph, a heading or a list item of the base that the writer may rewrite. */
type TextBlock = EditableParagraph | EditableHeading | EditableItem;
/** BR-25: the list separator line. */
const SEPARATOR = "//-";

/**
 * SUC-07: the anchors of a final sequence (base block ids, in source order) and the items of the
 * regions between them: region k lies before anchor k; the last region follows the last anchor. An
 * editable heading or list item that stays at its place is an anchor even if the writer changed it;
 * `headings` and `items` hold what the editor shows for each such anchor, `keep` the heading anchors
 * that get an anchor line because their ID would change otherwise (BR-29). `markers` holds the
 * marker every list item of the sequence is written with (BR-25).
 */
export interface Plan {
  anchors: number[];
  regions: RegionItem[][];
  headings: Map<number, HeadingItem>;
  items: Map<number, ListItem>;
  markers: Map<ListItem, string>;
  keep: ReadonlySet<number>;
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
  private readonly headingCache = new Map<
    number,
    { item: HeadingItem; keep: boolean; lines: Line[] | null }
  >();
  private readonly itemCache = new Map<
    number,
    { runs: readonly Run[]; marker: string; lines: Line[] | null }
  >();
  private readonly headings: Map<number, HeadingInfo>;
  private readonly ids: KeptIds;
  private readonly fixedCount: number;
  /** BR-25: per base list item, the level-1 marker of its list and whether the list is spaced. */
  private readonly lists = new Map<number, { first: string; spaced: boolean | null }>();
  /** BR-25: the list separator lines `//-` of the base. */
  private readonly separators = new Set<number>();

  constructor(private readonly source: string, private readonly blocks: readonly Block[]) {
    this.bom = source.startsWith(BOM) ? BOM : "";
    this.lines = toLines(source.slice(this.bom.length));
    this.finalNewline = this.lines.length === 0 || this.lines[this.lines.length - 1].eol !== "";
    this.eol = this.lines.find((l) => l.eol !== "")?.eol ?? "\n";
    this.ids = new KeptIds(source, blocks);
    this.headings = editableHeadings(source, blocks, this.ids.loaded);
    blocks.forEach((b, id) => {
      if (b.kind === "hidden" && source.slice(b.range.start, b.range.end).trimEnd() === SEPARATOR) {
        this.separators.add(id);
      }
    });
    this.fixedCount =
      blocks.filter((_, id) =>
        !this.isEditable(id) && !this.isHeading(id) && !this.isItem(id) && !this.isSeparator(id)
      ).length;
    this.readLists();
  }

  /** BR-25, REQ-064: consecutive item blocks form one list (C-10). */
  private readLists(): void {
    for (let start = 0; start < this.blocks.length; start++) {
      if (!this.isItem(start) || this.isItem(start - 1)) continue;
      let end = start;
      while (this.isItem(end + 1)) end++;
      let spaced: boolean | null = null;
      for (let id = start; id < end; id++) {
        const gap = this.blocks[id + 1].range.startLine - this.blocks[id].range.endLine > 1;
        spaced = (spaced ?? false) || gap;
      }
      const first = (this.blocks[start] as EditableItem).marker.trimEnd();
      for (let id = start; id <= end; id++) this.lists.set(id, { first, spaced });
    }
  }

  get lineCount(): number {
    return this.lines.length;
  }

  /** The base as a final sequence with these paragraph edits (R0 and #28 callers). */
  sequenceFor(edits: ReadonlyMap<number, readonly Run[]>): SequenceItem[] {
    return this.blocks.map((b, id): SequenceItem => {
      if (this.isEditable(id)) {
        return { paragraph: id, runs: edits.get(id) ?? (b as EditableParagraph).content.runs };
      }
      if (this.isHeading(id)) {
        const h = b as EditableHeading;
        return { heading: id, level: h.level, runs: h.content.runs };
      }
      if (b.kind === "item") {
        return { item: id, list: b.list, level: b.level, runs: b.content.runs };
      }
      return { fixed: id };
    });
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
   * (BR-17); only a list separator may be dropped (BR-25). A paragraph is an anchor if it is
   * unchanged and its id lies between the anchors around it; of two paragraphs with the same id, at
   * most one qualifies. A heading or a list item at its place is an anchor unless it is empty.
   */
  plan(sequence: FinalSequence): Plan | null {
    const nextFixed: number[] = new Array(sequence.length + 1);
    nextFixed[sequence.length] = this.blocks.length;
    for (let i = sequence.length - 1; i >= 0; i--) {
      const item = sequence[i];
      nextFixed[i] = "fixed" in item ? item.fixed : nextFixed[i + 1];
    }
    const anchors: number[] = [];
    const regions: RegionItem[][] = [[]];
    const headings = new Map<number, HeadingItem>();
    const items = new Map<number, ListItem>();
    let last = -1;
    let fixed = 0;
    for (let i = 0; i < sequence.length; i++) {
      const item = sequence[i];
      let id: number;
      if ("fixed" in item) {
        id = item.fixed;
        if (
          this.isEditable(id) || this.isHeading(id) || this.isItem(id) || id <= last ||
          id >= this.blocks.length
        ) {
          return null;
        }
        if (!this.isSeparator(id)) fixed++;
      } else if ("separator" in item) {
        regions[regions.length - 1].push(item);
        continue;
      } else {
        const hint = hintOf(item);
        const inPlace = hint !== null && hint > last && hint < nextFixed[i + 1];
        const anchor = inPlace &&
          ("paragraph" in item
            ? this.isEditable(hint) && this.isUnchanged(hint, item.runs)
            : "heading" in item
            ? this.isHeading(hint) && hasUnits(item.runs)
            : this.isItem(hint) && hasUnits(item.runs));
        if (!anchor) {
          regions[regions.length - 1].push(item);
          continue;
        }
        id = hint;
        if ("heading" in item) headings.set(id, item);
        if ("item" in item) items.set(id, item);
      }
      last = id;
      anchors.push(last);
      regions.push([]);
    }
    if (fixed !== this.fixedCount) return null;
    const keep = this.ids.check(sequence, headings);
    if (keep === null) return null;
    return { anchors, regions, headings, items, markers: this.markers(sequence), keep };
  }

  /**
   * BR-25: the marker of every list item. A list is a run of items of one kind; empty blocks do not
   * end it, as they are not written. A kept item keeps its marker bytes; any other gets `*` or `.`
   * repeated level times, except that a bulleted list whose base list starts with `-` keeps `-` at
   * level 1: the base list of its first item that was a bulleted item.
   */
  private markers(sequence: FinalSequence): Map<ListItem, string> {
    const markers = new Map<ListItem, string>();
    let run: ListItem[] = [];
    const flush = () => {
      const from = run.find((it) =>
        it.list === "bulleted" && this.baseItem(it)?.list === "bulleted"
      );
      const first = from === undefined ? "*" : this.lists.get(from.item!)!.first;
      for (const it of run) {
        const symbol = it.list === "numbered"
          ? ".".repeat(it.level)
          : it.level === 1
          ? first
          : "*".repeat(it.level);
        const base = this.baseItem(it);
        // C-10 allows only these markers, so the symbol also tells the kind and the level.
        const kept = base !== null && base.marker.trimEnd() === symbol;
        markers.set(it, kept ? base.marker : `${symbol} `);
      }
      run = [];
    };
    for (const it of sequence) {
      if ("runs" in it && !hasUnits(it.runs)) continue;
      if (!("item" in it) || (run.length > 0 && run[0].list !== it.list)) flush();
      if ("item" in it) run.push(it);
    }
    flush();
    return markers;
  }

  /** The base item a list item came from, if it was one. */
  private baseItem(it: ListItem): EditableItem | null {
    return it.item !== null && this.isItem(it.item) ? this.blocks[it.item] as EditableItem : null;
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
        const id = plan.anchors[k];
        const heading = plan.headings.get(id);
        const item = plan.items.get(id);
        if (heading !== undefined || item !== undefined) {
          const lines = heading !== undefined
            ? this.headingLines(id, heading, plan.keep.has(id))
            : this.itemLines(id, item!.runs, plan.markers.get(item!)!);
          if (lines === null) return null;
          push(lines);
        } else {
          const { startLine, endLine } = this.blocks[id].range;
          push(this.lines.slice(startLine, endLine + 1));
        }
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
    // BR-18: a heading with metadata keeps its place; its metadata would lose its block.
    if (old.some((id) => (this.headings.get(id)?.metadata.length ?? 0) > 0)) return null;
    const touching = from > to;
    if (
      old.some((id) => this.isItem(id) || this.isSeparator(id)) ||
      items.some((it) => "item" in it || "separator" in it) ||
      touching && (plan.items.has(before) || plan.items.has(after))
    ) {
      return new ListRegionWriter(this, plan, from, to, before, after, old, items).write();
    }
    const atEnd = after === this.blocks.length;
    const paragraphs = items.every((it, i) =>
      "paragraph" in it && it.paragraph === old[i] && this.isEditable(old[i])
    );
    if (items.length === old.length && paragraphs) {
      return this.paragraphByParagraph(from, to, items as ParagraphItem[], atEnd);
    }
    const texts = items as TextItem[];
    const blockwise = texts.some((it) => "heading" in it) || old.some((id) => this.isHeading(id));
    return new RegionWriter(this, from, to, old, texts, before !== -1, !atEnd, blockwise).write();
  }

  /**
   * An editable heading at its place (REQ-055, BR-29): its metadata keeps its bytes; the title line
   * gets the marker of its level, and changed text is written with the word aligner. Changed text
   * gets the anchor line of the derived ID directly above the title line (REQ-080). Null if a unit
   * cannot be written, or if the title would end like a closing marker.
   */
  private headingLines(id: number, item: HeadingItem, keep: boolean): Line[] | null {
    const cached = this.headingCache.get(id);
    if (
      cached?.item.runs === item.runs && cached.item.level === item.level && cached.keep === keep
    ) {
      return cached.lines;
    }
    const b = this.blocks[id] as EditableHeading;
    const title = this.lines[b.titleLine];
    const same = this.isUnchanged(id, item.runs);
    let lines: Line[] | null;
    if (same && item.level === b.level && !keep) {
      lines = this.lines.slice(b.range.startLine, b.range.endLine + 1);
    } else {
      const text = same
        ? title.text.slice(marker(b.level).length).trimStart()
        : writeTitle(b.content, b.text, item.runs);
      const ownMarker = marker(item.level);
      lines = text === null || text.endsWith(" " + ownMarker) ? null : [
        ...this.lines.slice(b.range.startLine, b.titleLine),
        ...this.anchorLine(id, same && !keep, title.eol),
        { text: `${ownMarker} ${text}`, eol: title.eol },
      ];
    }
    this.headingCache.set(id, { item, keep, lines });
    return lines;
  }

  /**
   * A list item (BR-25, BR-19): its marker, then its text, rewritten with the word aligner if it
   * changed; continuation lines keep their place. Null if a unit cannot be written.
   */
  itemLines(id: number, runs: readonly Run[], marker: string): Line[] | null {
    const cached = this.itemCache.get(id);
    if (cached?.runs === runs && cached.marker === marker) return cached.lines;
    const b = this.blocks[id] as EditableItem;
    const base = this.lines.slice(b.range.startLine, b.range.endLine + 1);
    let lines: Line[] | null = base;
    const same = this.isUnchanged(id, runs);
    if (!same || marker !== b.marker) {
      const text = [
        { text: base[0].text.slice(b.marker.length), eol: base[0].eol },
        ...base.slice(1),
      ];
      const rewritten = same ? text : rewriteParagraph(text, b.content, runs, undefined);
      lines = rewritten === null || rewritten.length === 0 ? null : [
        { text: marker + withoutGuard(rewritten[0].text), eol: rewritten[0].eol },
        ...rewritten.slice(1),
      ];
    }
    this.itemCache.set(id, { runs, marker, lines });
    return lines;
  }

  /** REQ-064: whether the base list of an item has blank lines between its items; null if unknown. */
  spacing(id: number | null): boolean | null {
    return id === null ? null : this.lists.get(id)?.spaced ?? null;
  }

  /** BR-29: the anchor line of the loaded ID, unless the heading needs none. */
  private anchorLine(id: number, none: boolean, eol: string): Line[] {
    const keepId = this.headings.get(id)!.keepId;
    return none || keepId === null ? [] : [{ text: `[[${keepId}]]`, eol }];
  }

  /** BR-29: the metadata lines a heading anchor is written with; the self-check expects them. */
  headingMetadata(id: number, runs: readonly Run[], keep: boolean): string[] {
    const info = this.headings.get(id)!;
    const none = this.isUnchanged(id, runs) && !keep;
    return [...info.metadata, ...this.anchorLine(id, none, "").map((l) => l.text)];
  }

  /** The editable headings of the base, with what the style menu may do (REQ-057). */
  get editableHeadings(): ReadonlyMap<number, HeadingInfo> {
    return this.headings;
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

  baseLines(from: number, to: number): Line[] {
    return this.lines.slice(from, to + 1);
  }

  get blockCount(): number {
    return this.blocks.length;
  }

  baseBlock(id: number): TextBlock {
    return this.blocks[id] as TextBlock;
  }

  get lineEnd(): string {
    return this.eol;
  }

  /** An editable paragraph of the base. */
  isEditable(id: number): boolean {
    const b = this.blocks[id];
    return b?.kind === "paragraph" && b.content !== null;
  }

  /** An editable heading of the base (REQ-057). */
  isHeading(id: number): boolean {
    return this.headings.has(id);
  }

  /** A list item of the base (C-10). */
  isItem(id: number): boolean {
    return this.blocks[id]?.kind === "item";
  }

  /** A list separator line `//-` of the base (BR-25). */
  isSeparator(id: number): boolean {
    return this.separators.has(id);
  }

  private isUnchanged(id: number, runs: readonly Run[]): boolean {
    const cached = this.unchanged.get(id);
    if (cached?.runs === runs) return cached.same;
    const same = sameUnits(runs, (this.blocks[id] as TextBlock).content.runs);
    this.unchanged.set(id, { runs, same });
    return same;
  }
}

function hintOf(item: TextItem): number | null {
  return "paragraph" in item ? item.paragraph : "heading" in item ? item.heading : item.item;
}

/** Whether `runs` hold a unit: `toUnits(runs).length > 0`, without building the units (REQ-082). */
export function hasUnits(runs: readonly Run[]): boolean {
  return runs.some((r) => "atom" in r || /\S/.test(r.text));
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

/** A block of a list region, or an anchor next to it: its list kind if it is an item. */
interface Piece {
  list: ListKind | null;
  hint: number | null;
  lines: Line[];
}

/**
 * BR-25, REQ-064, REQ-066: a region with list items or separators, or one between touching blocks
 * of which one is an item. Each block is written on its own: a kept item or paragraph with the word
 * aligner, anything else canonically. Two items of one list stand apart by a blank line only if the
 * list is spaced; any other two blocks by one blank line, the region's own where it has one.
 */
class ListRegionWriter {
  private readonly base: Line[];
  private readonly eol: string;

  constructor(
    private readonly w: SourceWriter,
    private readonly plan: Plan,
    from: number,
    to: number,
    private readonly before: number,
    private readonly after: number,
    private readonly old: number[],
    private readonly items: RegionItem[],
  ) {
    this.base = w.baseLines(from, to);
    this.eol = w.lineEnd;
  }

  write(): Line[] | null {
    const pieces: Piece[] = [];
    for (const it of this.items) {
      const piece = this.piece(it);
      if (piece === null) return null;
      if (piece !== undefined) pieces.push(piece);
    }
    const atStart = this.before === -1;
    const atEnd = this.after === this.w.blockCount;
    const first = this.leadingBlanks();
    const last = this.trailingBlanks();
    const anchor = (id: number): Piece => ({
      list: this.plan.items.get(id)?.list ?? null,
      hint: id,
      lines: [],
    });
    if (pieces.length === 0) {
      return atStart || atEnd ? [] : this.gap(anchor(this.before), anchor(this.after), last);
    }
    // BR-17: two blocks that touch may be one structure for Asciidoctor, unless one is an item.
    if (this.base.length === 0 && !atStart && !atEnd) {
      if (!this.plan.items.has(this.before) && !this.plan.items.has(this.after)) return null;
    }
    const out: Line[] = [];
    if (atStart) out.push(...first);
    else out.push(...this.gap(anchor(this.before), pieces[0], first));
    pieces.forEach((p, i) => {
      if (i > 0) out.push(...this.gap(pieces[i - 1], p, []));
      out.push(...p.lines);
    });
    if (atEnd) out.push(...(this.base.length > first.length ? last : []));
    else out.push(...this.gap(pieces[pieces.length - 1], anchor(this.after), last));
    return out;
  }

  /** The written block of an item; undefined for an empty one (BR-18), null if it cannot be written. */
  private piece(it: RegionItem): Piece | null | undefined {
    if ("separator" in it) {
      return { list: null, hint: null, lines: [{ text: SEPARATOR, eol: this.eol }] };
    }
    if (!hasUnits(it.runs)) return undefined;
    const hint = hintOf(it);
    const kept = hint !== null && this.old.includes(hint);
    let lines: Line[] | null;
    if ("item" in it) {
      const marker = this.plan.markers.get(it)!;
      lines = kept && this.w.isItem(hint)
        ? this.w.itemLines(hint, it.runs, marker)
        : writeItem(marker, it.runs, this.eol);
      return lines === null ? null : { list: it.list, hint, lines };
    }
    lines = "heading" in it
      ? writeHeading(it.level, it.runs, this.eol)
      : kept && this.w.isEditable(hint)
      ? this.w.rewrite(hint, it.runs)
      : writeFresh(it.runs, this.eol);
    return lines === null ? null : { list: null, hint, lines };
  }

  private gap(a: Piece, b: Piece, blanks: Line[]): Line[] {
    if (a.list !== null && a.list === b.list) {
      // A list without a known spacing is compact, unless it joins two lists of the base: then the
      // blank line between them stays (REQ-066).
      const joined = a.hint !== null && b.hint !== null && this.w.isItem(a.hint) &&
        this.w.isItem(b.hint) && this.base.some((l) => l.text.trim() === "");
      const spaced = this.w.spacing(a.hint) ?? this.w.spacing(b.hint) ?? joined;
      return spaced ? [{ text: "", eol: this.eol }] : [];
    }
    return blanks.length > 0 ? blanks : [{ text: "", eol: this.eol }];
  }

  private leadingBlanks(): Line[] {
    let n = 0;
    while (n < this.base.length && this.base[n].text.trim() === "") n++;
    return this.base.slice(0, n);
  }

  private trailingBlanks(): Line[] {
    let n = this.base.length;
    while (n > 0 && this.base[n - 1].text.trim() === "") n--;
    return this.base.slice(n);
  }
}

/** A new list item (BR-25): its marker and its units, written canonically, on one line. */
function writeItem(marker: string, runs: readonly Run[], eol: string): Line[] | null {
  const parts: string[] = [];
  for (const unit of toUnits(runs)) {
    const written = writeUnit(unit);
    if (written === null) return null;
    parts.push(written);
  }
  return [{ text: marker + parts.join(" "), eol }];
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

/** A new heading (REQ-055): its marker and its units, written canonically, on one line. */
function writeHeading(level: number, runs: readonly Run[], eol: string): Line[] | null {
  const parts: string[] = [];
  for (const unit of toUnits(runs)) {
    const written = writeUnit(unit);
    if (written === null) return null;
    parts.push(written);
  }
  const own = marker(level);
  const text = parts.join(" ");
  return text.endsWith(" " + own) ? null : [{ text: `${own} ${text}`, eol }];
}

/**
 * The changed text of a heading: unchanged units keep their bytes (BR-19), new ones are written
 * canonically; null if a unit cannot be written.
 */
function writeTitle(content: Inline, text: string, runs: readonly Run[]): string | null {
  const newUnits = toUnits(runs);
  const typed = new Map(newUnits.map((u) => [unitKey(u), u]));
  const [plan] = mapWords([content.units.map((u) => unitKey(u.runs))], newUnits.map(unitKey));
  if (plan === "unchanged") return text;
  const parts: string[] = [];
  for (const p of plan) {
    const part = "kept" in p ? content.units[p.kept].raw : writeUnit(typed.get(p.typed)!);
    if (part === null) return null;
    parts.push(part);
  }
  return parts.join(" ");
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
