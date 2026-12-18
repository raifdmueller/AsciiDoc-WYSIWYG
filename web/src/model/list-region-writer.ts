/** BR-25, REQ-064, REQ-066: the writer of a region with list items or list separators. */
import type { ListKind, RegionItem } from "./document.ts";
import { hasUnits, writeFresh, writeHeading, writeItem } from "./unit-writers.ts";
import { type Plan, SEPARATOR, type WriterBase } from "./writer-base.ts";
import { keyOf } from "./sequence-kinds.ts";
import type { Line } from "./written-lines.ts";

/**
 * A block of a list region, or an anchor next to it: its list kind if it is an item, its side if
 * it is a fence.
 */
interface Piece {
  list: ListKind | null;
  hint: number | null;
  lines: Line[];
  fence?: "open" | "close";
}

/**
 * BR-25, REQ-064, REQ-066: a region with list items or separators, or one between touching blocks
 * of which one is an item. Each block is written on its own: a kept item or paragraph with the word
 * aligner, anything else canonically. Two items of one list stand apart by a blank line only if the
 * list is spaced; any other two blocks by one blank line, the region's own where it has one. A new
 * box's fences touch the blocks inside the box (BR-33).
 */
export class ListRegionWriter {
  private readonly base: Line[];
  private readonly eol: string;

  constructor(
    private readonly w: WriterBase,
    private readonly plan: Plan,
    from: number,
    to: number,
    private readonly before: number,
    private readonly after: number,
    private readonly old: number[],
    private readonly items: RegionItem[],
    /** BR-33: the region starts at the document's start or a box's opening fence. */
    private readonly atStart: boolean,
    /** BR-33: the region ends at the document's end or a box's closing fence. */
    private readonly atEnd: boolean,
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
    const { atStart, atEnd } = this;
    const first = this.leadingBlanks();
    const last = this.trailingBlanks();
    const anchor = (id: number): Piece => ({
      list: this.plan.items.get(id)?.list ?? null,
      hint: id,
      lines: [],
      fence: this.plan.fences.get(id)?.side,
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
    // BR-33: a new box's fence; one of an emptied box is not written.
    if ("fence" in it) {
      if (this.plan.dropped.has(it)) return undefined;
      const lines = this.w.fenceLines(null, it, this.plan.delimiters.get(it)!);
      return { list: null, hint: null, lines, fence: it.side };
    }
    // BR-40: a new code block, also an empty one.
    if ("code" in it) {
      const lines = this.w.codeLines(null, it);
      return lines === null ? null : { list: null, hint: null, lines };
    }
    // BR-39: a new block image.
    if ("image" in it) {
      const lines = this.w.imageLines(null, it);
      return lines === null ? null : { list: null, hint: null, lines };
    }
    // REQ-101: a new table.
    if ("table" in it) {
      const lines = this.w.tableLines(null, it);
      return lines === null ? null : { list: null, hint: null, lines };
    }
    if (!hasUnits(it.runs)) return undefined;
    const hint = keyOf(it);
    const kept = hint !== null && this.old.includes(hint);
    let lines: Line[] | null;
    // BR-19, BR-34: a kept text block keeps its text bytes and its lines, also when it gains or
    // loses a marker or a label.
    const text = kept &&
      (this.w.isEditable(hint) || this.w.isAdmonition(hint) || this.w.isItem(hint));
    if ("item" in it) {
      const marker = this.plan.markers.get(it)!;
      lines = text
        ? this.w.markedLines(hint!, it.runs, marker)
        : writeItem(marker, it.runs, this.eol);
      return lines === null ? null : { list: it.list, hint, lines };
    }
    if ("admonition" in it) {
      const marker = this.w.admonitionMarker(kept ? hint : null, it.label);
      lines = text
        ? this.w.markedLines(hint!, it.runs, marker)
        : writeItem(marker, it.runs, this.eol);
      return lines === null ? null : { list: null, hint, lines };
    }
    lines = "heading" in it
      ? writeHeading(it.level, it.runs, this.eol)
      : text
      ? this.w.markedLines(hint!, it.runs, "")
      : writeFresh(it.runs, this.eol);
    return lines === null ? null : { list: null, hint, lines };
  }

  private gap(a: Piece, b: Piece, blanks: Line[]): Line[] {
    // BR-33: no blank line after an opening fence or before a closing one.
    if (a.fence === "open" || b.fence === "close") return [];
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
