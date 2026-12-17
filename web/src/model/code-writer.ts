/**
 * BR-40, REQ-115, REQ-116: the lines of a code block. Code is written byte for byte, line by line;
 * a kept block keeps its metadata and delimiters, and a language change touches only the language
 * of its style line.
 */
import type { Line } from "./written-lines.ts";

/** BR-40: the delimiter of a new code block; new blocks are listings. */
export const NEW_CODE_DELIMITER = "----";

/**
 * REQ-116: a line of `text` would end a block with `delimiter`: only the delimiter's character and
 * at least as long. Asciidoctor ignores trailing whitespace on a delimiter line.
 */
export function closesCode(text: string, delimiter: string): boolean {
  const char = delimiter[0] === "." ? "\\." : "-";
  const pattern = new RegExp(`^${char}{${delimiter.length},}$`);
  return text.split("\n").some((l) => pattern.test(l.trimEnd()));
}

/** The lines of code `text`, each with `eol`, or with the line end of the base line it replaces. */
export function codeTextLines(text: string, eol: string, old: readonly Line[] = []): Line[] {
  if (text === "") return [];
  return text.split("\n").map((t, i) => ({ text: t, eol: old[i]?.eol || eol }));
}

/** BR-40: the style line of a new code block; none without a language. */
export function newStyleLine(language: string | null, eol: string): Line[] {
  return language === null ? [] : [{ text: `[source,${language}]`, eol }];
}

/**
 * BR-40: metadata lines (block title, anchor, comments, at most one attribute line) with the
 * language `language`. An attribute line keeps everything but its second positional attribute; a
 * `listing` style becomes `source`; an attribute line that holds nothing else goes. Without an
 * attribute line, `[source,language]` goes directly above the delimiter.
 */
export function withLanguage(meta: readonly Line[], language: string | null, eol: string): Line[] {
  const at = meta.findIndex((l) => /^\[(?!\[)/.test(l.text));
  if (at < 0) return [...meta, ...newStyleLine(language, eol)];
  const [first, ...rest] = meta[at].text.slice(1, -1).split(",");
  const positional = rest.length > 0 && !rest[0].includes("=");
  const named = positional ? rest.slice(1) : rest;
  const style = language === null ? first : first.replace(/^\s*listing\b/, "source");
  const entries = [style, ...(language === null ? [] : [language]), ...named];
  const out = [...meta];
  if (entries.length === 1 && entries[0].trim() === "") out.splice(at, 1);
  else out[at] = { text: `[${entries.join(",")}]`, eol: meta[at].eol };
  return out;
}
