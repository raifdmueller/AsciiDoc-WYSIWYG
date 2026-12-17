/**
 * Editable headings (REQ-055 to REQ-057, BR-18, BR-24, BR-29): which headings the writer may edit,
 * which styles the style menu offers for them, and the lines a changed heading is written as.
 */
import type { Block } from "./document.ts";
import { type SectionId, sectionIds } from "./section-id.ts";

type Heading = Extract<Block, { kind: "heading" }>;

/**
 * What the style menu may do with a heading: everything; change its level only (an anchor line is
 * its only metadata, BR-29); or nothing (other metadata, REQ-057).
 */
export type HeadingStyle = "all" | "levels" | "none";

export interface HeadingInfo {
  readonly style: HeadingStyle;
  /** The metadata lines above the title line, as they are in the source. */
  readonly metadata: readonly string[];
  /**
   * The ID a text change must keep with an anchor line (BR-29): the derived ID; null if the heading
   * has an explicit ID or no ID at all.
   */
  readonly keepId: string | null;
}

/** The deepest level the style menu offers and the writer writes (`======`). */
export const MAX_LEVEL = 5;
/** A block anchor or an ID shorthand alone on a line. */
const ANCHOR_LINE = /^(\[\[[^\],\s]+\]\]|\[#[^\].,%\s\]]+\])$/;

/**
 * The editable headings of a document, by block id (REQ-057): one-line titles with `=` markers at
 * levels 1 to 5, without closing markers, whose text the inline reader reads and whose ID is
 * certain (VR-16). The document title and every other heading stay read-only.
 */
export function editableHeadings(
  source: string,
  blocks: readonly Block[],
  ids: ReadonlyMap<number, SectionId> = sectionIds(source, blocks),
): Map<number, HeadingInfo> {
  const result = new Map<number, HeadingInfo>();
  blocks.forEach((b, id) => {
    if (b.kind !== "heading" || !editable(source, b)) return;
    const sectionId = ids.get(id)!;
    if (!sectionId.certain) return;
    const metadata = metadataLines(source, b);
    const style: HeadingStyle = metadata.length === 0
      ? "all"
      : metadata.length === 1 && ANCHOR_LINE.test(metadata[0].trim())
      ? "levels"
      : "none";
    result.set(id, { style, metadata, keepId: sectionId.explicit ? null : sectionId.id });
  });
  return result;
}

/**
 * A one-line title with `=` markers at levels 1 to 5 (the classifier reads none deeper, and never
 * an empty one). A two-line title can start with `=` too (`==x` above `---`), so `atx` counts.
 */
function editable(source: string, b: Heading): boolean {
  if (b.level < 1 || b.content === null || !b.atx) return false;
  if (!titleLine(source, b).startsWith("=")) return false;
  return !b.text.endsWith(" " + marker(b.level));
}

/** The lines of a block, without line ends. */
function lines(source: string, b: Block): string[] {
  return source.slice(b.range.start, b.range.end).replace(/^\ufeff/, "").split(/\r?\n/);
}

export function titleLine(source: string, b: Heading): string {
  return lines(source, b)[b.titleLine - b.range.startLine];
}

export function metadataLines(source: string, b: Heading): string[] {
  return lines(source, b).slice(0, b.titleLine - b.range.startLine);
}

/** The marker of a heading at `level` (REQ-055: level 1 is `==`). */
export function marker(level: number): string {
  return "=".repeat(level + 1);
}
