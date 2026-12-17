/**
 * What the region writers need from the Source Writer (SUC-07): the base lines and blocks, and the
 * writers of single base blocks. The region writers depend on this interface, not on the class.
 */
import type { Block, ListItem, RegionItem, SequenceItem, TextItem } from "./document.ts";
import type { Inline, Run } from "./inline.ts";
import type { Line } from "./written-lines.ts";

export type HeadingItem = Extract<SequenceItem, { heading: number | null }>;
export type EditableParagraph = Extract<Block, { kind: "paragraph" }> & { content: Inline };
export type EditableHeading = Extract<Block, { kind: "heading" }> & { content: Inline };
export type EditableItem = Extract<Block, { kind: "item" }>;
/** A paragraph, a heading or a list item of the base that the writer may rewrite. */
export type TextBlock = EditableParagraph | EditableHeading | EditableItem;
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
  markers: Map<ListItem, string>;
  keep: ReadonlySet<number>;
}

export interface WriterBase {
  readonly lineEnd: string;
  readonly blockCount: number;
  baseLine(l: number): Line | undefined;
  baseLines(from: number, to: number): Line[];
  baseBlock(id: number): TextBlock;
  isEditable(id: number): boolean;
  isItem(id: number): boolean;
  rewrite(id: number, runs: readonly Run[]): Line[] | null;
  itemLines(id: number, runs: readonly Run[], marker: string): Line[] | null;
  spacing(id: number | null): boolean | null;
}

export function hintOf(item: TextItem): number | null {
  return "paragraph" in item ? item.paragraph : "heading" in item ? item.heading : item.item;
}
