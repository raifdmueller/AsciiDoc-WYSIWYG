/**
 * Frozen copy of R0's serializer (round-trip-r1.feature: Text-only edits are byte-identical to R0).
 * Reference only: R1 must write text-only edits of R0's plain paragraphs exactly like this.
 *
 * Serializer (SUC-05 "writing back", ADR-003): turns edited paragraph texts back into source.
 * Unedited lines keep their bytes (BR-01 to BR-03); edited paragraphs follow BR-05 and VR-11;
 * emptied paragraphs follow BR-09; line endings, BOM and final newline follow BR-13.
 */
import { needsLineGuard } from "../src/model/block-syntax.ts";
import {
  decodeToken,
  encodeWord,
  guardLine,
  neutralise,
  withoutGuard,
} from "../src/model/escapes.ts";
import { type LinePlan, mapWords } from "../src/model/line-mapping.ts";
import { P, setextLevel } from "../src/model/patterns.ts";

/** R0's paragraph block: plain means R0 could edit it. */
export interface R0Paragraph {
  range: { startLine: number; endLine: number };
  plain: boolean;
}

/** R0's rule C-09: a paragraph is plain if no line holds inline markup or a hard line break. */
export function isR0Plain(lines: readonly string[]): boolean {
  return !lines.some((l) => P.INLINE.test(neutralise(l)) || P.HARDBREAK.test(l));
}

interface Line {
  text: string;
  eol: string;
}

const BOM = "\ufeff";
const SPACE = /[ \t]+/;

export function writeBackR0(
  source: string,
  blocks: readonly (R0Paragraph | null)[],
  edits: ReadonlyMap<number, string>,
): string {
  if (edits.size === 0) return source;
  const bom = source.startsWith(BOM) ? BOM : "";
  const lines = toLines(source.slice(bom.length));
  const finalNewline = lines.length === 0 || lines[lines.length - 1].eol !== "";
  const paragraphs = [...edits]
    .map(([id, text]) => ({ block: blocks[id], text }))
    .filter((p): p is { block: R0Paragraph; text: string } => p.block?.plain === true)
    .sort((x, y) => y.block.range.startLine - x.block.range.startLine);
  for (const { block, text } of paragraphs) {
    const { startLine, endLine } = block.range;
    const after = lines[endLine + 1]?.text;
    const written = rewriteParagraph(lines.slice(startLine, endLine + 1), text, after);
    if (written.length > 0) lines.splice(startLine, endLine - startLine + 1, ...written);
    else removeParagraph(lines, startLine, endLine);
  }
  if (!finalNewline && lines.length > 0) lines[lines.length - 1].eol = "";
  return bom + lines.map((l) => l.text + l.eol).join("");
}

function toLines(body: string): Line[] {
  const parts = body.split("\n");
  const lines = parts.map((part, i) => {
    if (i === parts.length - 1) return { text: part, eol: "" };
    return part.endsWith("\r")
      ? { text: part.slice(0, -1), eol: "\r\n" }
      : { text: part, eol: "\n" };
  });
  if (lines.length > 0 && lines[lines.length - 1].text === "") lines.pop();
  return lines;
}

/** BR-05 and VR-11 for one paragraph; an empty result means every word was deleted. */
function rewriteParagraph(old: Line[], text: string, after: string | undefined): Line[] {
  const tokens = old.map((l) => wordTokens(l.text));
  const plans = mapWords(
    tokens.map((line) => line.map((t) => t.word)),
    text.split(SPACE).filter((w) => w !== ""),
  );
  const result: Line[] = [];
  plans.forEach((plan, i) => {
    const line = rebuild(old[i], tokens[i], plan);
    if (line !== null) result.push(line);
  });
  if (result.length > 0) guardTitleLine(result, after);
  return result;
}

interface WordToken {
  raw: string;
  word: string;
}

function wordTokens(text: string): WordToken[] {
  return text.split(SPACE)
    .filter((raw) => raw !== "")
    .map((raw, k) => ({ raw, word: decodeToken(raw, k === 0) }))
    .filter((t) => t.word !== "");
}

function rebuild(old: Line, tokens: WordToken[], plan: LinePlan): Line | null {
  if (plan === "unchanged") return old;
  if (plan.length === 0) return null;
  const text = plan
    .map((p) => "kept" in p ? withoutGuard(tokens[p.kept].raw) : encodeWord(p.typed))
    .join(" ");
  return { text: needsLineGuard(text) ? guardLine(text) : text, eol: old.eol };
}

/** C-07b: the first line must not become a two-line title with the line below it (SPEC-12). */
function guardTitleLine(lines: Line[], after: string | undefined): void {
  const below = lines.length > 1 ? lines[1].text : after;
  const first = lines[0].text.trimEnd();
  if (setextLevel(first, below?.trimEnd()) !== null) {
    lines[0] = { text: guardLine(first), eol: lines[0].eol };
  }
}

/** BR-09 (SPEC-11): the blank line after; for the last block the blank line before; else none. */
function removeParagraph(lines: Line[], start: number, end: number): void {
  const isBlank = (i: number) => i >= 0 && i < lines.length && lines[i].text.trim() === "";
  if (isBlank(end + 1)) lines.splice(start, end - start + 2);
  else if (end + 1 >= lines.length && isBlank(start - 1)) lines.splice(start - 1, end - start + 2);
  else lines.splice(start, end - start + 1);
}
