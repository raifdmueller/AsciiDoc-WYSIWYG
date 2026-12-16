/**
 * Escape forms of VR-11 (ADR-003, passthrough per word) and their decoding (SPEC-03).
 *
 * Grammar of an escaped word:  [ "{empty}" ] { plain | "++" part "++" | "{plus}" }
 * where a part contains neither "+" nor whitespace. "{empty}" counts only at the start of a line.
 */
import { P } from "./patterns.ts";

/** Markup characters: those of P-INLINE plus `::`, `;;` and any `scheme:` before a non-blank. */
const MARKUP = new RegExp(`${P.INLINE.source}|::|;;|\\b[a-z][a-z0-9+.-]*:\\S`, "i");

const ESCAPE = /\+\+([^+\s]+)\+\+|\{plus\}/g;
const LINE_START = "{empty}";

/** VR-11 rules 1 and 2. Rule 3, the line guard, is applied per line by the serializer. */
export function encodeWord(word: string): string {
  if (!MARKUP.test(word)) return word;
  return word.split("+").map((part) => MARKUP.test(part) ? `++${part}++` : part).join("{plus}");
}

/** Prefixes a line with `{empty}` (VR-11 rule 3). */
export function guardLine(line: string): string {
  return LINE_START + line;
}

/** Display text of a source token; one pass, so a protected `{plus}` stays as typed. */
export function decodeToken(token: string, atLineStart: boolean): string {
  const rest = atLineStart && token.startsWith(LINE_START) ? token.slice(LINE_START.length) : token;
  return rest.replace(ESCAPE, (_m, part: string | undefined) => part ?? "+");
}

/** Display text of a source line (SUC-05). */
export function decodeLine(line: string): string {
  return line.split(/([ \t]+)/).map((t, i) => i % 2 === 1 ? t : decodeToken(t, i === 0)).join("");
}

/** VR-10: escape forms become a neutral `x` before the inline-markup test; a leading `{empty}` goes. */
export function neutralise(line: string): string {
  const rest = line.startsWith(LINE_START) ? line.slice(LINE_START.length) : line;
  return rest.replace(ESCAPE, "x");
}

/** Removes the line guard from the first token of a line, so the token can move. */
export function withoutGuard(token: string): string {
  return token.startsWith(LINE_START) ? token.slice(LINE_START.length) : token;
}
