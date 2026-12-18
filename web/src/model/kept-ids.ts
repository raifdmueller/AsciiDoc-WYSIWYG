/**
 * Kept section IDs (BR-29, #38): every heading of the loaded version that stays a heading keeps
 * its ID. A heading whose text changes keeps it through an anchor line; so does an editable heading
 * whose ID would change because a heading before it appears, disappears or changes (`_output_2`
 * would become `_output`). Where an anchor line cannot help, the sequence is refused: the heading is
 * read-only, or an earlier heading would take the ID first, which Asciidoctor then gives to that
 * heading.
 */
import type { Block, FinalSequence } from "./document.ts";
import { type Run, runText } from "./inline.ts";
import {
  claimedIds,
  Claims,
  type HeadingEntry,
  idEntries,
  type IdEntry,
  Numbering,
  runsTitle,
  type SectionId,
} from "./section-id.ts";

type HeadingItem = Extract<FinalSequence[number], { heading: number | null }>;

export class KeptIds {
  /** VR-16 for every heading of the loaded version, by block id. */
  readonly loaded = new Map<number, SectionId>();
  private readonly entries: (IdEntry | null)[];
  private readonly claims: Claims;
  /** Explicit IDs that an earlier heading of the loaded version already took. */
  private readonly contested = new Set<number>();
  private readonly newEntries = new WeakMap<readonly Run[], HeadingEntry>();
  private last: { key: unknown[]; keep: Set<number> | null } | null = null;

  constructor(source: string, blocks: readonly Block[]) {
    this.entries = idEntries(source, blocks);
    this.claims = new Claims(claimedIds(source));
    const numbering = new Numbering(this.claims);
    this.entries.forEach((entry, id) => {
      if (entry === null) return;
      if (entry.kind !== "heading") return numbering.pass(entry);
      const sectionId = numbering.derive(entry);
      if (sectionId.id !== null && numbering.isTaken(sectionId.id)) this.contested.add(id);
      numbering.register(sectionId);
      this.loaded.set(id, sectionId);
    });
  }

  /**
   * The editable headings at their place that need an anchor line because their ID would change
   * otherwise; null if a loaded ID cannot be kept.
   */
  check(sequence: FinalSequence, placed: ReadonlyMap<number, HeadingItem>): Set<number> | null {
    // Typing in a paragraph changes no heading: the last answer still holds (REQ-082).
    const key: unknown[] = [];
    let fixed = -1;
    for (const item of sequence) {
      if ("fixed" in item) fixed = item.fixed;
      else if ("fence" in item) fixed = item.fence ?? fixed;
      else if ("heading" in item) {
        const atPlace = item.heading !== null && placed.get(item.heading) === item;
        key.push(fixed, item.heading, item.runs, atPlace);
      }
    }
    if (this.last !== null && sameKey(this.last.key, key)) return this.last.keep;
    const keep = this.numbered(sequence, placed);
    this.last = { key, keep };
    return keep;
  }

  /**
   * An editable heading at its place counts with its loaded text: a changed text gets the anchor
   * line of BR-29 anyway, and that line registers the same ID as the loaded text.
   */
  private numbered(
    sequence: FinalSequence,
    placed: ReadonlyMap<number, HeadingItem>,
  ): Set<number> | null {
    const numbering = new Numbering(this.claims);
    const keep = new Set<number>();
    for (const item of sequence) {
      // C-11: a box's ID lives on its opening fence, which counts like a fixed block.
      if ("fence" in item) {
        const entry = item.fence === null ? null : this.entries[item.fence];
        if (entry !== null && entry.kind !== "heading") numbering.pass(entry);
        continue;
      }
      if (!("fixed" in item) && !("heading" in item)) continue;
      if ("fixed" in item) {
        const entry = this.entries[item.fixed];
        if (entry === null) continue;
        if (entry.kind !== "heading") numbering.pass(entry);
        // A read-only heading cannot get an anchor line.
        else if (this.keeps(numbering, item.fixed, entry) !== "kept") return null;
        continue;
      }
      if (item.heading !== null && placed.get(item.heading) === item) {
        const id = item.heading;
        const result = this.keeps(numbering, id, this.entries[id] as HeadingEntry);
        if (result === "refused") return null;
        if (result === "anchor") keep.add(id);
      } else if (item.runs.some((r) => "atom" in r || /\S/.test(r.text))) {
        // A new heading, or one written anew: its ID comes from its text.
        numbering.register(numbering.derive(this.newEntry(item.runs)));
      }
    }
    return keep;
  }

  /** Whether a loaded heading keeps its ID as it is, only with an anchor line, or not at all. */
  private keeps(
    numbering: Numbering,
    id: number,
    entry: HeadingEntry,
  ): "kept" | "anchor" | "refused" {
    const loaded = this.loaded.get(id)!;
    const now = numbering.derive(entry);
    if (!loaded.certain || loaded.id === null) {
      numbering.register(now);
      return "kept";
    }
    const taken = numbering.isTaken(loaded.id) && !this.contested.has(id);
    if (now.explicit || (now.certain && now.id === loaded.id)) {
      if (taken) return "refused";
      numbering.register(now);
      return "kept";
    }
    if (taken) return "refused";
    numbering.register({ id: loaded.id, certain: true, explicit: true });
    return "anchor";
  }

  private newEntry(runs: readonly Run[]): HeadingEntry {
    let entry = this.newEntries.get(runs);
    if (entry === undefined) {
      entry = {
        kind: "heading",
        explicit: null,
        part: false,
        title: runsTitle(runs),
        text: runText(runs),
      };
      this.newEntries.set(runs, entry);
    }
    return entry;
  }
}

function sameKey(a: unknown[], b: unknown[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
