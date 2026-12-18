/**
 * What the Editor View shows (REQ-001 to REQ-003, REQ-061), derived from the Document Model.
 * Every block has a place, hidden ones too, so that the editor document is the final sequence
 * (ADR-007). `id` is the block's id in the document that was read.
 */
import type { AdmonitionLabel, Block, BoxKind, ListKind, TableCell } from "./model/document.ts";
import { editableHeadings, type HeadingStyle } from "./model/headings.ts";
import type { Run } from "./model/inline.ts";
import type { CellStyle, HorizontalAlign, VerticalAlign } from "./model/table-lexer.ts";

/**
 * `attached`: a new paragraph cannot go directly before this block, because it starts right after
 * the block before it, without a blank line, or because it is the document header (REQ-051). A
 * fence and the first block in a box are never attached: a block may touch a fence (BR-33).
 */
export type ViewBlock =
  | { type: "title"; id: number; text: string; attached?: boolean }
  /** `runs` and `style` only for an editable heading (REQ-057). */
  | {
    type: "heading";
    id: number;
    level: number;
    text: string;
    attached?: boolean;
    runs?: readonly Run[];
    style?: HeadingStyle;
  }
  | { type: "paragraph"; id: number; runs: readonly Run[] }
  /** A list item (UC-05) of a simple list (C-10). */
  | {
    type: "item";
    id: number;
    list: ListKind;
    level: number;
    runs: readonly Run[];
    attached?: boolean;
  }
  /** An admonition paragraph (C-15): its label and its text (REQ-090). */
  | {
    type: "admonition";
    id: number;
    label: AdmonitionLabel;
    runs: readonly Run[];
    attached?: boolean;
  }
  /**
   * A fence of a box (C-11, REQ-090): the opening one shows the kind and the title; `named`: the box
   * has a title or an ID (BR-33).
   */
  | {
    type: "fence";
    id: number;
    side: "open" | "close";
    box: BoxKind;
    label: AdmonitionLabel | null;
    title: string | null;
    named: boolean;
  }
  /** A code block (C-14, REQ-114): its text, raw, and what the writer cannot change (BR-40). */
  | {
    type: "code";
    id: number;
    language: string | null;
    literal: boolean;
    delimiter: string;
    text: string;
    attached?: boolean;
  }
  /**
   * A simple table (C-12, REQ-098): its title, whether its first row is a header row, the share
   * of each column in its width (from `cols`; null for equal columns), and its cells.
   */
  | {
    type: "table";
    id: number;
    title: string | null;
    header: boolean;
    widths: readonly number[] | null;
    rows: readonly (readonly ViewCell[])[];
    attached?: boolean;
  }
  /**
   * A block image (C-13, REQ-103): its target as written, its description (null: none, the file
   * name stands in) and its title.
   */
  | {
    type: "image";
    id: number;
    target: string;
    description: string | null;
    title: string | null;
    attached?: boolean;
  }
  | { type: "readonly"; id: number; source: string; attached?: boolean }
  /**
   * `separator`: the list separator line `//-` (BR-25). `attached`: it touches the block before,
   * so a list before it stays open (REQ-132).
   */
  | { type: "hidden"; id: number; separator?: boolean; attached?: boolean };

/** A cell of a table (REQ-098): its text, null `runs` for a locked cell (BR-35), and its look. */
export interface ViewCell {
  runs: readonly Run[] | null;
  text: string;
  halign: HorizontalAlign | null;
  valign: VerticalAlign | null;
  style: CellStyle | null;
}

const viewCell = (c: TableCell): ViewCell => ({
  runs: c.content?.runs ?? null,
  text: c.text,
  halign: c.halign,
  valign: c.valign,
  style: c.style,
});

/**
 * REQ-098: each column's share of the table width from a `cols` list (VR-20): its width, a
 * percentage counted as a number, `~` and none as 1; null for a column count, which means equal
 * columns.
 */
export function columnWidths(cols: string | null): number[] | null {
  if (cols === null) return null;
  const value = cols.replaceAll(" ", "");
  if (/^\d+$/.test(value)) return null;
  const widths: number[] = [];
  for (const entry of value.split(value.includes(",") ? "," : ";")) {
    const m = entry.match(/^(?:(\d+)\*)?[<^>.]*(\d+)?/)!;
    for (let i = 0; i < (m[1] === undefined ? 1 : Number(m[1])); i++) {
      widths.push(Number(m[2] ?? 1));
    }
  }
  const total = widths.reduce((a, b) => a + b, 0);
  return total === 0 ? null : widths.map((w) => w / total);
}

export function toViewBlocks(source: string, blocks: Block[]): ViewBlock[] {
  const headings = editableHeadings(source, blocks);
  return blocks.map((b, id): ViewBlock => {
    const before = id > 0 ? blocks[id - 1] : undefined;
    const touching = before !== undefined && b.range.startLine === before.range.endLine + 1;
    const opens = before?.kind === "fence" && before.side === "open";
    const attached = b.kind === "header" || (touching && !opens) ? { attached: true } : {};
    switch (b.kind) {
      case "hidden":
        return source.slice(b.range.start, b.range.end).trimEnd() === "//-"
          ? { type: "hidden", id, separator: true, ...attached }
          : { type: "hidden", id, ...attached };
      case "item":
        return {
          type: "item",
          id,
          list: b.list,
          level: b.level,
          runs: b.content.runs,
          ...attached,
        };
      case "header":
        return b.title === null
          ? { type: "hidden", id }
          : { type: "title", id, text: b.title, ...attached };
      case "heading": {
        const info = headings.get(id);
        const editable = info === undefined || b.content === null
          ? {}
          : { runs: b.content.runs, style: info.style };
        return { type: "heading", id, level: b.level, text: b.text, ...attached, ...editable };
      }
      case "admonition":
        return { type: "admonition", id, label: b.label, runs: b.content.runs, ...attached };
      case "fence":
        return {
          type: "fence",
          id,
          side: b.side,
          box: b.box,
          label: b.label,
          title: b.title,
          named: b.title !== null || b.id !== null,
        };
      case "code": {
        const { language, literal, delimiter, text } = b;
        return { type: "code", id, language, literal, delimiter, text, ...attached };
      }
      case "table":
        return {
          type: "table",
          id,
          title: b.title,
          header: b.header,
          widths: columnWidths(b.cols),
          rows: b.rows.map((r) => r.map(viewCell)),
          ...attached,
        };
      case "image": {
        const { target, title } = b;
        const description = b.attributes.description;
        return { type: "image", id, target, description, title, ...attached };
      }
      case "paragraph":
        if (b.content !== null) return { type: "paragraph", id, runs: b.content.runs };
    }
    return { type: "readonly", id, source: source.slice(b.range.start, b.range.end), ...attached };
  });
}

/**
 * REQ-006 as R1 narrows it: every document body offers a place to type (REQ-051), so M-04 is
 * left for documents that show nothing but their title.
 */
export function showsOnlyTitle(view: ViewBlock[]): boolean {
  return shownBlocks(view).every((b) => b.type === "title");
}

/** What the writer sees: the blocks without the hidden ones. */
export function shownBlocks(view: ViewBlock[]): Exclude<ViewBlock, { type: "hidden" }>[] {
  return view.filter((b) => b.type !== "hidden") as Exclude<ViewBlock, { type: "hidden" }>[];
}
