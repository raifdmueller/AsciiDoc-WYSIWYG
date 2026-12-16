/** Line patterns of SUC-05, applied to normalised lines. */
export const P = {
  PREPROC: /^(ifdef|ifndef|ifeval)::/,
  PREPROC_SINGLE: /^(ifdef|ifndef)::[^\[]*\[.+\]$/,
  ENDIF: /^endif::/,
  INCLUDE: /^include::/,
  COMMENT: /^\/\/(?!\/)/,
  DELIM: /^(-{4,}|\.{4,}|={4,}|\*{4,}|_{4,}|\+{4,}|\/{4,}|--|[|,:!]={3,}|```.*)$/,
  TITLE: /^[=#]\s+\S/,
  ATTR: /^:!?[A-Za-z0-9_][A-Za-z0-9_-]*!?:(\s.*)?$/,
  ATTR_CONTINUES: /\s\\$/,
  META: /^(\[.*\]|\.[^\s.].*)$/,
  SECTION: /^(={1,6}|#{1,6})\s+\S/,
  SETEXT: /^(={2,}|-{2,}|~{2,}|\^{2,}|\+{2,})$/,
  LIST: /^\s*(\*+|-|\.+|\d+\.|[a-zA-Z]\.|[IVXivx]+\))\s/,
  DLIST: /(::|:::|::::|;;)(\s|$)/,
  ADMONITION: /^(NOTE|TIP|IMPORTANT|WARNING|CAUTION):\s/,
  MACRO: /^[a-z][a-z0-9_-]*::\S*\[.*\]$/,
  BREAK: /^('{3}|-{3}|\*{3}|<{3})$/,
  CONT: /^\+$/,
  HARDBREAK: /\s\+$/,
  INLINE: /[*_`#^~+{}\[\]<>\\&@|]|\$\$|\(\(|\)\)|\b(https?|ftp|irc|mailto|file):/,
  MANPAGE: /^:doctype:\s*manpage$/,
  COMPAT: /^:compat-mode:/,
} as const;

/** VR-11 escape forms, in the order VR-10 replaces them. */
export const ESCAPE_WORD = /\+\+([^+\s]+)\+\+/g;
export const ESCAPE_PLUS = /\{plus\}/g;
export const ESCAPE_LINE_START = /^\{empty\}/;

const SETEXT_LEVEL: Record<string, number> = { "=": 0, "-": 1, "~": 2, "^": 3, "+": 4 };

/** C-07b: a title line starting with a word character, underlined with at most one character difference. */
export function setextLevel(
  title: string | undefined,
  underline: string | undefined,
): number | null {
  if (title === undefined || underline === undefined) return null;
  if (!/^\w/u.test(title) || !P.SETEXT.test(underline)) return null;
  if (Math.abs([...title].length - underline.length) > 1) return null;
  return SETEXT_LEVEL[underline[0]];
}
