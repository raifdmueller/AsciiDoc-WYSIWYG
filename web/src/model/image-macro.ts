/**
 * VR-21, BR-39: the attribute list of an image macro (`image::target[list]`, `image:target[list]`).
 *
 * The parser accepts only lists that Asciidoctor reads the same way without substitutions:
 * positional values and `name=value` pairs, unquoted or double-quoted with `\"` escapes, and no
 * attribute reference. The description is `alt=` if given, else the first entry if it is
 * positional (Asciidoctor counts named entries in the positions). Rewriting the description
 * replaces only its value, so every other attribute keeps its bytes.
 */

/** A parsed attribute list. */
export interface ImageAttributes {
  /** The list as written between the brackets. */
  readonly source: string;
  /** Whether the list belongs to an inline image, which ends at the first `]`. */
  readonly inline: boolean;
  /** The description, or null where Asciidoctor uses the file name. */
  readonly description: string | null;
  /** Where the description's value stands in `source`, quotes included; null if it has no place. */
  readonly value: { readonly start: number; readonly end: number; readonly alt: boolean } | null;
  /** Whether the list has any entry, so a new first value needs a comma after it. */
  readonly hasEntries: boolean;
}

interface Entry {
  name: string | null;
  value: string;
  start: number;
  end: number;
}

const NAME = /^([\w-]+)[ ]*=[ ]*/;
// deno-lint-ignore no-control-regex -- VR-13 refuses control characters on purpose
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/** VR-21: the attribute list `list`, or null if Asciidoctor may read it in another way. */
export function parseImageAttributes(list: string, inline: boolean): ImageAttributes | null {
  if (/[{}]/.test(list) || CONTROL.test(list)) return null;
  if (inline && list.includes("]")) return null;
  const entries = splitEntries(list);
  if (entries === null) return null;
  const alt = entries.find((e) => e.name === "alt");
  const first = entries[0];
  const described = alt ?? (first?.name === null ? first : undefined);
  const description = described === undefined || (described === first && first.value === "" &&
      alt === undefined)
    ? null
    : described.value;
  return {
    source: list,
    inline,
    description,
    value: described === undefined
      ? null
      : { start: described.start, end: described.end, alt: described === alt },
    hasEntries: list.trim() !== "",
  };
}

/** The entries of `list`, split at commas outside quotes; null if one does not parse. */
function splitEntries(list: string): Entry[] | null {
  if (list.trim() === "") return [];
  const entries: Entry[] = [];
  let i = 0;
  while (true) {
    const entry = readEntry(list, i);
    if (entry === null) return null;
    entries.push(entry.entry);
    if (entry.next >= list.length) return entries;
    i = entry.next + 1;
  }
}

/** One entry starting at `from`; `next` is the index of the comma after it, or the list's end. */
function readEntry(list: string, from: number): { entry: Entry; next: number } | null {
  let i = from;
  while (list[i] === " ") i++;
  let name: string | null = null;
  const named = list.slice(i).match(NAME);
  if (named !== null) {
    name = named[1];
    i += named[0].length;
  }
  if (list[i] === '"') {
    let j = i + 1;
    let value = "";
    for (; j < list.length && list[j] !== '"'; j++) {
      if (list[j] === "\\" && list[j + 1] === '"') {
        value += '"';
        j++;
      } else value += list[j];
    }
    if (j >= list.length) return null;
    let k = j + 1;
    while (list[k] === " ") k++;
    if (k < list.length && list[k] !== ",") return null;
    return { entry: { name, value, start: i, end: j + 1 }, next: k };
  }
  let k = i;
  while (k < list.length && list[k] !== ",") k++;
  const raw = list.slice(i, k);
  const value = raw.trimEnd();
  if (/["\]=\t]/.test(value) || value.startsWith("'")) return null;
  return { entry: { name, value, start: i, end: i + value.length }, next: k };
}

/**
 * M-33: whether `description` cannot be written into an attribute list: a line break, a brace or a
 * control character; for a value that needs quotes, a backslash; inline, a `]` or a final `\`.
 */
export function descriptionProblem(description: string, inline: boolean): boolean {
  if (/[{}]/.test(description) || CONTROL.test(description)) return true;
  if (inline && (description.includes("]") || description.endsWith("\\"))) return true;
  return needsQuotes(description) && description.includes("\\");
}

/** VR-21: a description is written unquoted unless it holds one of these or starts or ends with a space. */
function needsQuotes(description: string): boolean {
  return /[,"'\]=]/.test(description) || description !== description.trim();
}

/** VR-21: the description as an attribute value. */
function formatDescription(description: string): string {
  if (!needsQuotes(description)) return description;
  return `"${description.replaceAll('"', '\\"')}"`;
}

/**
 * BR-39: the list with `description` in place of the current one; every other byte is kept. An
 * empty description empties the value, or `alt=""`; where the list has no description, an empty
 * one changes nothing. The caller checks `descriptionProblem` first.
 */
export function withDescription(attributes: ImageAttributes, description: string): string {
  const { source, value } = attributes;
  if (value !== null) {
    const written = description === "" && value.alt ? '""' : formatDescription(description);
    return source.slice(0, value.start) + written + source.slice(value.end);
  }
  if (description === "") return source;
  return attributes.hasEntries
    ? `${formatDescription(description)},${source}`
    : formatDescription(description);
}

/** BR-23, BR-39: an inline image atom `image:target[list]`: its target and its attribute list. */
export interface InlineImage {
  readonly target: string;
  readonly attributes: ImageAttributes;
}

/** Asciidoctor's inline image macro, as one whole atom source. */
const INLINE_IMAGE = /^image:([^:\s[](?:[^\n[]*[^\s[])?)\[(.*)\]$/;

/** The inline image an atom source is, or null for any other atom or an unreadable list (VR-21). */
export function inlineImage(source: string): InlineImage | null {
  const m = INLINE_IMAGE.exec(source);
  if (m === null) return null;
  const attributes = parseImageAttributes(m[2], true);
  return attributes === null ? null : { target: m[1], attributes };
}

/** BR-39: the atom source with `description`; the caller checks `descriptionProblem` first. */
export function inlineImageWith(image: InlineImage, description: string): string {
  return `image:${image.target}[${withDescription(image.attributes, description)}]`;
}
