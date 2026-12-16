/** What the Editor View shows (REQ-001 to REQ-003), derived from the Document Model. */
import type { Block } from "./model/document.ts";

export type ViewBlock =
  | { type: "title"; text: string }
  | { type: "heading"; level: number; text: string }
  | { type: "paragraph"; id: number; text: string }
  | { type: "readonly"; id: number; source: string };

export function toViewBlocks(source: string, blocks: Block[]): ViewBlock[] {
  const view: ViewBlock[] = [];
  blocks.forEach((b, id) => {
    switch (b.kind) {
      case "hidden":
        return;
      case "header":
        if (b.title !== null) view.push({ type: "title", text: b.title });
        return;
      case "heading":
        view.push({ type: "heading", level: b.level, text: b.text });
        return;
      case "paragraph":
        if (b.plain) {
          view.push({ type: "paragraph", id, text: b.text });
          return;
        }
    }
    view.push({ type: "readonly", id, source: source.slice(b.range.start, b.range.end) });
  });
  return view;
}

export function hasEditableParagraph(view: ViewBlock[]): boolean {
  return view.some((b) => b.type === "paragraph");
}
