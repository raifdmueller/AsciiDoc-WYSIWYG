/** Document Model types (arc42 chapter 5, glossary). Pure data, no DOM. */
import type { ImageAttributes } from "./image-macro.ts";
import type { Inline, Run } from "./inline.ts";
import type { CellStyle, HorizontalAlign, VerticalAlign } from "./table-lexer.ts";

/** Lines are counted from 0 and inclusive; offsets index the raw source, end exclusive, without the final line terminator. */
export interface SourceRange {
  startLine: number;
  endLine: number;
  start: number;
  end: number;
}

export type Block =
  | { kind: "header"; range: SourceRange; title: string | null }
  /**
   * A section title (C-07) with its metadata lines above it. `titleLine` is the title's line;
   * `atx` is false for a two-line title (C-07b); `content` is the title read by the inline reader.
   */
  | {
    kind: "heading";
    range: SourceRange;
    level: number;
    text: string;
    titleLine: number;
    atx: boolean;
    content: Inline | null;
  }
  /** `content` is null for a read-only paragraph (C-09: the inline reader refused it, or too large). */
  | { kind: "paragraph"; range: SourceRange; content: Inline | null; text: string }
  /**
   * An item of a simple list (C-10). `marker` is the marker with the whitespace after it; `content`
   * reads the text after it and the continuation lines, so its first line starts after `marker`.
   */
  | {
    kind: "item";
    range: SourceRange;
    list: ListKind;
    level: number;
    marker: string;
    content: Inline;
    text: string;
  }
  /**
   * An admonition paragraph (C-15). `label` is its kind word; `marker` is the label with its colon
   * and the whitespace after it, a managed piece (BR-31); `content` reads the text after it.
   */
  | {
    kind: "admonition";
    range: SourceRange;
    label: AdmonitionLabel;
    marker: string;
    content: Inline;
    text: string;
  }
  /**
   * C-11: the opening fence of a box (its metadata lines and delimiter) or its closing fence (the
   * delimiter); a managed piece (BR-31). Both fences of a box carry the same kind, delimiter, label,
   * title, ID and depth (1 is a box at the top level, ADR-010).
   */
  | {
    kind: "fence";
    range: SourceRange;
    side: "open" | "close";
    box: BoxKind;
    delimiter: string;
    label: AdmonitionLabel | null;
    title: string | null;
    id: string | null;
    depth: number;
  }
  /**
   * C-14: a code block, a listing (`----`) or literal (`....`) block with its metadata lines.
   * `delimiterLine` is the line of its opening delimiter; `text` the lines between its delimiters,
   * byte for byte without carriage returns; `language` the second positional attribute of a
   * `source` style (BR-40). Delimiters and metadata are managed pieces (BR-31).
   */
  | {
    kind: "code";
    range: SourceRange;
    delimiter: string;
    delimiterLine: number;
    literal: boolean;
    language: string | null;
    text: string;
  }
  /**
   * C-12: a simple table (BR-35) with its metadata lines. `delimiterLine` is the line of its
   * opening delimiter; `cols` the value of its `cols` attribute; `header` whether its first row is
   * a header row, explicit or implicit; `rows` its cells, row by row, all of the same length.
   * Delimiters and metadata are managed pieces (BR-31).
   */
  | {
    kind: "table";
    range: SourceRange;
    delimiter: string;
    delimiterLine: number;
    title: string | null;
    cols: string | null;
    header: boolean;
    rows: readonly (readonly TableCell[])[];
  }
  /**
   * C-13: a block image with its metadata lines. `macroLine` is the line of its macro; `target` and
   * `attributes` are read from it (VR-21); `title` is its block title as plain text, `titleLine`
   * that title's line (BR-39). Metadata and macro are managed pieces (BR-31).
   */
  | {
    kind: "image";
    range: SourceRange;
    macroLine: number;
    target: string;
    attributes: ImageAttributes;
    title: string | null;
    titleLine: number | null;
  }
  | { kind: "unsupported"; range: SourceRange }
  | { kind: "hidden"; range: SourceRange };

/** C-12: a cell of a simple table. */
export interface TableCell {
  /** Where its specifier starts, or its separator if it has none (BR-36). */
  readonly specStart: number;
  /** The source span of its text, without the whitespace around it (BR-36); empty for no text. */
  readonly start: number;
  readonly end: number;
  /** The text as Asciidoctor reads it: `\|` is `|`, lines joined by LF. */
  readonly text: string;
  /** The text read by the inline reader; null for a locked cell (BR-35). */
  readonly content: Inline | null;
  /** The alignment and style of the cell or its column; null where none is given. */
  readonly halign: HorizontalAlign | null;
  readonly valign: VerticalAlign | null;
  readonly style: CellStyle | null;
}

export type ListKind = "bulleted" | "numbered";

/** C-11: the kinds of editable boxes. */
export type BoxKind = "sidebar" | "example" | "admonition";

/** C-15: the labels of admonition paragraphs, in the order the style menu offers them. */
export const ADMONITION_LABELS = ["NOTE", "TIP", "IMPORTANT", "CAUTION", "WARNING"] as const;
export type AdmonitionLabel = typeof ADMONITION_LABELS[number];

/**
 * The reader's state at the first block of a region (SUC-07 self-check): whether the document
 * header was already looked for, whether the region lies in the intro of a part, and whether
 * Asciidoctor may still be inside a list there (C-10).
 */
export interface ReadContext {
  afterHeader: boolean;
  inPartIntro: boolean;
  inList: boolean;
  /** C-11: the boxes open at the region's first block, outermost first, as their opening fences. */
  boxes?: readonly OpenFence[];
  /** C-11: the region's first line directly follows a block's line that is no comment. */
  touching?: boolean;
}

export type OpenFence = Extract<Block, { kind: "fence" }>;

/** Reader port (ARCH-02): turns source into blocks with source ranges. Implemented by the classifier and the inline reader (ADR-008). */
export interface Reader {
  /** Reads a whole document, or with `context` a region of one that starts at a block. */
  read(source: string, context?: ReadContext): Block[];
  /** The state in which the reader reaches block `index` of `blocks`, read from `source`. */
  contextAt(source: string, blocks: readonly Block[], index: number): ReadContext;
}

/**
 * ADR-007, SUC-07: what the editor shows, in order. A fixed item is a read-only or hidden block of
 * the base; a paragraph, a heading or a list item carries the id of the block it came from (a hint,
 * or null) and its runs; a heading also its level (1 is `==`), a list item its list kind and level
 * (1 is the outermost). A separator is a list separator line `//-` that the editor added (BR-25).
 */
export type SequenceItem =
  | { fixed: number }
  | { paragraph: number | null; runs: readonly Run[] }
  | { heading: number | null; level: number; runs: readonly Run[] }
  | { item: number | null; list: ListKind; level: number; runs: readonly Run[] }
  | { separator: number | null }
  /** An admonition paragraph (C-15) with its label (BR-34). */
  | { admonition: number | null; label: AdmonitionLabel; runs: readonly Run[] }
  /** A fence of a box (C-11) with the box's kind and label (BR-33, BR-34); null for a new box. */
  | { fence: number | null; side: "open" | "close"; box: BoxKind; label: AdmonitionLabel | null }
  /** A code block (C-14) with its language and text (BR-40); null for a new one. */
  | { code: number | null; language: string | null; literal: boolean; text: string }
  /** A table (C-12) with the text of its cells (BR-36, BR-37); null for a new one. */
  | { table: number | null; rows: readonly TableRowItem[] }
  /**
   * A block image (C-13) with its target, description and title (BR-39); null for a new one. A
   * null description is none: Asciidoctor then uses the file name.
   */
  | { image: number | null; target: string; description: string | null; title: string | null };

/** C-12: a row of a table item; `row` is the index of the row in the base table, null for a new one. */
export interface TableRowItem {
  readonly row: number | null;
  readonly cells: readonly TableCellItem[];
}

/**
 * C-12: a cell of a table item; `col` is the index of its column in the base table, null for a new
 * one. `runs` is the cell's text; null keeps a locked cell's bytes (BR-35).
 */
export interface TableCellItem {
  readonly col: number | null;
  readonly runs: readonly Run[] | null;
}
/** An item the writer may change: a paragraph, a heading or a list item. */
export type TextItem = Exclude<
  SequenceItem,
  | { fixed: number }
  | { separator: number | null }
  | { fence: number | null }
  | {
    code: number | null;
  }
  | { table: number | null }
  | { image: number | null }
>;
export type FenceItem = Extract<SequenceItem, { fence: number | null }>;
export type CodeItem = Extract<SequenceItem, { code: number | null }>;
export type TableItem = Extract<SequenceItem, { table: number | null }>;
export type ImageItem = Extract<SequenceItem, { image: number | null }>;
/**
 * What lies between two anchors: text items, the separators the editor added, new fences, code
 * blocks and tables. A table of the base at its place is an anchor.
 */
export type RegionItem = Exclude<SequenceItem, { fixed: number }>;
export type ListItem = Extract<SequenceItem, { item: number | null }>;
export type AdmonitionItem = Extract<SequenceItem, { admonition: number | null }>;
export type FinalSequence = readonly SequenceItem[];
