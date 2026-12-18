/**
 * Line predicates of C-08, shared by the classifier and the serializer, so that the line guard of
 * VR-11 rule 3 protects against exactly what the classifier recognises (SPEC-12).
 */
import { P } from "./patterns.ts";

/** C-08: a line that makes its group unsupported. */
export function startsBlockSyntax(line: string): boolean {
  return /^\s/.test(line) || line.startsWith("//") || P.LIST.test(line) || P.DLIST.test(line) ||
    P.ADMONITION.test(line) || P.CALLOUT.test(line) || P.MACRO.test(line) || P.IMAGE.test(line) ||
    P.BREAK.test(line) ||
    P.CONT.test(line) ||
    P.SECTION.test(line) || P.ATTR.test(line) || P.META.test(line) || P.SETEXT.test(line) ||
    // REQ-133: Asciidoctor reads a group whose first line starts with "> " as a quote; any line
    // counts here, so that the line guard also protects a line that a join makes the first.
    P.QUOTE.test(line);
}

/** C-08: a line before which a group ends. */
export function endsGroup(line: string): boolean {
  return P.DELIM.test(line) || P.PREPROC.test(line) || P.INCLUDE.test(line);
}

/** C-01: a directive that a paragraph must not touch. */
export function isDirective(line: string | undefined): boolean {
  return line !== undefined && (P.PREPROC.test(line) || P.ENDIF.test(line) || P.INCLUDE.test(line));
}

/** VR-11 rule 3: a written paragraph line that would not stay a plain paragraph line. */
export function needsLineGuard(line: string): boolean {
  return startsBlockSyntax(line) || endsGroup(line) || isDirective(line);
}
