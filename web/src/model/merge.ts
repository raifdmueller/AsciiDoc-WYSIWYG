/**
 * Merge (SUC-08, BR-26, ADR-009): merges the writer's version with the latest version of a
 * document, line by line, but only where the changes of the two sides stay apart; then checks that
 * the result reads block by block as the base with both sides' block changes applied. Where the
 * changes meet, it reports conflicts of whole blocks, boxes and tables, and applies the writer's
 * choice per conflict (SUC-08 in R2, BR-41).
 */
import type { Block, Reader } from "./document.ts";

/** REQ-086: a larger version is not merged. */
export const MERGE_MAX_BYTES = 2 * 1024 * 1024;

/** SUC-08: a comparison that needs more differing lines fails the merge. */
export const MERGE_MAX_DIFFERENCES = 1000;

/** A difference: base lines `start` to `end` (exclusive) are replaced by `lines`. */
export interface Hunk {
  start: number;
  end: number;
  lines: string[];
}

/** "overlap": more than {@link MAX_CONFLICTS} conflicts (REQ-119). */
export type MergeFailure = "revision" | "too-large" | "too-different" | "overlap" | "shape";

/** REQ-119: with more conflicts the merge fails. */
export const MAX_CONFLICTS = 50;

/** The lines one side has in place of a conflict, and the line of that side where they start. */
export interface ConflictSide {
  from: number;
  lines: string[];
}

/**
 * SUC-08 in R2: base lines `start` to `end` (exclusive), whole blocks, boxes and tables, that both
 * sides changed; what each side has in their place.
 */
export interface Conflict {
  start: number;
  end: number;
  ours: ConflictSide;
  theirs: ConflictSide;
}

/** BR-41: the writer's choice for one conflict. */
export type Choice = "ours" | "theirs";

export type MergeOutcome =
  | { ok: true; merged: string }
  | { ok: false; reason: MergeFailure }
  | { ok: false; reason: "conflicts"; conflicts: Conflict[] };

export interface MergeInput {
  base: string;
  ours: string;
  /** `latest.content` of the conflict answer. */
  theirs: string;
  /** `latest.revision` of the conflict answer. */
  revision: string;
}

const encoder = new TextEncoder();

/** The revision of a text in the backend's form: the SHA-256 of its UTF-8 bytes. */
export async function sha256Revision(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
  return "sha256:" + Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

function tooLarge(text: string): boolean {
  return text.length * 3 > MERGE_MAX_BYTES && encoder.encode(text).length > MERGE_MAX_BYTES;
}

/** SUC-08: the whole merge, with the size and revision checks. */
export async function merge(input: MergeInput, reader: Reader): Promise<MergeOutcome> {
  const { base, ours, theirs, revision } = input;
  if ([base, ours, theirs].some(tooLarge)) return { ok: false, reason: "too-large" };
  if (await sha256Revision(theirs) !== revision) return { ok: false, reason: "revision" };
  return mergeSources(base, ours, theirs, reader);
}

/** SUC-08 steps 3 to 7, without the size and revision checks. */
export function mergeSources(
  base: string,
  ours: string,
  theirs: string,
  reader: Reader,
): MergeOutcome {
  const baseLines = base.split("\n");
  const mine = diffLines(baseLines, ours.split("\n"));
  const other = diffLines(baseLines, theirs.split("\n"));
  if (mine === null || other === null) return { ok: false, reason: "too-different" };
  const baseBlocks = reader.read(base);
  const owners = new LineOwners(baseLines, baseBlocks);
  const hunks = combine(mine, other, owners);
  if (hunks === null) {
    const ranges = conflictRanges(mine, other, owners);
    if (ranges.length > MAX_CONFLICTS) return { ok: false, reason: "overlap" };
    const conflicts = ranges.map(([start, end]): Conflict => ({
      start,
      end,
      ours: sideOf(baseLines, mine, start, end),
      theirs: sideOf(baseLines, other, start, end),
    }));
    return { ok: false, reason: "conflicts", conflicts };
  }
  const merged = apply(baseLines, hunks).join("\n");
  const theirBlocks = reader.read(theirs);
  const expected = mergeBlocks(
    { source: base, blocks: baseBlocks, hunks: [] },
    { source: ours, blocks: reader.read(ours), hunks: mine },
    { source: theirs, blocks: theirBlocks, hunks: other },
  );
  const mergedBlocks = reader.read(merged);
  if (expected === null || !sameKeys(expected, keys(merged, mergedBlocks))) {
    return { ok: false, reason: "shape" };
  }
  // BR-25: the editor adds list separators; they are hidden blocks of its own.
  const known = new Set([...keys(base, baseBlocks), ...keys(theirs, theirBlocks), "hidden\0//-"]);
  if (mergedBlocks.some((b) => isReadOnly(b) && !known.has(key(merged, b)))) {
    return { ok: false, reason: "shape" };
  }
  return { ok: true, merged };
}

/**
 * Myers difference of two line lists; where several minimal differences exist, the one that places
 * changes as late as possible (the greedy forward walk takes equal lines first). Null when it needs
 * more than {@link MERGE_MAX_DIFFERENCES} differing lines.
 */
export function diffLines(a: readonly string[], b: readonly string[]): Hunk[] | null {
  const n = a.length, m = b.length;
  // trace[d][k + d + 1]: the furthest x on diagonal k after d edits, for k from -d - 1 to d + 1.
  const trace: Int32Array[] = [];
  const get = (d: number, k: number) => d < 0 ? 0 : trace[d][k + d + 1];
  for (let d = 0; d <= MERGE_MAX_DIFFERENCES * 2; d++) {
    const v = new Int32Array(2 * d + 3);
    trace.push(v);
    for (let k = -d; k <= d; k += 2) {
      let x = down(d, k, get) ? get(d - 1, k + 1) : get(d - 1, k - 1) + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) x++, y++;
      v[k + d + 1] = x;
      if (x >= n && y >= m) {
        const hunks = backtrack(d, n, m, get, b);
        return differing(hunks) > MERGE_MAX_DIFFERENCES ? null : hunks;
      }
    }
  }
  return null;
}

type Furthest = (d: number, k: number) => number;

/** Whether step `d` reaches diagonal `k` by an insertion (from diagonal k + 1). */
function down(d: number, k: number, get: Furthest): boolean {
  return k === -d || (k !== d && get(d - 1, k - 1) < get(d - 1, k + 1));
}

/** Walks the trace back from the end and joins neighbouring edits into hunks. */
function backtrack(
  steps: number,
  n: number,
  m: number,
  get: Furthest,
  b: readonly string[],
): Hunk[] {
  const hunks: Hunk[] = [];
  let x = n, y = m;
  for (let d = steps; d > 0; d--) {
    const k = x - y;
    const insert = down(d, k, get);
    const px = get(d - 1, insert ? k + 1 : k - 1);
    const py = px - (insert ? k + 1 : k - 1);
    const first = hunks[0];
    const edit: Hunk = insert
      ? { start: px, end: px, lines: [b[py]] }
      : { start: px, end: px + 1, lines: [] };
    // (x, y) is where hunks[0] starts; without equal lines in between, the edit joins it.
    const joins = first !== undefined && x === (insert ? px : px + 1);
    if (joins) {
      first.start = edit.start;
      first.lines.unshift(...edit.lines);
    } else {
      hunks.unshift(edit);
    }
    x = px, y = py;
  }
  return hunks;
}

function differing(hunks: readonly Hunk[]): number {
  return hunks.reduce((sum, h) => sum + Math.max(h.end - h.start, h.lines.length), 0);
}

/** Which block of the base each line belongs to; lines outside every block are the gaps between blocks. */
class LineOwners {
  private readonly blockAt: Int32Array;
  /** Per block: the lines of the outermost box around it, or of the block itself. */
  private readonly unitOf: [number, number][];

  constructor(lines: readonly string[], blocks: readonly Block[]) {
    this.blockAt = new Int32Array(lines.length).fill(-1);
    blocks.forEach((b, i) => this.blockAt.fill(i, b.range.startLine, b.range.endLine + 1));
    this.unitOf = blocks.map((b) => [b.range.startLine, b.range.endLine + 1]);
    // SUC-08 in R2: a conflict never splits a box; nested boxes go with the outermost one.
    let depth = 0, open = 0;
    blocks.forEach((b, i) => {
      if (b.kind !== "fence") return;
      if (b.side === "open" && depth++ === 0) open = i;
      if (b.side === "close" && depth > 0 && --depth === 0) {
        const unit: [number, number] = [blocks[open].range.startLine, b.range.endLine + 1];
        for (let j = open; j <= i; j++) this.unitOf[j] = unit;
      }
    });
  }

  /**
   * SUC-08 in R2: the range widened to whole blocks, boxes and tables, including the block a hunk
   * inserts into.
   */
  widen(start: number, end: number, inserts: readonly Hunk[]): [number, number] {
    const touched = new Set<number>();
    for (let i = start; i < end; i++) if (this.blockAt[i] >= 0) touched.add(this.blockAt[i]);
    for (const h of inserts) for (const b of this.blocks(h)) touched.add(b);
    for (const b of touched) {
      const [s, e] = this.unitOf[b];
      start = Math.min(start, s);
      end = Math.max(end, e);
    }
    return [start, end];
  }

  /** BR-26: the blocks a hunk changes; an insertion inside a block changes that block. */
  blocks(h: Hunk): Set<number> {
    const touched = new Set<number>();
    for (let i = h.start; i < h.end; i++) if (this.blockAt[i] >= 0) touched.add(this.blockAt[i]);
    if (h.start === h.end && h.start > 0 && this.blockAt[h.start - 1] >= 0) {
      if (this.blockAt[h.start - 1] === this.blockAt[h.start]) touched.add(this.blockAt[h.start]);
    }
    return touched;
  }

  /**
   * BR-26: the lines a hunk reaches. A hunk that inserts or deletes lines, or changes blank lines,
   * reaches over the rest of the blocks it touches and the blank lines around them, so it meets a
   * change of the blocks on both sides.
   */
  reach(h: Hunk): [number, number] {
    if (!this.structural(h)) return [h.start, h.end];
    const touched = this.blocks(h);
    const spreads = (line: number) => this.gap(line) || touched.has(this.blockAt[line]);
    let start = h.start, end = h.end;
    while (start > 0 && spreads(start - 1)) start--;
    while (end < this.blockAt.length && spreads(end)) end++;
    return [start, end];
  }

  /** Whether a hunk inserts or deletes lines, or changes blank lines. */
  structural(h: Hunk): boolean {
    return h.start === h.end || h.lines.length === 0 ||
      h.lines.some((l) => l.trim() === "") ||
      this.gapIn(h.start, h.end);
  }

  private gap(line: number): boolean {
    return this.blockAt[line] < 0;
  }

  private gapIn(start: number, end: number): boolean {
    for (let i = start; i < end; i++) if (this.gap(i)) return true;
    return false;
  }
}

function sameHunk(a: Hunk, b: Hunk): boolean {
  return a.start === b.start && a.end === b.end && a.lines.length === b.lines.length &&
    a.lines.every((l, i) => l === b.lines[i]);
}

/**
 * SUC-08 step 5: both sides' hunks in order, or null when two hunks of different sides touch the
 * same block or meet; a hunk that both sides made alike counts once.
 */
function combine(mine: readonly Hunk[], other: readonly Hunk[], owners: LineOwners): Hunk[] | null {
  const taken = other.filter((h) => !mine.some((m) => sameHunk(m, h)));
  for (const m of mine) {
    const mineBlocks = owners.blocks(m);
    const [ms, me] = owners.reach(m);
    for (const o of taken) {
      const [os, oe] = owners.reach(o);
      if (ms <= oe && os <= me) return null;
      for (const b of owners.blocks(o)) if (mineBlocks.has(b)) return null;
    }
  }
  return [...mine, ...taken].sort((a, b) => a.start - b.start || a.end - b.end);
}

/** Whether two hunks of different sides touch the same block or meet (SUC-08 step 5). */
function clash(m: Hunk, o: Hunk, owners: LineOwners): boolean {
  if (sameHunk(m, o)) return false;
  const [ms, me] = owners.reach(m);
  const [os, oe] = owners.reach(o);
  if (ms <= oe && os <= me) return true;
  const mineBlocks = owners.blocks(m);
  for (const b of owners.blocks(o)) if (mineBlocks.has(b)) return true;
  return false;
}

/**
 * SUC-08 in R2, step 5: the base ranges of the conflicts, in order. A conflict starts where two
 * hunks of different sides clash, covers whole blocks, boxes and tables, and takes in every hunk
 * whose reach touches it, and every conflict it touches, until nothing changes.
 */
function conflictRanges(
  mine: readonly Hunk[],
  other: readonly Hunk[],
  owners: LineOwners,
): [number, number][] {
  const all = [...mine, ...other];
  let ranges: [number, number][] = [];
  for (const m of mine) {
    for (const o of other) {
      if (clash(m, o, owners)) {
        ranges.push([Math.min(m.start, o.start), Math.max(m.end, o.end)]);
      }
    }
  }
  for (let changed = true; changed;) {
    changed = false;
    ranges = ranges.map(([start, end]) => {
      const inside = all.filter((h) => {
        const [rs, re] = owners.reach(h);
        return rs <= end && re >= start;
      });
      let s = Math.min(start, ...inside.map((h) => h.start));
      let e = Math.max(end, ...inside.map((h) => h.end));
      [s, e] = owners.widen(s, e, inside);
      if (s !== start || e !== end) changed = true;
      return [s, e];
    });
    ranges.sort((a, b) => a[0] - b[0]);
    const joined: [number, number][] = [];
    for (const r of ranges) {
      const last = joined[joined.length - 1];
      if (last !== undefined && r[0] <= last[1]) {
        if (r[1] > last[1]) last[1] = r[1];
        changed = true;
      } else joined.push([r[0], r[1]]);
    }
    if (joined.length !== ranges.length) changed = true;
    ranges = joined;
  }
  return ranges;
}

/** Whether a hunk lies within base lines `start` to `end`, an insertion at either end included. */
const within = (h: Hunk, start: number, end: number) => h.start >= start && h.end <= end;

/** What one side has in place of base lines `start` to `end`, and where that starts in the side. */
function sideOf(base: readonly string[], hunks: readonly Hunk[], start: number, end: number) {
  let from = start;
  const inside: Hunk[] = [];
  for (const h of hunks) {
    if (within(h, start, end)) inside.push({ ...h, start: h.start - start, end: h.end - start });
    else if (h.start < start) from += h.lines.length - (h.end - h.start);
  }
  return { from, lines: apply(base.slice(start, end), inside) };
}

/**
 * SUC-08 in R2, step 6: applies the chosen side's lines inside each conflict and both sides' hunks
 * elsewhere, then checks the result (step 7): it must read as the base blocks, with each changed
 * range read as the side it comes from reads it. A choice is needed for every conflict.
 */
export function resolveConflicts(
  sources: { base: string; ours: string; theirs: string },
  conflicts: readonly Conflict[],
  choices: readonly Choice[],
  reader: Reader,
): MergeOutcome {
  const fail = { ok: false, reason: "shape" } as const;
  if (choices.length !== conflicts.length) return fail;
  const { base, ours, theirs } = sources;
  const baseLines = base.split("\n");
  const mine = diffLines(baseLines, ours.split("\n"));
  const other = diffLines(baseLines, theirs.split("\n"));
  if (mine === null || other === null) return { ok: false, reason: "too-different" };
  const baseBlocks = reader.read(base);
  const owners = new LineOwners(baseLines, baseBlocks);
  const outside = (h: Hunk) => !conflicts.some((c) => within(h, c.start, c.end));
  const theirsOnly = other.filter((h) => outside(h) && !mine.some((m) => sameHunk(m, h)));
  const sides = { ours: { source: ours, hunks: mine }, theirs: { source: theirs, hunks: other } };
  // Each changed range: base lines, the side it comes from, and where it lies in that side.
  const regions: { start: number; end: number; side: Choice; from: number; length: number }[] = [];
  const add = (side: Choice, h: Hunk) => {
    // A hunk that inserts, deletes or changes blank lines changes the blocks it reaches and
    // the blocks next to them: deleting a blank line joins its neighbours.
    const [rs, re] = owners.reach(h);
    const near = owners.structural(h) ? 1 : 0;
    const [start, end] = owners.widen(Math.max(0, rs - near), re + near, [h]);
    const last = regions[regions.length - 1];
    if (last !== undefined && last.side === side && start <= last.end) {
      last.end = Math.max(last.end, end);
    } else regions.push({ start, end, side, from: 0, length: 0 });
  };
  const changes: { hunk: Hunk; side: Choice | Conflict }[] = [
    ...mine.filter(outside).map((hunk) => ({ hunk, side: "ours" as Choice })),
    ...theirsOnly.map((hunk) => ({ hunk, side: "theirs" as Choice })),
    ...conflicts.map((c, i) => ({
      hunk: { start: c.start, end: c.end, lines: c[choices[i]].lines },
      side: c,
    })),
  ].sort((a, b) => a.hunk.start - b.hunk.start || a.hunk.end - b.hunk.end);
  for (const { hunk, side } of changes) {
    if (typeof side === "string") add(side, hunk);
    else {regions.push({
        start: side.start,
        end: side.end,
        side: choices[conflicts.indexOf(side)],
        from: 0,
        length: 0,
      });}
  }
  for (let i = 1; i < regions.length; i++) {
    if (regions[i].start < regions[i - 1].end) return fail;
  }
  for (const r of regions) {
    const { from, lines } = sideOf(baseLines, sides[r.side].hunks, r.start, r.end);
    r.from = from;
    r.length = lines.length;
  }
  const merged = apply(baseLines, changes.map((c) => c.hunk)).join("\n");
  // Step 7: the blocks the result must have.
  const read = { ours: reader.read(ours), theirs: reader.read(theirs) };
  const expected: string[] = [];
  let next = 0;
  const emit = (r: typeof regions[number]) => {
    const { source } = sides[r.side];
    for (const b of read[r.side]) {
      if (b.range.startLine >= r.from && b.range.endLine < r.from + r.length) {
        expected.push(key(source, b));
      }
    }
  };
  for (const b of baseBlocks) {
    while (next < regions.length && regions[next].start <= b.range.startLine) {
      emit(regions[next++]);
    }
    const r = regions[next - 1];
    if (r !== undefined && b.range.startLine < r.end) continue;
    expected.push(key(base, b));
  }
  while (next < regions.length) emit(regions[next++]);
  const mergedBlocks = reader.read(merged);
  if (!sameKeys(expected, keys(merged, mergedBlocks))) return fail;
  const known = new Set([
    ...keys(base, baseBlocks),
    ...keys(theirs, read.theirs),
    "hidden\0//-",
  ]);
  if (mergedBlocks.some((b) => isReadOnly(b) && !known.has(key(merged, b)))) return fail;
  return { ok: true, merged };
}

function apply<T>(
  base: readonly T[],
  hunks: readonly { start: number; end: number; lines: T[] }[],
): T[] {
  // A loop, not push(...slice): spreading a long slice into arguments overflows the stack.
  const out: T[] = [];
  let at = 0;
  for (const h of hunks) {
    for (let i = at; i < h.start; i++) out.push(base[i]);
    for (const line of h.lines) out.push(line);
    at = h.end;
  }
  for (let i = at; i < base.length; i++) out.push(base[i]);
  return out;
}

/** A block as the post-check compares it: its kind and its bytes. */
function key(source: string, b: Block): string {
  return b.kind + "\0" + source.slice(b.range.start, b.range.end);
}

function keys(source: string, blocks: readonly Block[]): string[] {
  return blocks.map((b) => key(source, b));
}

function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((k, i) => k === b[i]);
}

/**
 * A block the writer cannot edit: the kinds the writer keeps as fixed blocks (C-02 to C-10). The
 * R2 kinds (C-11 to C-15) are editable, as `SourceWriter` treats them.
 */
function isReadOnly(b: Block): boolean {
  switch (b.kind) {
    case "paragraph":
    case "heading":
      return b.content === null;
    case "item":
    case "admonition":
    case "fence":
    case "code":
    case "table":
    case "image":
      return false;
    default:
      return true;
  }
}

/** One version as the post-check sees it: its blocks and its hunks against the base. */
interface Side {
  source: string;
  blocks: Block[];
  hunks: readonly Hunk[];
}

/**
 * The block changes of one side, found through its line hunks: a base block that no hunk touches
 * must read the same at its new place; the blocks between two such blocks replace the base blocks
 * between them. Null when a block that no hunk touches reads differently.
 */
function blockHunks(base: Side, side: Side): Hunk[] | null {
  const at = new Map(side.blocks.map((b, i) => [b.range.startLine, i]));
  const anchors: [number, number][] = [[-1, -1]];
  for (let i = 0; i < base.blocks.length; i++) {
    const { startLine, endLine } = base.blocks[i].range;
    const touched = side.hunks.some((h) =>
      h.start === h.end
        ? startLine < h.start && h.start <= endLine
        : h.start <= endLine && startLine < h.end
    );
    if (touched) continue;
    const j = at.get(moved(side.hunks, startLine));
    if (j === undefined || key(side.source, side.blocks[j]) !== key(base.source, base.blocks[i])) {
      return null;
    }
    anchors.push([i, j]);
  }
  anchors.push([base.blocks.length, side.blocks.length]);
  const hunks: Hunk[] = [];
  for (let a = 1; a < anchors.length; a++) {
    const [pb, ps] = anchors[a - 1], [nb, ns] = anchors[a];
    if (nb - pb > 1 || ns - ps > 1) {
      hunks.push({
        start: pb + 1,
        end: nb,
        lines: keys(side.source, side.blocks.slice(ps + 1, ns)),
      });
    }
  }
  return hunks;
}

/** Where an untouched base line lies in the side's version. */
function moved(hunks: readonly Hunk[], line: number): number {
  let shift = 0;
  for (const h of hunks) {
    if (h.end <= line) {
      shift += h.lines.length - (h.end - h.start);
    }
  }
  return line + shift;
}

/**
 * SUC-08 step 7: the base blocks with both sides' block changes applied, or null when the block
 * changes of the two sides touch the same block or the same place.
 */
function mergeBlocks(base: Side, ours: Side, theirs: Side): string[] | null {
  const mine = blockHunks(base, ours), other = blockHunks(base, theirs);
  if (mine === null || other === null) return null;
  const taken = other.filter((h) => !mine.some((m) => sameHunk(m, h)));
  // Two block changes meet when they share a block. Step 5 already refused two insertions at one
  // place and an insertion right before a changed block.
  const meets = (a: Hunk, b: Hunk) => a.start < b.end && b.start < a.end;
  if (mine.some((m) => taken.some((o) => meets(m, o)))) {
    return null;
  }
  return apply(
    keys(base.source, base.blocks),
    [...mine, ...taken].sort((a, b) => a.start - b.start || a.end - b.end),
  );
}
