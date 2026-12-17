/**
 * What the Editor View shows (REQ-001 to REQ-003, REQ-061), derived from the Document Model.
 * Every block has a place, hidden ones too, so that the editor document is the final sequence
 * (ADR-007). `id` is the block's id in the document that was read.
 */
import type { AdmonitionLabel, Block, BoxKind, ListKind } from "./model/document.ts";
import { editableHeadings, type HeadingStyle } from "./model/headings.ts";
import type { Run } from "./model/inline.ts";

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
  | { type: "readonly"; id: number; source: string; attached?: boolean }
  /** `separator`: the list separator line `//-` (BR-25). */
  | { type: "hidden"; id: number; separator?: boolean };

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
          ? { type: "hidden", id, separator: true }
          : { type: "hidden", id };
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
