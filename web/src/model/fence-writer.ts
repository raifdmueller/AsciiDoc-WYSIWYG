/**
 * BR-33, BR-34: the lines of a box's fences. A new box gets its kind's style line (admonitions
 * only) and a delimiter; a kept box that changes its kind rewrites only the style word of its
 * attribute line, and its delimiters when the delimiter character changes.
 */
import type { AdmonitionLabel, BoxKind } from "./document.ts";
import type { Line } from "./written-lines.ts";

/** C-11: the delimiter character of a box kind. */
export const delimiterChar = (box: BoxKind) => box === "sidebar" ? "*" : "=";

/** BR-34: the style word a box of this kind is written with; null for none. */
const styleWord = (box: BoxKind, label: AdmonitionLabel | null) =>
  box === "admonition" ? label : null;

/**
 * BR-33: the shortest delimiter of at least four `char`s that `taken` does not hold, so that a
 * closing line always closes its own box.
 */
export function freeDelimiter(char: string, taken: ReadonlySet<string>): string {
  let length = 4;
  while (taken.has(char.repeat(length))) length++;
  return char.repeat(length);
}

/** BR-33: the opening fence of a new box. */
export function newOpenFence(
  box: BoxKind,
  label: AdmonitionLabel | null,
  delimiter: string,
  eol: string,
): Line[] {
  const style = styleWord(box, label);
  return [...(style === null ? [] : [{ text: `[${style}]`, eol }]), { text: delimiter, eol }];
}

/**
 * BR-34: a kept opening fence (metadata lines, then its delimiter line) as a box of `box` and
 * `label` with `delimiter`. The attribute line keeps everything but its style word; a box that
 * gains a style without an attribute line gets one directly above its delimiter, and an attribute
 * line that holds nothing else goes.
 */
export function changedOpenFence(
  lines: readonly Line[],
  box: BoxKind,
  label: AdmonitionLabel | null,
  delimiter: string,
): Line[] {
  const meta = lines.slice(0, -1);
  const last = lines[lines.length - 1];
  const style = styleWord(box, label);
  const at = meta.findIndex((l) => /^\[(?!\[)/.test(l.text));
  const out = [...meta];
  if (at >= 0) {
    const text = withStyle(meta[at].text, style);
    if (text === "[]") out.splice(at, 1);
    else out[at] = { text, eol: meta[at].eol };
  } else if (style !== null) out.push({ text: `[${style}]`, eol: last.eol });
  out.push({ text: delimiter, eol: last.eol });
  return out;
}

/** An attribute line (C-11's form) with its positional style replaced by `style`, or without one. */
function withStyle(line: string, style: string | null): string {
  const inner = line.slice(1, -1);
  const [first, ...rest] = inner.split(",");
  const named = /^\s*(role|id)=/.test(first);
  const shorthand = named ? "" : first.replace(/^[A-Za-z]*/, "");
  const lead = (style ?? "") + shorthand;
  const entries = named ? [first, ...rest] : rest;
  if (lead === "") return `[${entries.map((e, i) => i === 0 ? e.trimStart() : e).join(",")}]`;
  return `[${[lead, ...entries].join(",")}]`;
}
