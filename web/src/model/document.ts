/** Document Model types (arc42 chapter 5, glossary). Pure data, no DOM. */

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
  | { kind: "paragraph"; range: SourceRange; plain: boolean; text: string }
  | { kind: "unsupported"; range: SourceRange }
  | { kind: "hidden"; range: SourceRange };

/** Reader port (ARCH-02): turns source into blocks with source ranges. R0 implements it with the classifier. */
export interface Reader {
  read(source: string): Block[];
}
