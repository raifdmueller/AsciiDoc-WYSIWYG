/**
 * Serializer (SUC-07 "writing back", ADR-003, ADR-007, ADR-008): turns the editor's final sequence
 * back into source. Read-only and hidden blocks, and unchanged paragraphs in source order, are
 * anchors that keep their bytes; the lines between two anchors form a region. A region with the old
 * paragraphs in the old order is rewritten paragraph by paragraph with R0's word aligner (BR-05,
 * BR-19); any other region is aligned as one token stream with break tokens (BR-16). Empty
 * paragraphs are not written (BR-09, BR-18); line endings, BOM and final newline follow BR-13.
 */
import type {
  AdmonitionItem,
  AdmonitionLabel,
  Block,
  FinalSequence,
  ListItem,
  OpenFence,
  RegionItem,
  SequenceItem,
  TextItem,
} from "./document.ts";
import { type Run } from "./inline.ts";
import { editableHeadings, type HeadingInfo, marker } from "./headings.ts";
import { KeptIds } from "./kept-ids.ts";
import { ListRegionWriter } from "./list-region-writer.ts";
import { RegionWriter } from "./region-writer.ts";
import {
  guardTitleLine,
  hasUnits,
  removeParagraph,
  rewriteParagraph,
  sameUnits,
  writeTitle,
} from "./unit-writers.ts";
import {
  type EditableAdmonition,
  type EditableHeading,
  type EditableItem,
  type EditableParagraph,
  type HeadingItem,
  type Plan,
  SEPARATOR,
  type TextBlock,
  type WriterBase,
} from "./writer-base.ts";
import { keyOf } from "./sequence-kinds.ts";
import { join, type Line, toLines } from "./written-lines.ts";
import { guardLine, withoutGuard } from "./escapes.ts";
import { needsLineGuard } from "./block-syntax.ts";

export type { HeadingItem, Plan } from "./writer-base.ts";
export { hasUnits, sameUnits } from "./unit-writers.ts";

const BOM = "\ufeff";

/**
 * BR-33 like BR-09: a box that is not written takes the blank line after it along; before a fence
 * or at the end of the document, which stand without a blank line, the blank line before it.
 * `gap` is where the box stood in `out`.
 */
function removeGap(out: Line[], gap: number, nextIsEdge: boolean): void {
  const isBlank = (i: number) => i >= 0 && i < out.length && out[i].text.trim() === "";
  if (isBlank(gap)) out.splice(gap, 1);
  else if (nextIsEdge && gap === out.length && isBlank(gap - 1)) out.splice(gap - 1, 1);
}

/** The edited source, or null if an edited unit cannot be written so that it reads back (REQ-075). */
export function writeBack(
  source: string,
  blocks: readonly Block[],
  edits: ReadonlyMap<number, readonly Run[]>,
): string | null {
  return new SourceWriter(source, blocks).write(edits);
}

type ParagraphItem = Extract<SequenceItem, { paragraph: number | null }>;

/**
 * Writes final sequences into one base source (REQ-082): the base is split into lines once, and
 * each paragraph's rewrite is kept until its runs change.
 */
export class SourceWriter implements WriterBase {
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
  private readonly markedCache = new Map<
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
        !this.isEditable(id) && !this.isHeading(id) && !this.isItem(id) &&
        !this.isAdmonition(id) && !this.isSeparator(id)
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
      if (b.kind === "admonition") return { admonition: id, label: b.label, runs: b.content.runs };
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
    const admonitions = new Map<number, AdmonitionItem>();
    let last = -1;
    let fixed = 0;
    for (let i = 0; i < sequence.length; i++) {
      const item = sequence[i];
      let id: number;
      if ("fixed" in item) {
        id = item.fixed;
        if (
          this.isEditable(id) || this.isHeading(id) || this.isItem(id) ||
          this.isAdmonition(id) || id <= last ||
          id >= this.blocks.length
        ) {
          return null;
        }
        if (!this.isSeparator(id)) fixed++;
      } else if ("separator" in item) {
        regions[regions.length - 1].push(item);
        continue;
      } else {
        const hint = keyOf(item);
        const inPlace = hint !== null && hint > last && hint < nextFixed[i + 1];
        const anchor = inPlace &&
          ("paragraph" in item
            ? this.isEditable(hint) && this.isUnchanged(hint, item.runs)
            : "heading" in item
            ? this.isHeading(hint) && hasUnits(item.runs)
            : "item" in item
            ? this.isItem(hint) && hasUnits(item.runs)
            : this.isAdmonition(hint) && hasUnits(item.runs));
        if (!anchor) {
          regions[regions.length - 1].push(item);
          continue;
        }
        id = hint;
        if ("heading" in item) headings.set(id, item);
        if ("item" in item) items.set(id, item);
        if ("admonition" in item) admonitions.set(id, item);
      }
      last = id;
      anchors.push(last);
      regions.push([]);
    }
    if (fixed !== this.fixedCount) return null;
    const keep = this.ids.check(sequence, headings);
    if (keep === null) return null;
    const markers = this.markers(sequence);
    const dropped = this.droppedBoxes(anchors, regions);
    return { anchors, regions, headings, items, admonitions, markers, keep, dropped };
  }

  /**
   * BR-33: the fences of the boxes that are not written: boxes that had blocks in the base, whose
   * blocks are all empty in the editor or boxes not written themselves, and that have no block
   * title and no ID. Fences are fixed blocks, so both fences of every box are anchors, in order.
   */
  private droppedBoxes(anchors: readonly number[], regions: readonly RegionItem[][]): Set<number> {
    const dropped = new Set<number>();
    const open: number[] = [];
    anchors.forEach((id, k) => {
      if (this.isFence(id, "open")) open.push(k);
      if (!this.isFence(id, "close")) return;
      const a = open.pop()!;
      const fence = this.blocks[anchors[a]] as OpenFence;
      const empty = fence.title === null && fence.id === null && id > anchors[a] + 1 &&
        anchors.slice(a + 1, k).every((inner) => dropped.has(inner)) &&
        regions.slice(a + 1, k + 1).every((items) =>
          items.every((it) => !("runs" in it) || !hasUnits(it.runs))
        );
      if (empty) dropped.add(anchors[a]).add(id);
    });
    return dropped;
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
    // BR-33: where a box that is not written stood; its blank line goes with it once the region
    // after it is written.
    let gap: number | null = null;
    // The last base line may lack a line end (BR-13); a line that gets a successor needs one.
    const push = (lines: readonly Line[]) => {
      for (const l of lines) {
        const last = out.length - 1;
        if (last >= 0 && out[last].eol === "") out[last] = { text: out[last].text, eol: this.eol };
        out.push(l);
      }
    };
    for (let k = Math.max(0, from); k <= to; k++) {
      if (k > from && !this.insideDropped(plan, k)) {
        const region = this.region(plan, k);
        if (region === null) return null;
        push(region);
        if (gap !== null) {
          const nextIsEdge = k === plan.anchors.length || this.isFence(plan.anchors[k], "close");
          removeGap(out, gap, nextIsEdge);
          gap = null;
        }
      }
      if (k < plan.anchors.length && plan.dropped.has(plan.anchors[k])) {
        if (this.isFence(plan.anchors[k], "open") && !this.insideDropped(plan, k)) gap = out.length;
        continue;
      }
      if (k < plan.anchors.length) {
        const id = plan.anchors[k];
        const heading = plan.headings.get(id);
        const item = plan.items.get(id);
        const admonition = plan.admonitions.get(id);
        if (heading !== undefined || item !== undefined || admonition !== undefined) {
          const lines = heading !== undefined
            ? this.headingLines(id, heading, plan.keep.has(id))
            : item !== undefined
            ? this.markedLines(id, item.runs, plan.markers.get(item)!)
            : this.markedLines(
              id,
              admonition!.runs,
              this.admonitionMarker(id, admonition!.label),
            );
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

  /** BR-33: whether region k lies inside a box that is not written. */
  private insideDropped(plan: Plan, k: number): boolean {
    const before = k === 0 ? -1 : plan.anchors[k - 1];
    const after = k === plan.anchors.length ? -1 : plan.anchors[k];
    return plan.dropped.has(before) && this.isFence(before, "open") ||
      plan.dropped.has(after) && this.isFence(after, "close");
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
    // BR-33: inside a box, its fences stand where the document starts and ends: no blank line
    // next to a fence, and the first and last block may touch it.
    const start = before === -1 || this.isFence(before, "open");
    const atEnd = after === this.blocks.length || this.isFence(after, "close");
    if (
      old.some((id) => this.isItem(id) || this.isSeparator(id) || this.isAdmonition(id)) ||
      items.some((it) => "item" in it || "separator" in it || "admonition" in it) ||
      touching && (plan.items.has(before) || plan.items.has(after))
    ) {
      return new ListRegionWriter(this, plan, from, to, before, after, old, items, start, atEnd)
        .write();
    }
    const paragraphs = items.every((it, i) =>
      "paragraph" in it && it.paragraph === old[i] && this.isEditable(old[i])
    );
    if (items.length === old.length && paragraphs) {
      return this.paragraphByParagraph(from, to, items as ParagraphItem[], atEnd);
    }
    const texts = items as TextItem[];
    const blockwise = texts.some((it) => "heading" in it) || old.some((id) => this.isHeading(id));
    return new RegionWriter(this, from, to, old, texts, !start, !atEnd, blockwise).write();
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
   * A base paragraph, list item or admonition paragraph written with `marker` before its text
   * (BR-19, BR-25, BR-34): the text is rewritten with the word aligner if it changed; continuation
   * lines keep their place. A paragraph has the empty marker. Null if a unit cannot be written.
   */
  markedLines(id: number, runs: readonly Run[], marker: string): Line[] | null {
    const b = this.blocks[id] as EditableParagraph | EditableItem | EditableAdmonition;
    const own = b.kind === "paragraph" ? "" : b.marker;
    if (own === "" && marker === "") return this.rewrite(id, runs);
    const cached = this.markedCache.get(id);
    if (cached?.runs === runs && cached.marker === marker) return cached.lines;
    const base = this.lines.slice(b.range.startLine, b.range.endLine + 1);
    let lines: Line[] | null = base;
    const same = this.isUnchanged(id, runs);
    if (!same || marker !== own) {
      const text = [
        { text: base[0].text.slice(own.length), eol: base[0].eol },
        ...base.slice(1),
      ];
      const rewritten = same ? text : rewriteParagraph(text, b.content, runs, undefined);
      lines = rewritten === null || rewritten.length === 0 ? null : [
        { text: marker + withoutGuard(rewritten[0].text), eol: rewritten[0].eol },
        ...rewritten.slice(1),
      ];
      // BR-34: text that loses its label starts a line, so it gets the line guards a paragraph has.
      if (lines !== null && marker === "") {
        if (needsLineGuard(lines[0].text)) {
          lines[0] = { text: guardLine(lines[0].text), eol: lines[0].eol };
        }
        guardTitleLine(lines, this.lines[b.range.endLine + 1]?.text);
      }
    }
    this.markedCache.set(id, { runs, marker, lines });
    return lines;
  }

  /** BR-34: the marker of an admonition paragraph; a kept one changes only its label. */
  admonitionMarker(id: number | null, label: AdmonitionLabel): string {
    const b = id === null ? undefined : this.blocks[id];
    return b?.kind === "admonition" ? label + b.marker.slice(b.label.length) : `${label}: `;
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

  /** C-11: an opening or closing fence of a box. */
  isFence(id: number, side: "open" | "close"): boolean {
    const b = this.blocks[id];
    return b?.kind === "fence" && b.side === side;
  }

  /** An admonition paragraph of the base (C-15). */
  isAdmonition(id: number): boolean {
    return this.blocks[id]?.kind === "admonition";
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
