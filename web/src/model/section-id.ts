/**
 * Section IDs (VR-16, BR-29): the ID Asciidoctor.js 3.0.4 gives a heading without an explicit ID,
 * as `Section.generate_id` makes it, and whether that ID is certain. A changed heading keeps its old
 * ID through an anchor line only if the ID is certain; otherwise its text stays read-only.
 */
import type { Block } from "./document.ts";
import { readInline, type Run, runText } from "./inline.ts";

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
/**
 * Text in the source that could claim an ID (BlockAnchor, shorthand, attribute, macro). The
 * shorthand scan stops at the next `[`, so a line of many `[` takes linear time (OWASP S-01).
 */
const EXPLICIT =
  /\[\[\[?([^\],\s]+)|\[[^\[\]\n]*#([^\].,%\s\]]+)|\bid=["']?([^\],"'\s]+)|anchor:([^\[\s]+)/g;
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
  return content === null ? null : runsTitle(content.runs);
}

/** The title text of a title the editor shows as `runs`, or null if VR-16 cannot tell it. */
export function runsTitle(runs: readonly Run[]): string | null {
  if (runs.some((r) => "atom" in r || r.marks.link !== undefined)) return null;
  const shown = runText(runs);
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

/** What VR-16 needs to know of a heading. */
export interface HeadingEntry {
  readonly kind: "heading";
  /** The ID from the heading's metadata, or null. */
  readonly explicit: string | null;
  /** Level 0: Asciidoctor may take it for the document title, which gets no ID. */
  readonly part: boolean;
  /** The title text the ID is made from; null if VR-16 cannot tell it. */
  readonly title: string | null;
  /** The title as written, for an uncertain ID. */
  readonly text: string;
}

/** What VR-16 needs to know of a block, in source order; null for a block that changes nothing. */
export type IdEntry =
  | HeadingEntry
  | { readonly kind: "settings"; readonly lines: readonly string[] }
  /** An include, a conditional section or an ID attribute: later IDs are uncertain. */
  | { readonly kind: "unsure" };

/** The entry of every block of a document, by block id. */
export function idEntries(source: string, blocks: readonly Block[]): (IdEntry | null)[] {
  return blocks.map((b): IdEntry | null => {
    const lines = blockLines(source, b);
    if (b.kind === "header") return { kind: "settings", lines };
    if (b.kind !== "heading") {
      const text = lines.join("\n");
      if (ID_ATTRIBUTE.test(text) || /^include::/m.test(text)) return { kind: "unsure" };
      if (/^(ifdef|ifndef|ifeval)::/m.test(text) && /^(={1,6}|#{1,6})\s+\S/m.test(text)) {
        return { kind: "unsure" };
      }
      return null;
    }
    const setext = lines.length >= 2 && /^[=\-~^+]{2,}$/.test(lines[lines.length - 1]);
    const titleAt = lines.length - (setext ? 2 : 1);
    // A closing marker (`== A ==`) needs no care: its characters leave the ID anyway.
    return {
      kind: "heading",
      explicit: explicitId(lines.slice(0, titleAt)),
      part: b.level === 0,
      title: titleText(b.text),
      text: b.text,
    };
  });
}

/** Text anywhere in the source that could claim an ID. */
export function claimedIds(source: string): Set<string> {
  const claimed = new Set<string>();
  for (const m of source.matchAll(EXPLICIT)) claimed.add(m[1] ?? m[2] ?? m[3] ?? m[4]);
  return claimed;
}

/**
 * Asciidoctor's numbering of section IDs, one block after the other: an ID that an earlier heading
 * took gets `_2`, `_3` and so on. `derive` says which ID a heading would get now; `register` takes
 * it, as Asciidoctor does when it reads the heading.
 */
export class Numbering {
  private settings = DEFAULT_SETTINGS;
  /** After an include, a conditional section or an ID attribute in the body, IDs are uncertain. */
  private unsure = false;
  private readonly taken = new Set<string>();
  /** IDs that earlier uncertain headings may have taken. */
  private readonly maybeTaken = new Set<string>();

  constructor(private readonly claims: Claims) {}

  /** A block that is not a heading. */
  pass(entry: Exclude<IdEntry, HeadingEntry>): void {
    if (entry.kind === "unsure") this.unsure = true;
    else for (const line of entry.lines) this.settings = withEntry(this.settings, line);
  }

  derive(h: HeadingEntry): SectionId {
    if (h.explicit !== null) return { id: h.explicit, certain: !h.part, explicit: true };
    if (!this.settings.sectids) return { id: null, certain: !this.unsure, explicit: false };
    const s = this.settings;
    const base = baseId(h.title ?? h.text, s);
    let candidate = base;
    for (let n = 2; this.isTaken(candidate); n++) candidate = `${base}${s.separator}${n}`;
    const certain = h.title !== null && !h.part && !this.unsure &&
      !this.claims.collides(base, s.separator) && !this.maybeTaken.has(base);
    return { id: candidate, certain, explicit: false };
  }

  register(id: SectionId): void {
    if (id.id !== null) (id.certain ? this.taken : this.maybeTaken).add(id.id);
  }

  /** An earlier heading took `id`, or may have taken it. */
  isTaken(id: string): boolean {
    return this.taken.has(id) || this.maybeTaken.has(id);
  }
}

/**
 * The claimed IDs of a source, asked per base ID: a claim of the base itself or of the base with a
 * number makes a derived ID uncertain, since a claim may come before or after the heading.
 */
export class Claims {
  private readonly bases = new Map<string, Set<string>>();

  constructor(private readonly claimed: ReadonlySet<string>) {}

  collides(base: string, separator: string): boolean {
    let bases = this.bases.get(separator);
    if (bases === undefined) {
      bases = new Set();
      for (const c of this.claimed) {
        bases.add(c);
        // Every split into a prefix, the separator and digits.
        for (let i = c.length - 1; i > 0 && /\d/.test(c[i]); i--) {
          const prefix = c.slice(0, i);
          if (separator === "") bases.add(prefix);
          else if (prefix.endsWith(separator)) bases.add(prefix.slice(0, -separator.length));
        }
      }
      this.bases.set(separator, bases);
    }
    return bases.has(base);
  }
}

/**
 * VR-16 for every heading of a document, by block id. Headings are numbered in source order, as
 * Asciidoctor registers them.
 */
export function sectionIds(source: string, blocks: readonly Block[]): Map<number, SectionId> {
  const numbering = new Numbering(new Claims(claimedIds(source)));
  const result = new Map<number, SectionId>();
  idEntries(source, blocks).forEach((entry, id) => {
    if (entry === null) return;
    if (entry.kind !== "heading") return numbering.pass(entry);
    const sectionId = numbering.derive(entry);
    numbering.register(sectionId);
    result.set(id, sectionId);
  });
  return result;
}
