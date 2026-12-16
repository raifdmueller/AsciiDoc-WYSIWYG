/**
 * Section IDs (VR-16, BR-29): the ID Asciidoctor.js 3.0.4 gives a heading without an explicit ID,
 * as `Section.generate_id` makes it, and whether that ID is certain. A changed heading keeps its old
 * ID through an anchor line only if the ID is certain; otherwise its text stays read-only.
 */
import type { Block } from "./document.ts";
import { readInline, runText } from "./inline.ts";

export interface IdSettings {
  /** `:sectids!:` in the header: sections get no ID. */
  readonly sectids: boolean;
  readonly prefix: string;
  /** Empty: no separator; spaces are dropped. */
  readonly separator: string;
}

export const DEFAULT_SETTINGS: IdSettings = { sectids: true, prefix: "_", separator: "_" };

/** The ID of a heading: null if it has none (`:sectids!:`); `certain` false if VR-16 cannot tell. */
export interface SectionId {
  readonly id: string | null;
  readonly certain: boolean;
  /** The ID comes from the heading's metadata (`[[id]]`, `[#id]`, `[id=…]`). */
  readonly explicit: boolean;
}

/**
 * Characters Asciidoctor removes from a title (`InvalidSectionIdCharsRx`): all but letters, digits,
 * connector punctuation, space, `-` and `.`.
 */
const INVALID = /[^ \p{L}\p{Nl}\p{Nd}\p{Pc}\-.]/gu;
/** Replacements that become entities, which Asciidoctor removes with the characters around them. */
const REPLACED = /--|\.\.\.|->|=>|<-|<=|\(C\)|\(R\)|\(TM\)/;
/** Characters outside the Basic Multilingual Plane: Asciidoctor's letter class ends there. */
const ASTRAL = /[\u{10000}-\u{10FFFF}]/u;
/** Text in the source that could claim an ID (BlockAnchor, shorthand, attribute, macro). */
const EXPLICIT =
  /\[\[\[?([^\],\s]+)|\[[^\]\n]*#([^\].,%\s\]]+)|\bid=["']?([^\],"'\s]+)|anchor:([^\[\s]+)/g;
/** Attribute entries that change how IDs are made. */
const ID_ATTRIBUTE = /^:(sectids|idprefix|idseparator)!?:/m;

/** The settings an attribute entry line of the header sets, or the settings unchanged. */
export function withEntry(settings: IdSettings, line: string): IdSettings {
  const m = line.match(/^:(!?)(sectids|idprefix|idseparator)(!?):(?:[ \t]+(.*))?$/);
  if (m === null) return settings;
  const unset = m[1] === "!" || m[3] === "!";
  const value = (m[4] ?? "").trim();
  switch (m[2]) {
    case "sectids":
      return { ...settings, sectids: !unset };
    case "idprefix":
      return { ...settings, prefix: unset ? DEFAULT_SETTINGS.prefix : value };
    default:
      return {
        ...settings,
        separator: unset ? DEFAULT_SETTINGS.separator : value.slice(0, 1),
      };
  }
}

/** `Section.generate_id` without the suffix for duplicates. */
export function baseId(title: string, s: IdSettings): string {
  let id = s.prefix + title.toLowerCase().replace(INVALID, "");
  if (s.separator === "") return id.replaceAll(" ", "");
  const translated = ` ${s.separator}.-`;
  let squeezed = "";
  for (const ch of id) {
    if (translated.includes(ch)) {
      if (!squeezed.endsWith(s.separator)) squeezed += s.separator;
    } else squeezed += ch;
  }
  id = squeezed;
  if (id.endsWith(s.separator)) id = id.slice(0, -1);
  if (s.prefix === "" && id.startsWith(s.separator)) id = id.slice(1);
  return id;
}

/** The title text Asciidoctor makes the ID from, or null if VR-16 cannot tell it. */
function titleText(text: string): string | null {
  const content = readInline([text]);
  if (content === null) return null;
  if (content.runs.some((r) => "atom" in r || r.marks.link !== undefined)) return null;
  const shown = runText(content.runs);
  return REPLACED.test(shown) || ASTRAL.test(shown) ? null : shown;
}

/** The explicit ID in a heading's metadata lines, or null. */
export function explicitId(metadata: readonly string[]): string | null {
  for (const line of metadata) {
    const anchor = line.match(/^\[\[([^\],\s]+)(?:,[^\]]*)?\]\]$/);
    if (anchor) return anchor[1];
    if (!line.startsWith("[") || line.startsWith("[[")) continue;
    const id = line.match(/^\[[^\]]*?(?:#([^\].,%\s]+)|\bid=["']?([^\],"'\s]+))/);
    if (id) return id[1] ?? id[2];
  }
  return null;
}

/** Lines of a block; the heading's title line comes last but one for a two-line (setext) title. */
function blockLines(source: string, b: Block): string[] {
  return source.slice(b.range.start, b.range.end).replace(/^\ufeff/, "").split(/\r?\n/);
}

/**
 * VR-16 for every heading of a document, by block id. Headings are numbered in source order, as
 * Asciidoctor registers them; an ID that an earlier heading took gets `_2`, `_3` and so on.
 */
export function sectionIds(source: string, blocks: readonly Block[]): Map<number, SectionId> {
  const claimed = new Set<string>();
  for (const m of source.matchAll(EXPLICIT)) claimed.add(m[1] ?? m[2] ?? m[3] ?? m[4]);
  const result = new Map<number, SectionId>();
  const taken = new Set<string>();
  /** IDs that earlier uncertain headings may have taken. */
  const maybeTaken = new Set<string>();
  let settings = DEFAULT_SETTINGS;
  /** After an include, a conditional section or an ID attribute in the body, IDs are uncertain. */
  let unsure = false;
  blocks.forEach((b, id) => {
    const lines = blockLines(source, b);
    if (b.kind === "header") {
      for (const line of lines) settings = withEntry(settings, line);
      return;
    }
    if (b.kind !== "heading") {
      const text = lines.join("\n");
      if (ID_ATTRIBUTE.test(text) || /^include::/m.test(text)) unsure = true;
      if (/^(ifdef|ifndef|ifeval)::/m.test(text) && /^(={1,6}|#{1,6})\s+\S/m.test(text)) {
        unsure = true;
      }
      return;
    }
    const setext = lines.length >= 2 && /^[=\-~^+]{2,}$/.test(lines[lines.length - 1]);
    const titleAt = lines.length - (setext ? 2 : 1);
    const explicit = explicitId(lines.slice(0, titleAt));
    // A level-0 title may be the document title for Asciidoctor, which then takes no ID.
    const part = b.level === 0;
    if (explicit !== null) {
      (part ? maybeTaken : taken).add(explicit);
      result.set(id, { id: explicit, certain: !part, explicit: true });
      return;
    }
    if (!settings.sectids) {
      result.set(id, { id: null, certain: !unsure, explicit: false });
      return;
    }
    // A closing marker (`== A ==`) needs no care: its characters leave the ID anyway.
    const text = b.text;
    const title = titleText(text);
    const base = baseId(title ?? text, settings);
    const suffixed = (n: number) => `${base}${settings.separator}${n}`;
    let candidate = base;
    for (let n = 2; taken.has(candidate) || maybeTaken.has(candidate); n++) candidate = suffixed(n);
    const collides = [...claimed].some((c) =>
      c === base || (c.startsWith(base + settings.separator) &&
        /^\d+$/.test(c.slice(base.length + settings.separator.length)))
    );
    const certain = title !== null && !part && !unsure && !collides && !maybeTaken.has(base);
    if (certain) taken.add(candidate);
    else maybeTaken.add(candidate);
    result.set(id, { id: candidate, certain, explicit: false });
  });
  return result;
}
