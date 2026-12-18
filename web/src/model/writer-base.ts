/**
 * What the region writers need from the Source Writer (SUC-07): the base lines and blocks, and the
 * writers of single base blocks. The region writers depend on this interface, not on the class.
 */
import type {
  AdmonitionItem,
  AdmonitionLabel,
  Block,
  CodeItem,
  FenceItem,
  ImageItem,
  ListItem,
  RegionItem,
  SequenceItem,
  TableItem,
} from "./document.ts";
import type { Inline, Run } from "./inline.ts";
import type { Line } from "./written-lines.ts";

export type HeadingItem = Extract<SequenceItem, { heading: number | null }>;
export type EditableParagraph = Extract<Block, { kind: "paragraph" }> & { content: Inline };
export type EditableHeading = Extract<Block, { kind: "heading" }> & { content: Inline };
export type EditableItem = Extract<Block, { kind: "item" }>;
export type EditableAdmonition = Extract<Block, { kind: "admonition" }>;
/** A paragraph, a heading, a list item or an admonition paragraph the writer may rewrite. */
export type TextBlock = EditableParagraph | EditableHeading | EditableItem | EditableAdmonition;
/** BR-25: the list separator line. */
export const SEPARATOR = "//-";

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
  /** C-15: the admonition paragraphs at their place, as the editor shows them. */
  admonitions: Map<number, AdmonitionItem>;
  /** C-11: the fences of the base at their place, with the kind the editor shows (BR-34). */
  fences: Map<number, FenceItem>;
  /** C-14: the code blocks of the base at their place, with the text the editor shows (BR-40). */
  codes: Map<number, CodeItem>;
  /** C-12: the tables of the base, with the cells the editor shows (BR-36). */
  tables: Map<number, TableItem>;
  /** C-13: the block images of the base at their place, as the editor shows them (BR-39). */
  images: Map<number, ImageItem>;
  markers: Map<ListItem, string>;
  keep: ReadonlySet<number>;
  /** BR-33: the delimiter every fence of the sequence is written with. */
  delimiters: Map<FenceItem, string>;
  /** BR-33: the fences of the boxes that are not written, as the editor emptied them. */
  dropped: ReadonlySet<FenceItem>;
}

export interface WriterBase {
  readonly lineEnd: string;
  readonly blockCount: number;
  baseLine(l: number): Line | undefined;
  baseLines(from: number, to: number): Line[];
  baseBlock(id: number): TextBlock;
  isEditable(id: number): boolean;
  isItem(id: number): boolean;
  isAdmonition(id: number): boolean;
  admonitionMarker(id: number | null, label: AdmonitionLabel): string;
  rewrite(id: number, runs: readonly Run[]): Line[] | null;
  markedLines(id: number, runs: readonly Run[], marker: string): Line[] | null;
  spacing(id: number | null): boolean | null;
  fenceLines(id: number | null, item: FenceItem, delimiter: string): Line[];
  codeLines(id: number | null, item: CodeItem): Line[] | null;
  tableLines(id: number | null, item: TableItem): Line[] | null;
  imageLines(id: number | null, item: ImageItem): Line[] | null;
}
