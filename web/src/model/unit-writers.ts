/**
 * Writers for single blocks (SUC-07, BR-05, BR-19, VR-11): new paragraphs, headings and list items
 * are written canonically; a changed paragraph keeps the bytes of its unchanged units.
 */
import { needsLineGuard } from "./block-syntax.ts";
import { writeUnit } from "./canonical-writer.ts";
import { guardLine, withoutGuard } from "./escapes.ts";
import { marker } from "./headings.ts";
import { type Inline, type Run, toUnits, type Unit, unitKey } from "./inline.ts";
import { type LinePlan, mapWords } from "./line-mapping.ts";
import { setextLevel } from "./patterns.ts";
import type { Line } from "./written-lines.ts";

/** Whether `runs` hold a unit: `toUnits(runs).length > 0`, without building the units (REQ-082). */
export function hasUnits(runs: readonly Run[]): boolean {
  // REQ-125: every plan asks this of every block; the editor keeps the runs of unchanged blocks.
  let known = unitsOf.get(runs);
  if (known === undefined) {
    known = runs.some((r) => "atom" in r || /\S/.test(r.text));
    unitsOf.set(runs, known);
  }
  return known;
}

const unitsOf = new WeakMap<readonly Run[], boolean>();

/** Same units, so the same source (whitespace between units is not content). */
export function sameUnits(a: readonly Run[], b: readonly Run[]): boolean {
  const x = toUnits(a).map(unitKey);
  const y = toUnits(b).map(unitKey);
  return x.length === y.length && x.every((k, i) => k === y[i]);
}

/** A new list item (BR-25): its marker and its units, written canonically, on one line. */
export function writeItem(marker: string, runs: readonly Run[], eol: string): Line[] | null {
  const parts: string[] = [];
  for (const unit of toUnits(runs)) {
    const written = writeUnit(unit);
    if (written === null) return null;
    parts.push(written);
  }
  return [{ text: marker + parts.join(" "), eol }];
}

/** A new paragraph: all its units written canonically on one line. */
export function writeFresh(runs: readonly Run[], eol: string): Line[] | null {
  const lines: string[][] = [[]];
  for (const unit of toUnits(runs)) {
    // A hard line break is a `+` after a space at the end of a line: it ends the line it is on.
    if (isHardBreak(unit)) {
      lines[lines.length - 1].push("+");
      lines.push([]);
      continue;
    }
    const written = writeUnit(unit);
    if (written === null) return null;
    lines[lines.length - 1].push(written);
  }
  if (lines.length > 1 && lines[lines.length - 1].length === 0) lines.pop();
  return lines.map((parts) => {
    const text = parts.join(" ");
    return { text: needsLineGuard(text) ? guardLine(text) : text, eol };
  });
}

/** The atom the inline reader makes of a hard line break (` +` at the end of a line). */
const isHardBreak = (unit: readonly Run[]) =>
  unit.length === 1 && "atom" in unit[0] && unit[0].atom === "+";

/** A new heading (REQ-055): its marker and its units, written canonically, on one line. */
export function writeHeading(level: number, runs: readonly Run[], eol: string): Line[] | null {
  const parts: string[] = [];
  for (const unit of toUnits(runs)) {
    const written = writeUnit(unit);
    if (written === null) return null;
    parts.push(written);
  }
  const own = marker(level);
  const text = parts.join(" ");
  return text.endsWith(" " + own) ? null : [{ text: `${own} ${text}`, eol }];
}

/**
 * The changed text of a heading: unchanged units keep their bytes (BR-19), new ones are written
 * canonically; null if a unit cannot be written.
 */
export function writeTitle(content: Inline, text: string, runs: readonly Run[]): string | null {
  const newUnits = toUnits(runs);
  const typed = new Map(newUnits.map((u) => [unitKey(u), u]));
  const [plan] = mapWords([content.units.map((u) => unitKey(u.runs))], newUnits.map(unitKey));
  if (plan === "unchanged") return text;
  const parts: string[] = [];
  for (const p of plan) {
    const part = "kept" in p ? content.units[p.kept].raw : writeUnit(typed.get(p.typed)!);
    if (part === null) return null;
    parts.push(part);
  }
  return parts.join(" ");
}

/** BR-05, BR-19 and VR-11 for one paragraph; an empty result means every unit was deleted. */
export function rewriteParagraph(
  old: readonly Line[],
  content: Inline,
  runs: readonly Run[],
  after: string | undefined,
): Line[] | null {
  const oldUnits: Unit[][] = old.map(() => []);
  for (const u of content.units) oldUnits[u.line].push(u);
  const newUnits = toUnits(runs);
  const typed = new Map(newUnits.map((u) => [unitKey(u), u]));
  const plans = mapWords(
    oldUnits.map((line) => line.map((u) => unitKey(u.runs))),
    newUnits.map(unitKey),
  );
  const result: Line[] = [];
  for (let i = 0; i < plans.length; i++) {
    const line = rebuild(old[i], oldUnits[i], plans[i], typed);
    if (line === undefined) return null;
    if (line !== null) result.push(line);
  }
  if (result.length > 0) guardTitleLine(result, after);
  return result;
}

/** The rebuilt line; null if it is removed; undefined if a unit cannot be written. */
function rebuild(
  old: Line,
  units: Unit[],
  plan: LinePlan,
  typed: Map<string, Run[]>,
): Line | null | undefined {
  if (plan === "unchanged") return old;
  if (plan.length === 0) return null;
  const parts: string[] = [];
  for (const p of plan) {
    const part = "kept" in p ? keptSource(units[p.kept]) : writeUnit(typed.get(p.typed)!);
    if (part === null) return undefined;
    parts.push(part);
  }
  const text = parts.join(" ");
  return { text: needsLineGuard(text) ? guardLine(text) : text, eol: old.eol };
}

/** A kept unit keeps its bytes; the line guard of VR-11 rule 3 goes, as it may move. */
export function keptSource(unit: Unit): string {
  return unit.start === 0 ? withoutGuard(unit.raw) : unit.raw;
}

/** C-07b: the first line must not become a two-line title with the line below it (SPEC-12). */
export function guardTitleLine(lines: Line[], after: string | undefined): void {
  const below = lines.length > 1 ? lines[1].text : after;
  const first = lines[0].text.trimEnd();
  if (setextLevel(first, below?.trimEnd()) !== null) {
    lines[0] = { text: guardLine(first), eol: lines[0].eol };
  }
}

/**
 * BR-09 (SPEC-11): the blank line after; for the last block of the document the blank line
 * before; else none. `lines` is one region; `atEnd` says that no block follows it.
 */
export function removeParagraph(lines: Line[], start: number, end: number, atEnd: boolean): void {
  const isBlank = (i: number) => i >= 0 && i < lines.length && lines[i].text.trim() === "";
  if (isBlank(end + 1)) lines.splice(start, end - start + 2);
  else if (atEnd && end + 1 >= lines.length && isBlank(start - 1)) {
    lines.splice(start - 1, end - start + 2);
  } else lines.splice(start, end - start + 1);
}
