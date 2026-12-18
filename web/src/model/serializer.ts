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
  CodeItem,
  FenceItem,
  FinalSequence,
  ImageItem,
  ListItem,
  OpenFence,
  RegionItem,
  SequenceItem,
  TableItem,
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
import { changedOpenFence, delimiterChar, freeDelimiter, newOpenFence } from "./fence-writer.ts";
import {
  closesCode,
  codeTextLines,
  NEW_CODE_DELIMITER,
  newStyleLine,
  withLanguage,
} from "./code-writer.ts";
import { newTable, writeTable } from "./table-writer.ts";
import { keptImageLines, newImageLines } from "./image-writer.ts";
import { join, type Line, toLines } from "./written-lines.ts";
import { guardLine, withoutGuard } from "./escapes.ts";
import { needsLineGuard } from "./block-syntax.ts";

export type { HeadingItem, Plan } from "./writer-base.ts";
export { hasUnits, sameUnits } from "./unit-writers.ts";

const BOM = "\ufeff";
/** D-R2-8: boxes nest at most two levels. */
const MAX_BOX_DEPTH = 2;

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

/** BR-33: the indices in `sequence` (the plan's) of the fences of boxes that are not written. */
export function unwrittenFences(plan: Plan, sequence: FinalSequence): Set<number> {
  return new Set(
    sequence.flatMap((item, i) => "fence" in item && plan.dropped.has(item) ? [i] : []),
  );
}

type ParagraphItem = Extract<SequenceItem, { paragraph: number | null }>;
type CodeBlock = Extract<Block, { kind: "code" }>;
type TableBlock = Extract<Block, { kind: "table" }>;
type ImageBlock = Extract<Block, { kind: "image" }>;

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
  /** C-11: the other fence of each fence of the base. */
  private readonly partner = new Map<number, number>();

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
        !this.isAdmonition(id) && !this.isSeparator(id) && !this.isFenceBlock(id) &&
        !this.isCode(id) && !this.isTable(id) && !this.isImage(id)
      ).length;
    this.pairFences();
    this.readLists();
  }

  /** C-11: the closing fence of every opening fence of the base, and back. */
  private pairFences(): void {
    const open: number[] = [];
    this.blocks.forEach((b, id) => {
      if (b.kind !== "fence") return;
      if (b.side === "open") open.push(id);
      else {
        const start = open.pop()!;
        this.partner.set(start, id).set(id, start);
      }
    });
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
      if (b.kind === "fence") return { fence: id, side: b.side, box: b.box, label: b.label };
      if (b.kind === "code") {
        return { code: id, language: b.language, literal: b.literal, text: b.text };
      }
      if (b.kind === "table") return tableItem(id, b);
      if (b.kind === "image") {
        return {
          image: id,
          target: b.target,
          description: b.attributes.description,
          title: b.title,
        };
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
      nextFixed[i] = "fixed" in item
        ? item.fixed
        : "fence" in item && item.fence !== null
        ? item.fence
        : "table" in item && item.table !== null
        ? item.table
        : nextFixed[i + 1];
    }
    const anchors: number[] = [];
    const regions: RegionItem[][] = [[]];
    const headings = new Map<number, HeadingItem>();
    const items = new Map<number, ListItem>();
    const admonitions = new Map<number, AdmonitionItem>();
    const fences = new Map<number, FenceItem>();
    const codes = new Map<number, CodeItem>();
    const tables = new Map<number, TableItem>();
    const images = new Map<number, ImageItem>();
    let last = -1;
    let fixed = 0;
    for (let i = 0; i < sequence.length; i++) {
      const item = sequence[i];
      let id: number;
      if ("fixed" in item) {
        id = item.fixed;
        if (
          this.isEditable(id) || this.isHeading(id) || this.isItem(id) ||
          this.isAdmonition(id) || this.isFenceBlock(id) || id <= last ||
          id >= this.blocks.length
        ) {
          return null;
        }
        // BR-40: a code block shown read-only stays as it is; like any code block it may go.
        if (!this.isSeparator(id) && !this.isCode(id) && !this.isTable(id) && !this.isImage(id)) {
          fixed++;
        }
      } else if ("fence" in item) {
        // BR-31: a fence of the base stays at its place; a new box's fences lie in a region.
        if (item.fence === null) {
          regions[regions.length - 1].push(item);
          continue;
        }
        id = item.fence;
        if (!this.isFence(id, item.side) || id <= last || id >= nextFixed[i + 1]) return null;
        fences.set(id, item);
      } else if ("code" in item) {
        // BR-40: a code block of the base stays at its place; a new one lies in a region.
        if (item.code === null) {
          regions[regions.length - 1].push(item);
          continue;
        }
        id = item.code;
        if (!this.isCode(id) || id <= last || id >= nextFixed[i + 1]) return null;
        codes.set(id, item);
      } else if ("table" in item) {
        // BR-36, REQ-101: a table of the base stays at its place or goes; a new one lies in a region.
        if (item.table === null) {
          regions[regions.length - 1].push(item);
          continue;
        }
        id = item.table;
        if (!this.isTable(id) || id <= last || id >= nextFixed[i + 1]) return null;
        tables.set(id, item);
      } else if ("image" in item) {
        // REQ-107: an image of the base stays at its place or goes; a new one lies in a region.
        if (item.image === null) {
          regions[regions.length - 1].push(item);
          continue;
        }
        id = item.image;
        if (!this.isImage(id) || id <= last || id >= nextFixed[i + 1]) return null;
        images.set(id, item);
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
    // REQ-096: a box of the base is kept or removed as a whole.
    for (const id of fences.keys()) if (!fences.has(this.partner.get(id)!)) return null;
    const boxes = this.boxes(sequence);
    if (boxes === null) return null;
    const keep = this.ids.check(sequence, headings);
    if (keep === null) return null;
    const markers = this.markers(sequence);
    const { delimiters, dropped } = boxes;
    return {
      anchors,
      regions,
      headings,
      items,
      admonitions,
      fences,
      codes,
      tables,
      images,
      markers,
      keep,
      delimiters,
      dropped,
    };
  }

  /**
   * C-11, BR-33, REQ-135: the boxes of a sequence; null if their fences do not pair up in order,
   * differ in kind or nest deeper than two levels. Each fence gets its delimiter: a kept box whose
   * delimiter character stays keeps its delimiter; any other box gets the shortest one that no box
   * around it and no kept box inside it uses, outer boxes first. `dropped`: the fences of the boxes
   * that are not written (`emptied`).
   */
  private boxes(
    sequence: FinalSequence,
  ): { delimiters: Map<FenceItem, string>; dropped: Set<FenceItem> } | null {
    interface Box {
      open: FenceItem;
      close: FenceItem | null;
      parent: Box | null;
      delimiter: string | null;
      empty: boolean;
    }
    const all: Box[] = [];
    const stack: Box[] = [];
    const dropped = new Set<FenceItem>();
    for (const item of sequence) {
      if (!("fence" in item)) {
        // BR-40: a code block is content, also an empty one.
        const content = "runs" in item
          ? hasUnits(item.runs)
          : "fixed" in item || "code" in item || "table" in item || "image" in item;
        if (content) { for (const b of stack) b.empty = false; }
        continue;
      }
      if (item.side === "open") {
        const box: Box = {
          open: item,
          close: null,
          parent: stack[stack.length - 1] ?? null,
          delimiter: null,
          empty: true,
        };
        if (stack.push(box) > MAX_BOX_DEPTH) return null;
        all.push(box);
        continue;
      }
      const box = stack.pop();
      if (box === undefined || box.open.box !== item.box || box.open.label !== item.label) {
        return null;
      }
      box.close = item;
      if (this.emptied(box.open, box.empty)) dropped.add(box.open).add(item);
      else if (box.parent !== null) box.parent.empty = false;
    }
    if (stack.length > 0) return null;
    // A kept box keeps its delimiter while its character stays.
    for (const box of all) {
      const id = box.open.fence;
      const b = id === null ? null : this.blocks[id] as OpenFence;
      if (b !== null && b.delimiter[0] === delimiterChar(box.open.box)) box.delimiter = b.delimiter;
    }
    const delimiters = new Map<FenceItem, string>();
    for (const box of all) {
      if (box.delimiter === null) {
        const char = delimiterChar(box.open.box);
        const taken = new Set<string>();
        for (let p = box.parent; p !== null; p = p.parent) taken.add(p.delimiter!);
        for (const other of all) {
          let p = other.parent;
          while (p !== null && p !== box) p = p.parent;
          if (p === box && other.delimiter !== null) taken.add(other.delimiter);
        }
        box.delimiter = freeDelimiter(char, taken);
      }
      delimiters.set(box.open, box.delimiter).set(box.close!, box.delimiter);
    }
    return { delimiters, dropped };
  }

  /**
   * BR-33: a box whose blocks are all empty is not written, unless it has a block title or an ID,
   * or it had no blocks in the base either.
   */
  private emptied(open: FenceItem, empty: boolean): boolean {
    if (!empty) return false;
    if (open.fence === null) return true;
    const b = this.blocks[open.fence] as OpenFence;
    return b.title === null && b.id === null && this.partner.get(open.fence)! > open.fence + 1;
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
      if (k < plan.anchors.length && this.isDropped(plan, plan.anchors[k])) {
        if (this.isFence(plan.anchors[k], "open") && !this.insideDropped(plan, k)) gap = out.length;
        continue;
      }
      if (k < plan.anchors.length) {
        const id = plan.anchors[k];
        const heading = plan.headings.get(id);
        const item = plan.items.get(id);
        const admonition = plan.admonitions.get(id);
        const fence = plan.fences.get(id);
        const code = plan.codes.get(id);
        const table = plan.tables.get(id);
        const image = plan.images.get(id);
        if (fence !== undefined) {
          push(this.fenceLines(id, fence, plan.delimiters.get(fence)!));
        } else if (code !== undefined) {
          const lines = this.codeLines(id, code);
          if (lines === null) return null;
          push(lines);
        } else if (table !== undefined) {
          const lines = this.tableLines(id, table);
          if (lines === null) return null;
          push(lines);
        } else if (image !== undefined) {
          const lines = this.imageLines(id, image);
          if (lines === null) return null;
          push(lines);
        } else if (heading !== undefined || item !== undefined || admonition !== undefined) {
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
    return this.isDropped(plan, before) && this.isFence(before, "open") ||
      this.isDropped(plan, after) && this.isFence(after, "close");
  }

  /** BR-33: anchor `id` is a fence of a box that is not written. */
  isDropped(plan: Plan, id: number): boolean {
    const fence = plan.fences.get(id);
    return fence !== undefined && plan.dropped.has(fence);
  }

  /**
   * BR-33, BR-34: the lines of a fence as `item` with `delimiter`; a kept fence of the same kind and
   * delimiter keeps its bytes. `id` null: a fence of a new box.
   */
  fenceLines(id: number | null, item: FenceItem, delimiter: string): Line[] {
    if (id === null) {
      return item.side === "open"
        ? newOpenFence(item.box, item.label, delimiter, this.eol)
        : [{ text: delimiter, eol: this.eol }];
    }
    const b = this.blocks[id] as OpenFence;
    const lines = this.lines.slice(b.range.startLine, b.range.endLine + 1);
    if (b.box === item.box && b.label === item.label && b.delimiter === delimiter) return lines;
    if (item.side === "open") return changedOpenFence(lines, item.box, item.label, delimiter);
    return [{ text: delimiter, eol: lines[lines.length - 1].eol }];
  }

  /** The source of a fence as written, as a reader's block range spans it (self-check). */
  fenceSource(id: number | null, item: FenceItem, delimiter: string): string {
    const text = join(this.fenceLines(id, item, delimiter));
    return text.replace(/\r?\n$/, "");
  }

  /**
   * BR-40, REQ-116: the lines of a code block as `item`; a kept block keeps its metadata and
   * delimiters, and its unchanged lines their bytes. `id` null: a new block. Null for a line that
   * would end the block, or for a language on a literal block.
   */
  codeLines(id: number | null, item: CodeItem): Line[] | null {
    if (item.literal && item.language !== null) return null;
    if (id === null) {
      if (item.literal || closesCode(item.text, NEW_CODE_DELIMITER)) return null;
      const delimiter = { text: NEW_CODE_DELIMITER, eol: this.eol };
      return [
        ...newStyleLine(item.language, this.eol),
        delimiter,
        ...codeTextLines(item.text, this.eol),
        delimiter,
      ];
    }
    const b = this.blocks[id] as CodeBlock;
    if (closesCode(item.text, b.delimiter) || item.literal !== b.literal) return null;
    const { startLine, endLine } = b.range;
    if (item.text === b.text && item.language === b.language) {
      return this.lines.slice(startLine, endLine + 1);
    }
    const meta = this.lines.slice(startLine, b.delimiterLine);
    return [
      ...(item.language === b.language ? meta : withLanguage(meta, item.language, this.eol)),
      this.lines[b.delimiterLine],
      ...codeTextLines(item.text, this.eol, this.lines.slice(b.delimiterLine + 1, endLine)),
      this.lines[endLine],
    ];
  }

  /** The source of a code block as written, as a reader's block range spans it (self-check). */
  codeSource(id: number | null, item: CodeItem): string | null {
    const lines = this.codeLines(id, item);
    return lines === null ? null : join(lines).replace(/\r?\n$/, "");
  }

  /**
   * BR-36, BR-37: the lines of a table of the base with the rows and cells of `item`; `id` null: a
   * new table (REQ-101).
   */
  tableLines(id: number | null, item: TableItem): Line[] | null {
    if (id === null) {
      const written = newTable(item, this.eol);
      return written === null ? null : toLines(written).map((l) => ({ ...l, eol: this.eol }));
    }
    const b = this.blocks[id] as TableBlock;
    const { startLine, endLine } = b.range;
    const kept = this.lines.slice(startLine, endLine + 1);
    const written = writeTable(this.source, b, item);
    if (written === null) return null;
    if (written === this.source.slice(b.range.start, b.range.end)) return kept;
    // The last line gets its line end where the lines are put together (BR-13).
    return toLines(written);
  }

  /**
   * C-12: whether a table of the base has a header row; the editor keeps it (D-R2-11). A new
   * table has one (D-R2-3).
   */
  tableHeader(id: number | null): boolean {
    return id === null || (this.blocks[id] as TableBlock).header;
  }

  /** The source of a table as written, as a reader's block range spans it (self-check). */
  tableSource(id: number | null, item: TableItem): string | null {
    if (id === null) return newTable(item, this.eol);
    const b = this.blocks[id] as TableBlock;
    return writeTable(this.source, b, item);
  }

  /**
   * BR-39: the lines of a block image as `item`; a kept image keeps its bytes but for a changed
   * description or title. `id` null: a new image. Null if a value cannot be written (M-33).
   */
  imageLines(id: number | null, item: ImageItem): Line[] | null {
    if (id === null) return newImageLines(item, this.eol);
    const b = this.blocks[id] as ImageBlock;
    return keptImageLines(b, this.lines.slice(b.range.startLine, b.range.endLine + 1), item);
  }

  /** The source of a block image as written, as a reader's block range spans it (self-check). */
  imageSource(id: number | null, item: ImageItem): string | null {
    const lines = this.imageLines(id, item);
    return lines === null ? null : join(lines).replace(/\r?\n$/, "");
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
      old.some((id) =>
        this.isItem(id) || this.isSeparator(id) || this.isAdmonition(id) ||
        this.isFenceBlock(id) || this.isCode(id) || this.isTable(id) || this.isImage(id)
      ) ||
      items.some((it) =>
        "item" in it || "separator" in it || "admonition" in it || "fence" in it ||
        "code" in it || "table" in it || "image" in it
      ) ||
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

  /** C-12: a simple table. */
  isTable(id: number): boolean {
    return this.blocks[id]?.kind === "table";
  }

  /** C-13: a block image. */
  isImage(id: number): boolean {
    return this.blocks[id]?.kind === "image";
  }

  /** C-14: a code block. */
  isCode(id: number): boolean {
    return this.blocks[id]?.kind === "code";
  }

  /** C-11: a fence of a box. */
  isFenceBlock(id: number): boolean {
    return this.blocks[id]?.kind === "fence";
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

/** C-12: a table of the base as the editor first shows it. */
function tableItem(id: number, b: TableBlock): TableItem {
  return {
    table: id,
    rows: b.rows.map((r, row) => ({
      row,
      cells: r.map((c, col) => ({ col, runs: c.content?.runs ?? null })),
    })),
  };
}
