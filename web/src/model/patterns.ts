/** Line patterns of SUC-05, applied to normalised lines. */
export const P = {
  PREPROC: /^(ifdef|ifndef|ifeval)::/,
  PREPROC_SINGLE: /^(ifdef|ifndef)::[^\[]*\[.+\]$/,
  ENDIF: /^endif::/,
  INCLUDE: /^include::/,
  COMMENT: /^\/\/(?!\/)/,
  DELIM: /^(-{4,}|\.{4,}|={4,}|\*{4,}|_{4,}|\+{4,}|\/{4,}|--|[|,:!]={3,}|```.*)$/,
  TITLE: /^[=#]\s+\S/,
  ATTR: /^:!?[\p{L}\p{N}\p{M}_][^:]*:(\s.*)?$/u,
  ATTR_CONTINUES: /\s\\$/,
  META: /^(\[.*\]|\.\.?[^\s.].*)$/,
  SECTION: /^(={1,6}|#{1,6})\s+\S/,
  SETEXT: /^(={2,}|-{2,}|~{2,}|\^{2,}|\+{2,})$/,
  /** REQ-133: a Markdown-style quote line; Asciidoctor drops trailing spaces first. */
  QUOTE: /^> .*\S/,
  /** C-10: an item of a simple list; group 1 is the marker with the whitespace after it. */
  ITEM: /^((\*{1,5}|-|\.{1,5})[ \t]+)\S/,
  LIST: /^\s*(\*+|-|\.+|\d+\.|[a-zA-Z]\.|[IVXivx]+\))\s/,
  DLIST: /(::|:::|::::|;;)(\s|$)/,
  EMPTY_TERM: /\S(::|:::|::::|;;)$/,
  CALLOUT: /^<(\d+|\.)>\s/,
  ADMONITION: /^(NOTE|TIP|IMPORTANT|WARNING|CAUTION):\s/,
  /** C-15: group 1 is the label, group 0 the marker: the label, its colon and the whitespace after. */
  ADMONITION_MARKER: /^(NOTE|TIP|IMPORTANT|WARNING|CAUTION):[ \t]+/,
  // The target ends at the first `[`, which matches the same lines in linear time (OWASP S-01).
  MACRO: /^[a-z][a-z0-9_-]*::[^\s[]*\[.*\]$/,
  /** C-13 (R2): a block image macro; the target neither starts nor ends with whitespace. */
  IMAGE: /^image::([^\s[](?:[^[]*[^\s[])?)\[(.*)\]$/,
  BREAK: /^('{3,}|<{3,}|-{3}|\*{3})$/,
  CONT: /^\+$/,
  HARDBREAK: /\s\+$/,
  INLINE: /[*_`#^~+{}\[\]<>\\&@|]|\$\$|\(\(|\)\)|\b(https?|ftp|irc|mailto|file):/,
  MANPAGE: /^:doctype:\s*manpage$/,
  COMPAT: /^:compat-mode:/,
} as const;

const SETEXT_LEVEL: Record<string, number> = { "=": 0, "-": 1, "~": 2, "^": 3, "+": 4 };

/**
 * C-07b (R1): a two-line title as Asciidoctor reads it. The title does not start with "." and holds
 * a letter or digit; the underline repeats one character and is as long as the title, give or take
 * one character.
 */
export function setextLevel(
  title: string | undefined,
  underline: string | undefined,
): number | null {
  if (title === undefined || underline === undefined) return null;
  if (!SETEXT_TITLE.test(title) || !SETEXT_UNDERLINE.test(underline)) return null;
  if (Math.abs([...title].length - underline.length) > 1) return null;
  return SETEXT_LEVEL[underline[0]];
}

const SETEXT_TITLE = /^(?!\.).*[\p{L}\p{N}]/u;
const SETEXT_UNDERLINE = /^(=+|-+|~+|\^+|\++)$/;
