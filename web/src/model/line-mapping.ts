/**
 * BR-05 and SPEC-23: maps the words of an edited paragraph to its original lines.
 *
 * Words are compared, not whitespace. The editor keeps as many old words as possible; of those
 * alignments it takes the one that changes the fewest lines, then the one keeping the earliest old
 * words. New words that replace deleted words take their place; pure insertions follow the
 * preceding old word on its line.
 */

/** A word of a changed line: an old word of that line (by index) or a typed word. */
export type Piece = { kept: number } | { typed: string };

/** Per original line: unchanged, or its new words (empty: the line is removed). */
export type LinePlan = "unchanged" | Piece[];

type Op = { keep: number } | { drop: number } | { add: string };

export function mapWords(oldLines: string[][], newWords: string[]): LinePlan[] {
  const where = oldLines.flatMap((line, l) => line.map((_, w) => ({ line: l, word: w })));
  const oldWords = oldLines.flat();
  const pieces: Piece[][] = oldLines.map(() => []);
  const changed = oldLines.map(() => false);
  let previous = -1;
  for (const hunk of hunks(align(oldWords, newWords, where.map((w) => w.line)))) {
    if ("keep" in hunk) {
      const at = where[hunk.keep];
      pieces[at.line].push({ kept: at.word });
      previous = hunk.keep;
      continue;
    }
    const target = hunk.drops.length > 0
      ? where[hunk.drops[0]].line
      : previous >= 0
      ? where[previous].line
      : 0;
    for (const d of hunk.drops) changed[where[d].line] = true;
    if (hunk.adds.length > 0) changed[target] = true;
    pieces[target].push(...hunk.adds.map((typed) => ({ typed })));
    if (hunk.drops.length > 0) previous = hunk.drops[hunk.drops.length - 1];
  }
  return pieces.map((p, l) => changed[l] ? p : "unchanged");
}

type Hunk = { keep: number } | { drops: number[]; adds: string[] };

function hunks(ops: Op[]): Hunk[] {
  const result: Hunk[] = [];
  let open: { drops: number[]; adds: string[] } | null = null;
  for (const op of ops) {
    if ("keep" in op) {
      if (open) result.push(open);
      open = null;
      result.push(op);
      continue;
    }
    open ??= { drops: [], adds: [] };
    if ("drop" in op) open.drops.push(op.drop);
    else open.adds.push(op.add);
  }
  if (open) result.push(open);
  return result;
}

const KEEP = 0;
const DROP = 1;
const PENDING = 2; // typed words after a kept word, not yet joined to a hunk with a dropped word
const WORD = 1 << 13; // a word costs more than any number of changed lines

/**
 * Keeps as many words as possible; among those alignments, changes the fewest lines; among those,
 * keeps the earliest old words. Whole lines at the start and end that match are kept up front.
 */
function align(a: string[], b: string[], lineOf: number[]): Op[] {
  const startsLine = (k: number) => k === 0 || k === a.length || lineOf[k] !== lineOf[k - 1];
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  while (!startsLine(p)) p--;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  while (!startsLine(a.length - s)) s--;
  const n = a.length - s;
  const m = b.length - s;
  const sameLine = (i: number) => i === 0 || lineOf[i] === lineOf[i - 1];
  const cols = m - p + 1;
  const cost = new Int32Array((n - p + 1) * cols * 6);
  const at = (i: number, j: number, mode: number, ch: number) =>
    (((i - p) * cols + (j - p)) * 3 + mode) * 2 + ch;

  /** The moves from a state, best first on ties: keep, drop, add. */
  const moves = (i: number, j: number, mode: number, ch: number) => {
    const list: { op: Op; cost: number; next: [number, number, number, number] }[] = [];
    const chHere = sameLine(i) ? ch : 0;
    if (i < n && j < m && a[i] === b[j]) {
      const charge = mode === PENDING && ch === 0 ? 1 : 0;
      const next = mode === PENDING ? (sameLine(i) ? 1 : 0) : chHere;
      list.push({ op: { keep: i }, cost: charge, next: [i + 1, j + 1, KEEP, next] });
    }
    if (i < n) {
      list.push({ op: { drop: i }, cost: WORD + (chHere ? 0 : 1), next: [i + 1, j, DROP, 1] });
    }
    if (j < m) {
      const next = mode === DROP ? DROP : PENDING;
      list.push({ op: { add: b[j] }, cost: WORD, next: [i, j + 1, next, ch] });
    }
    return list;
  };

  for (let i = n; i >= p; i--) {
    for (let j = m; j >= p; j--) {
      for (let mode = 0; mode < 3; mode++) {
        for (let ch = 0; ch < 2; ch++) {
          if (i === n && j === m) {
            cost[at(i, j, mode, ch)] = mode === PENDING && ch === 0 ? 1 : 0;
            continue;
          }
          let best = Number.MAX_SAFE_INTEGER;
          for (const mv of moves(i, j, mode, ch)) {
            best = Math.min(best, mv.cost + cost[at(...mv.next)]);
          }
          cost[at(i, j, mode, ch)] = best;
        }
      }
    }
  }

  const ops: Op[] = [];
  for (let i = 0; i < p; i++) ops.push({ keep: i });
  let state: [number, number, number, number] = [p, p, KEEP, 0];
  while (state[0] < n || state[1] < m) {
    const target = cost[at(...state)];
    const mv = moves(...state).find((x) => x.cost + cost[at(...x.next)] === target)!;
    ops.push(mv.op);
    state = mv.next;
  }
  for (let i = n; i < a.length; i++) ops.push({ keep: i });
  return ops;
}
