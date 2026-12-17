/**
 * Canonical writer (VR-15, ADR-008): writes a new or changed unit from its runs. It reads its own
 * output back (VR-14) and returns null rather than write a unit that would not read back as its
 * runs; the editor then refuses the edit (REQ-075).
 */
import { encodeWord } from "./escapes.ts";
import {
  isMarked,
  MARK_NAMES,
  type MarkName,
  normaliseRuns,
  readInline,
  type Run,
  unitKey,
} from "./inline.ts";

type Node =
  | { kind: "text"; text: string }
  | { kind: "atom"; source: string }
  | { kind: "link"; target: string; text: string }
  | { kind: "span"; mark: MarkName; children: Node[] };

const DELIMITER: Record<MarkName, string> = { strong: "*", emphasis: "_", monospace: "`" };
/** VR-15 rule 4: what may follow a link, or an atom ending in `]`, without `{empty}`. */
const AFTER_BRACKET = " .,;:!?)";
const EMPTY = "{empty}";

export function writeUnit(runs: readonly Run[]): string | null {
  const unit = normaliseRuns(runs);
  if (unit.length === 0) return "";
  const only = unit[0];
  if (unit.length === 1 && "text" in only && !isMarked(only.marks)) return encodeWord(only.text);
  const tree = build(unit, 0, unit.length, new Set());
  if (tree === null) return null;
  const spans = countSpans(tree);
  const want = unitKey(unit);
  // VR-15 rule 2: constrained marks, unless the unit then reads back differently; the fewest
  // unconstrained spans win. Beyond MAX_SEARCH spans, they turn unconstrained one by one.
  for (const unconstrained of forms(spans)) {
    const written = render(tree, unconstrained);
    if (readsBackAs(written, want)) return written;
  }
  return null;
}

const MAX_SEARCH = 6;

/** Delimiter forms to try: by number of unconstrained spans, then in order. */
function* forms(spans: number): Generator<boolean[]> {
  if (spans > MAX_SEARCH) {
    const form = new Array<boolean>(spans).fill(false);
    yield [...form];
    for (let k = 0; k < spans; k++) {
      form[k] = true;
      yield [...form];
    }
    return;
  }
  const masks = Array.from({ length: 1 << spans }, (_, m) => m);
  const ones = (m: number) => m.toString(2).replace(/0/g, "").length;
  masks.sort((a, b) => ones(a) - ones(b) || a - b);
  for (const m of masks) yield Array.from({ length: spans }, (_, k) => (m & (1 << k)) !== 0);
}

function readsBackAs(written: string, want: string): boolean {
  const back = readInline([written]);
  return back !== null && back.units.length === 1 && back.units[0].raw === written &&
    unitKey(back.units[0].runs) === want;
}

/** VR-15 rule 1: the mark that runs longest from the current position is the outer span. */
function build(runs: readonly Run[], from: number, to: number, open: Set<MarkName>): Node[] | null {
  const nodes: Node[] = [];
  for (let i = from; i < to;) {
    const r = runs[i];
    const pending = MARK_NAMES.filter((m) => r.marks[m] && !open.has(m));
    if (pending.length === 0) {
      const leaf = toLeaf(r, open);
      if (leaf === null) return null;
      nodes.push(leaf);
      i++;
      continue;
    }
    let best = pending[0];
    let bestEnd = extent(runs, i, to, best);
    for (const m of pending.slice(1)) {
      const end = extent(runs, i, to, m);
      if (end > bestEnd) [best, bestEnd] = [m, end];
    }
    const children = build(runs, i, bestEnd, new Set([...open, best]));
    if (children === null) return null;
    nodes.push({ kind: "span", mark: best, children });
    i = bestEnd;
  }
  return nodes;
}

function extent(runs: readonly Run[], from: number, to: number, mark: MarkName): number {
  let j = from;
  while (j < to && runs[j].marks[mark]) j++;
  return j;
}

function toLeaf(r: Run, open: Set<MarkName>): Node | null {
  if ("atom" in r) return { kind: "atom", source: r.atom };
  if (r.marks.link === undefined) return { kind: "text", text: r.text };
  // BR-22: link text has no other formatting.
  if (open.size > 0) return null;
  return { kind: "link", target: r.marks.link, text: r.text };
}

function countSpans(nodes: Node[]): number {
  return nodes.reduce(
    (n, node) => n + (node.kind === "span" ? 1 + countSpans(node.children) : 0),
    0,
  );
}

interface Piece {
  text: string;
  /** A delimiter backtick (VR-15 rule 5). */
  role?: "backtick";
}

function render(tree: Node[], unconstrained: boolean[]): string {
  const pieces: Piece[] = [];
  let span = 0;
  const walk = (nodes: Node[]) => {
    for (const node of nodes) {
      switch (node.kind) {
        case "text":
          pieces.push({ text: escapeText(node.text) });
          break;
        case "atom":
          pieces.push({ text: node.source });
          break;
        case "link":
          pieces.push({ text: linkSource(node.target, node.text) });
          break;
        case "span": {
          const ch = DELIMITER[node.mark];
          const delimiter = unconstrained[span++] ? ch + ch : ch;
          const role = ch === "`" ? "backtick" : undefined;
          pieces.push({ text: delimiter, role });
          walk(node.children);
          pieces.push({ text: delimiter, role });
        }
      }
    }
  };
  walk(tree);
  return join(pieces.filter((p) => p.text !== ""));
}

/**
 * VR-15 rules 4 and 5: `{empty}` after a link or an atom ending in `]` that more text follows (else
 * Asciidoctor may read the brackets as a role), and between a backtick and a quote.
 */
function join(pieces: Piece[]): string {
  let out = "";
  pieces.forEach((p, k) => {
    const prev = pieces[k - 1];
    if (prev) {
      const before = prev.text[prev.text.length - 1];
      const next = p.text[0];
      const gluedBracket = before === "]" && !AFTER_BRACKET.includes(next);
      const quoteBacktick = (prev.role === "backtick" && `'"`.includes(next)) ||
        (p.role === "backtick" && `'"`.includes(before));
      if (gluedBracket || quoteBacktick) out += EMPTY;
    }
    out += p.text;
  });
  return out;
}

/** VR-15 rule 6: text escaped per word as in VR-11 rules 1 and 2. */
function escapeText(text: string): string {
  return text.split(/(\s+)/).map((part, i) => i % 2 === 1 ? part : encodeWord(part)).join("");
}

/** VR-15 rule 3. */
export function linkSource(target: string, text: string): string {
  const shown = text === target ? "" : text;
  return /^https?:\/\//.test(target) ? `${target}[${shown}]` : `link:${target}[${shown}]`;
}
