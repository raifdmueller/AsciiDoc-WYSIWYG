/** Document Model types (arc42 chapter 5, glossary). Pure data, no DOM. */
import type { Inline } from "./inline.ts";

/** Lines are counted from 0 and inclusive; offsets index the raw source, end exclusive, without the final line terminator. */
export interface SourceRange {
  startLine: number;
  endLine: number;
  start: number;
  end: number;
}

export type Block =
  | { kind: "header"; range: SourceRange; title: string | null }
  | { kind: "heading"; range: SourceRange; level: number; text: string }
  /** `content` is null for a read-only paragraph (C-09: the inline reader refused it, or too large). */
  | { kind: "paragraph"; range: SourceRange; content: Inline | null; text: string }
  | { kind: "unsupported"; range: SourceRange }
  | { kind: "hidden"; range: SourceRange };

/** Reader port (ARCH-02): turns source into blocks with source ranges. Implemented by the classifier and the inline reader (ADR-008). */
export interface Reader {
  read(source: string): Block[];
}
