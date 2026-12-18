/**
 * Inline model (ADR-008) and inline reader (VR-14).
 *
 * The reader follows Asciidoctor's own order of substitutions instead of a grammar of its own:
 * passthroughs first, then the quote passes in Asciidoctor's order with Asciidoctor's boundary
 * rules, then inline atoms, links and text. It accepts a text only if every character is read by
 * one of these rules; anything else keeps the block read-only. Every pass is linear in the length
 * of the text (round-trip-r1.feature: The inline reader runs in linear time).
 */

export type MarkName = "strong" | "emphasis" | "monospace";

export interface Marks {
  readonly strong?: true;
  readonly emphasis?: true;
  readonly monospace?: true;
  /** Link target; a link carries no other mark (BR-22). */
  readonly link?: string;
}

/** Text with marks, or an inline atom (BR-23) that shows and keeps its source. */
export type Run =
  | { readonly text: string; readonly marks: Marks }
  | { readonly atom: string; readonly marks: Marks };

/** The source between two whitespace characters outside formatted spans, on one line. */
export interface Unit {
  /** Line within the block, counted from 0. */
  readonly line: number;
  /** Columns in that line, end exclusive. */
  readonly start: number;
  readonly end: number;
  readonly raw: string;
  readonly runs: readonly Run[];
}

export interface Inline {
  readonly units: readonly Unit[];
  /** Display: the units with the whitespace between them; lines are joined by one space. */
  readonly runs: readonly Run[];
}

export const MARK_NAMES: readonly MarkName[] = ["strong", "emphasis", "monospace"];

export function sameMarks(a: Marks, b: Marks): boolean {
  return a.strong === b.strong && a.emphasis === b.emphasis && a.monospace === b.monospace &&
    a.link === b.link;
}

export function isMarked(m: Marks): boolean {
  return m.strong === true || m.emphasis === true || m.monospace === true || m.link !== undefined;
}

/** Drops empty text runs and joins neighbouring text runs with the same marks. */
export function normaliseRuns(runs: readonly Run[]): Run[] {
  const out: Run[] = [];
  for (const r of runs) {
    if ("text" in r && r.text === "") continue;
    const last = out[out.length - 1];
    if (last && "text" in last && "text" in r && sameMarks(last.marks, r.marks)) {
      out[out.length - 1] = { text: last.text + r.text, marks: last.marks };
    } else out.push(r);
  }
  return out;
}

/** Splits display runs into the runs of their units: at whitespace in text without marks. */
export function toUnits(runs: readonly Run[]): Run[][] {
  const units: Run[][] = [];
  let current: Run[] = [];
  const close = () => {
    const unit = normaliseRuns(current);
    if (unit.length > 0) units.push(unit);
    current = [];
  };
  for (const r of runs) {
    if ("atom" in r || isMarked(r.marks)) {
      current.push(r);
      continue;
    }
    r.text.split(/([ \t]+)/).forEach((part, i) => {
      if (i % 2 === 1) close();
      else if (part !== "") current.push({ text: part, marks: r.marks });
    });
  }
  close();
  return units;
}

/**
 * Identity of a unit (ADR-008): a plain word is its text, as in R0, so text-only edits align as
 * before; any other unit is its runs. NUL never occurs in a word (VR-14 refuses controls).
 */
export function unitKey(runs: readonly Run[]): string {
  const only = runs[0];
  if (runs.length === 1 && "text" in only && !isMarked(only.marks)) return only.text;
  return "\u0000" + JSON.stringify(runs.map(canonicalRun));
}

function canonicalRun(r: Run): unknown[] {
  const m = r.marks;
  const marks = [m.strong ? 1 : 0, m.emphasis ? 1 : 0, m.monospace ? 1 : 0, m.link ?? null];
  return "atom" in r ? ["a", r.atom, marks] : ["t", r.text, marks];
}

/** Display text: run texts and atom sources (SUC-07). */
export function runText(runs: readonly Run[]): string {
  return runs.map((r) => "atom" in r ? r.atom : r.text).join("");
}

class Unreadable extends Error {}

function fail(): never {
  throw new Unreadable();
}

/** VR-14: the inline content of a block's lines, or null if any character is not understood. */
export function readInline(lines: readonly string[]): Inline | null {
  try {
    return new InlineReader(lines.join("\n")).read();
  } catch (e) {
    if (e instanceof Unreadable) return null;
    throw e;
  }
}

// Asciidoctor's word characters (CC_WORD): letters, letter numbers, digits, connector punctuation.
const WORD_CHAR = /[\p{L}\p{Nl}\p{Nd}\p{Pc}]/u;
const SPACE_CHAR = /\s/;
function isWord(c: string | undefined): boolean {
  if (c === undefined) return false;
  const code = c.charCodeAt(0);
  if (code >= 128) return WORD_CHAR.test(c);
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) ||
    code === 95;
}
/** JavaScript's `\s`, as Asciidoctor.js's regular expressions see it. */
function isSpace(c: string | undefined): boolean {
  if (c === undefined) return false;
  const code = c.charCodeAt(0);
  return code === 32 || (code >= 9 && code <= 13) || (code >= 0xa0 && SPACE_CHAR.test(c));
}

/** Marks of the open spans, as a bit set: strong 1, emphasis 2, monospace 4. */
const MARK_BIT: Record<MarkName, number> = { strong: 1, emphasis: 2, monospace: 4 };
const MARKS_OF: readonly Marks[] = Array.from({ length: 8 }, (_, bits) => {
  const m: { strong?: true; emphasis?: true; monospace?: true } = {};
  if (bits & 1) m.strong = true;
  if (bits & 2) m.emphasis = true;
  if (bits & 4) m.monospace = true;
  return Object.freeze(m);
});
/** Characters Asciidoctor never sees as such: `<`, `>` and `&` become entities ending in `;`. */
const ENTITY_ENDS = "<>&";
/** Asciidoctor's placeholder for an extracted passthrough, and our stand-in for an HTML tag. */
const PASSTHROUGH = "\u0096";
const TAG = "\u0002";

interface QuotePass {
  mark: MarkName;
  char: string;
  /** Excluded before a constrained opening mark (besides word characters). */
  before: string;
  /** Excluded after a constrained closing mark (besides word characters). */
  after: string;
}

// Asciidoctor's QUOTE_SUBS, in its order, for the marks of R1 (mark, superscript and subscript
// characters are refused as text; curved quotes are refused by the backtick rule).
const STRONG: QuotePass = { mark: "strong", char: "*", before: ";:}", after: "" };
const MONO: QuotePass = { mark: "monospace", char: "`", before: ";:\"'`}", after: "\"'`" };
const EMPHASIS: QuotePass = { mark: "emphasis", char: "_", before: ";:}", after: "" };

interface Span {
  mark: MarkName;
  open: number;
  close: number;
  /** Length of each delimiter: 1 constrained, 2 unconstrained. */
  size: number;
}

interface Passthrough {
  end: number;
  /** Text of an R0 escape; undefined for a `pass:[]` atom. */
  text?: string;
}

const ESCAPE = /\+\+([^+\s]+)\+\+/y;
const PASS_MACRO = /pass:(?:[a-z]+(?:,[a-z-]+)*)?\[([^\]\n]*)\]/y;
const ATTRIBUTE = /\{([\p{L}\p{Nl}\p{Nd}\p{Pc}][\p{L}\p{Nl}\p{Nd}\p{Pc}-]*)\}/uy;
const ANCHOR = /\[\[[\p{L}\p{Nl}_:][\p{L}\p{Nl}\p{Nd}\p{Pc}\-:.]*(?:,[^\n\]]*)?\]\]/uy;
const XREF_START = /[\p{L}\p{Nl}\p{Nd}\p{Pc}#/.:{]/u;
const MACRO = /(xref|image|anchor|menu|footnote|kbd|btn):/y;
const NEEDS_TARGET = new Set(["xref", "image", "anchor", "menu"]);
const ENTITY = /&(?:[a-zA-Z][a-zA-Z]+\d{0,2}|#\d\d\d{0,4}|#x[\da-fA-F][\da-fA-F][\da-fA-F]{0,3});/y;
const WEB_LINK = /https?:\/\//y;
const LINK_SCHEME = /(?:https?|file|ftp|irc)$/;
const TEXT_REFUSED = "*_`+{}[]\\#^~@|";
// deno-lint-ignore no-control-regex -- VR-14 refuses control characters on purpose
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;
/**
 * Sequences Asciidoctor replaces in a link target too: typographic replacements and entity
 * references (`->` and `=>` cannot occur, `>` is refused). Fagan C-01 (R1 review).
 */
const REPLACED_IN_TARGET = /--|\.\.\.|\((C|R|TM)\)|&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i;

/** VR-12 without `_` and `~`, which Asciidoctor would read as markup in a target (F-04). */
const TARGET = /^[A-Za-z0-9.:/?#@!&()%,;=-]+$/;
/** VR-13: characters link text must not contain. */
const LINK_TEXT_REFUSED =
  // deno-lint-ignore no-control-regex -- VR-13 refuses control characters on purpose
  /[*_`#+{}[\]<>\\|^~@&="\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]|:\/\//;

export function isReadableTarget(target: string): boolean {
  return target.length <= 2048 && TARGET.test(target) && target.split("#").length <= 2 &&
    !REPLACED_IN_TARGET.test(target);
}

export function isPlainLinkText(text: string): boolean {
  return text.trim() !== "" && !refusedInLinkText(text);
}

/** VR-13: whether `text` has a character link text must not contain (spaces are allowed). */
export function refusedInLinkText(text: string): boolean {
  return LINK_TEXT_REFUSED.test(text);
}

class InlineReader {
  private readonly n: number;
  /** The text as the quote passes see it. */
  private readonly vis: string[];
  private readonly passthroughs = new Map<number, Passthrough>();
  private readonly opaque: Uint8Array;
  private readonly spans: Span[] = [];
  /** Delimiter at a position: 0 none, else 2 × span index + 1 (opens) or + 2 (closes). */
  private delimiters!: Int32Array;
  /** Number of delimiter characters before each position. */
  private delimiterCount!: Int32Array;
  /** Next position at or after i with whitespace, `[` or `]`, or n. */
  private stop!: Int32Array;
  /** Next position at or after i with `]` or a line break, or n. */
  private bracketEnd!: Int32Array;

  constructor(private readonly src: string) {
    this.n = src.length;
    this.vis = src.split(""); // UTF-16 code units, as Asciidoctor.js sees them
    this.opaque = new Uint8Array(this.n);
  }

  read(): Inline {
    if (CONTROL.test(this.src)) fail();
    this.extractPassthroughs();
    if (this.src.includes("`")) this.refuseCurvedQuotes();
    for (const pass of [STRONG, MONO, EMPHASIS]) {
      if (!this.src.includes(pass.char)) continue;
      this.unconstrained(pass.mark, pass.char);
      this.constrained(pass);
    }
    this.checkSpans();
    this.refuseMenus();
    this.index();
    return this.tokenise();
  }

  /** Asciidoctor extracts passthroughs before any other substitution. */
  private extractPassthroughs(): void {
    for (let i = 0; i < this.n;) {
      const c = this.src[i];
      let m: RegExpExecArray | null = null;
      if (c === "+") {
        ESCAPE.lastIndex = i;
        m = ESCAPE.exec(this.src);
        // `[text]++…++`: Asciidoctor reads the brackets as the passthrough's role.
        if (m && this.src[i - 1] === "]") fail();
        if (m) this.passthroughs.set(i, { end: i + m[0].length, text: m[1] });
      } else if (c === "p" && this.src.startsWith("pass:", i)) {
        PASS_MACRO.lastIndex = i;
        m = PASS_MACRO.exec(this.src);
        if (m && m[1].endsWith("\\")) fail();
        if (m) this.passthroughs.set(i, { end: i + m[0].length });
      }
      if (!m) {
        i++;
        continue;
      }
      const end = i + m[0].length;
      for (let k = i; k < end; k++) {
        this.vis[k] = PASSTHROUGH;
        this.opaque[k] = 1;
      }
      i = end;
    }
  }

  /** VR-14 rule 5: a backtick next to a quote forms curved quotes or an apostrophe. */
  private refuseCurvedQuotes(): void {
    for (let i = 0; i < this.n; i++) {
      if (this.vis[i] !== "`") continue;
      if (`'"`.includes(this.vis[i - 1] ?? "x") || `'"`.includes(this.vis[i + 1] ?? "x")) fail();
    }
  }

  /** `**…**`, ` ``…`` ` and `__…__`: the next pair of marks closes, whatever surrounds them. */
  private unconstrained(mark: MarkName, ch: string): void {
    const n = this.n;
    const next = new Int32Array(n + 3).fill(-1);
    for (let k = n - 2; k >= 0; k--) {
      next[k] = this.vis[k] === ch && this.vis[k + 1] === ch ? k : next[k + 1];
    }
    for (let s = 0;;) {
      const open = next[s];
      if (open < 0) return;
      const close = open + 3 <= n ? next[open + 3] : -1;
      if (close < 0) return;
      this.refuseRolePrefix(open);
      this.addSpan({ mark, open, close, size: 2 });
      s = close + 2;
    }
  }

  /** `*…*`, `` `…` `` and `_…_`, with Asciidoctor's boundary rules. */
  private constrained(pass: QuotePass): void {
    const { char: ch } = pass;
    const n = this.n;
    const excludedBefore = (c: string | undefined) =>
      c !== undefined && (isWord(c) || pass.before.includes(c) || ENTITY_ENDS.includes(c));
    const excludedAfter = (c: string | undefined) =>
      c !== undefined && (isWord(c) || pass.after.includes(c));
    const nextClose = new Int32Array(n + 2).fill(-1);
    for (let k = n - 1; k >= 0; k--) {
      const candidate = this.vis[k] === ch && k >= 1 && !isSpace(this.vis[k - 1]) &&
        !excludedAfter(this.vis[k + 1]);
      nextClose[k] = candidate ? k : nextClose[k + 1];
    }
    let s = 0;
    for (let open = 0; open < n;) {
      const opens = this.vis[open] === ch &&
        (open === 0 || (open - 1 >= s && !excludedBefore(this.vis[open - 1]))) &&
        open + 1 < n && !isSpace(this.vis[open + 1]);
      if (!opens) {
        open++;
        continue;
      }
      const close = open + 2 < n ? nextClose[open + 2] : -1;
      if (close < 0) return;
      this.refuseRolePrefix(open);
      this.addSpan({ mark: pass.mark, open, close, size: 1 });
      s = close + 1;
      open = close + 1;
    }
  }

  /**
   * `[role]` before a mark changes its meaning; such text stays read-only. A backslash before a
   * mark needs no check here: TEXT_REFUSED refuses it as text.
   */
  private refuseRolePrefix(open: number): void {
    if (this.vis[open - 1] === "]") fail();
  }

  private addSpan(span: Span): void {
    this.spans.push(span);
    for (let k = 0; k < span.size; k++) {
      this.vis[span.open + k] = TAG;
      this.vis[span.close + k] = TAG;
    }
  }

  /** Spans nest properly, never in one of their own kind, and never cross a line. */
  private checkSpans(): void {
    const spans = [...this.spans].sort((a, b) => a.open - b.open);
    this.spans.splice(0, this.spans.length, ...spans);
    this.delimiters = new Int32Array(this.n);
    const stack: Span[] = [];
    for (const [k, span] of spans.entries()) {
      while (stack.length > 0 && stack[stack.length - 1].close < span.open) stack.pop();
      const outer = stack[stack.length - 1];
      if (outer && span.close + span.size > outer.close) fail();
      if (stack.some((s) => s.mark === span.mark)) fail();
      if (this.src.slice(span.open, span.close).includes("\n")) fail();
      stack.push(span);
      this.delimiters[span.open] = 2 * k + 1;
      this.delimiters[span.close] = 2 * k + 2;
    }
  }

  /** Asciidoctor reads `"File > Save"` as a menu when experimental macros are on. */
  private refuseMenus(): void {
    let q = this.src.indexOf('"');
    while (q >= 0) {
      const q2 = this.src.indexOf('"', q + 1);
      if (q2 < 0) return;
      const inner = this.src.slice(q + 1, q2);
      if ((isWord(inner[0]) || inner[0] === "&") && /[ \n]>[ \n]/.test(inner)) fail();
      q = q2;
    }
  }

  private index(): void {
    const n = this.n;
    this.delimiterCount = new Int32Array(n + 1);
    for (let k = 0; k < n; k++) {
      this.delimiterCount[k + 1] = this.delimiterCount[k] + (this.vis[k] === TAG ? 1 : 0);
    }
    this.stop = new Int32Array(n + 1).fill(n);
    this.bracketEnd = new Int32Array(n + 1).fill(n);
    for (let k = n - 1; k >= 0; k--) {
      const c = this.src[k];
      this.stop[k] = isSpace(c) || c === "[" || c === "]" ? k : this.stop[k + 1];
      this.bracketEnd[k] = c === "]" || c === "\n" ? k : this.bracketEnd[k + 1];
    }
  }

  /** A piece [from, to) must hold no delimiter and no passthrough. */
  private whole(from: number, to: number): void {
    if (this.delimiterCount[to] - this.delimiterCount[from] > 0) fail();
    for (let k = from; k < to; k++) if (this.opaque[k]) fail();
  }

  private tokenise(): Inline {
    const src = this.src;
    const units: Unit[] = [];
    const display: Run[] = [];
    let bits = 0;
    let runs: Run[] | null = null;
    // Text of the run being built, with the marks it has.
    let text = "";
    let textBits = 0;
    let unitStart = 0;
    let line = 0;
    let lineStart = 0;
    let lastEnd = -1;
    const flush = () => {
      if (text !== "") runs!.push({ text, marks: MARKS_OF[textBits] });
      text = "";
    };
    const addText = (t: string) => {
      if (textBits !== bits) flush();
      textBits = bits;
      text += t;
    };
    const add = (run: Run) => {
      flush();
      runs!.push(run);
    };
    const begin = (i: number) => {
      if (runs !== null) return;
      runs = [];
      unitStart = i;
    };
    const end = (i: number) => {
      if (runs === null) return;
      flush();
      const unitRuns = normaliseRuns(runs);
      runs = null;
      if (unitRuns.length === 0) return;
      if (lastEnd >= 0) {
        const gap = lastEnd < lineStart ? " " : src.slice(lastEnd, unitStart);
        display.push({ text: /^[ \t]+$/.test(gap) ? gap : " ", marks: {} });
      }
      display.push(...unitRuns);
      const raw = src.slice(unitStart, i);
      units.push({ line, start: unitStart - lineStart, end: i - lineStart, raw, runs: unitRuns });
      lastEnd = i;
    };

    for (let i = 0; i < this.n;) {
      const c = src[i];
      const d = this.delimiters[i];
      if (d > 0) {
        begin(i);
        const span = this.spans[(d - 1) >> 1];
        bits ^= MARK_BIT[span.mark];
        i += span.size;
        continue;
      }
      if (c === "\n" || ((c === " " || c === "\t") && bits === 0)) {
        end(i);
        if (c === "\n") {
          line++;
          lineStart = i + 1;
        }
        i++;
        continue;
      }
      begin(i);
      if (this.opaque[i]) {
        const pass = this.passthroughs.get(i)!;
        if (pass.text === undefined) add({ atom: src.slice(i, pass.end), marks: MARKS_OF[bits] });
        else addText(pass.text);
        i = pass.end;
        continue;
      }
      if (c === " " || c === "\t") {
        addText(c);
        i++;
        continue;
      }
      const escape = c === "{" ? this.attributeEscape(i) : null;
      if (escape) {
        addText(escape.text);
        i = escape.end;
        continue;
      }
      const atomEnd = this.atomAt(i);
      if (atomEnd > i) {
        this.whole(i, atomEnd);
        add({ atom: src.slice(i, atomEnd), marks: MARKS_OF[bits] });
        i = atomEnd;
        continue;
      }
      const link = bits === 0 && (i === 0 || isSpace(src[i - 1])) ? this.linkAt(i) : null;
      if (link) {
        this.whole(i, link.end);
        add({ text: link.text, marks: { link: link.target } });
        i = link.end;
        continue;
      }
      this.checkText(i);
      addText(c);
      i++;
    }
    end(this.n);
    return { units, runs: normaliseRuns(display) };
  }

  /** R0 escapes `{plus}` and `{empty}` (VR-11). */
  private attributeEscape(i: number): { text: string; end: number } | null {
    if (this.src.startsWith("{plus}", i)) return { text: "+", end: i + 6 };
    if (this.src.startsWith("{empty}", i)) return { text: "", end: i + 7 };
    return null;
  }

  /** End of the inline atom at i (BR-23, VR-14 rule 2), or -1. Fails where a broken atom starts. */
  private atomAt(i: number): number {
    const src = this.src;
    const c = src[i];
    if (c === "<" && src[i + 1] === "<") {
      if (!XREF_START.test(src[i + 2] ?? "")) fail();
      const close = src.indexOf(">>", i + 3);
      if (close < 0 || src.slice(i, close).includes("\n")) fail();
      return close + 2;
    }
    if (c === "{") {
      ATTRIBUTE.lastIndex = i;
      const m = ATTRIBUTE.exec(src);
      if (!m) fail();
      const after = i + m[0].length;
      const stop = this.stop[after];
      if (src[stop] !== "[") return after;
      const close = this.bracketEnd[stop + 1];
      if (src[close] !== "]" || src[close - 1] === "\\") fail();
      return close + 1;
    }
    if (c === "[" && src[i + 1] === "[") {
      ANCHOR.lastIndex = i;
      const m = ANCHOR.exec(src);
      if (!m) fail();
      return i + m[0].length;
    }
    if (c === "+" && src[i - 1] === " " && (i + 1 === this.n || src[i + 1] === "\n")) return i + 1;
    if ("xiamfkb".includes(c)) {
      MACRO.lastIndex = i;
      const m = MACRO.exec(src);
      if (!m) return -1;
      const targetStart = i + m[0].length;
      const open = this.stop[targetStart];
      if (src[open] !== "[") return -1;
      const target = src.slice(targetStart, open);
      const fits = NEEDS_TARGET.has(m[1])
        ? target !== ""
        : m[1] === "footnote"
        ? /^[\w-]*$/.test(target)
        : target === "";
      if (!fits) return -1;
      const close = this.bracketEnd[open + 1];
      if (src[close] !== "]" || src[close - 1] === "\\") fail();
      return close + 1;
    }
    return -1;
  }

  /** VR-14 rule 3: a link at the start of a word. */
  private linkAt(i: number): { end: number; target: string; text: string } | null {
    const src = this.src;
    let start = i;
    let macro = false;
    if (src.startsWith("link:", i)) {
      start = i + 5;
      macro = true;
    } else {
      WEB_LINK.lastIndex = i;
      if (!WEB_LINK.test(src)) return null;
    }
    const stop = this.stop[start];
    const target = src.slice(start, stop);
    if (src[stop] === "[") {
      if (target === "" || target.startsWith(":")) fail();
      const close = this.bracketEnd[stop + 1];
      if (src[close] !== "]") fail();
      const text = src.slice(stop + 1, close);
      if (!isReadableTarget(target)) fail();
      if (text !== "" && !isPlainLinkText(text)) fail();
      return { end: close + 1, target, text: text === "" ? target : text };
    }
    if (macro) return null;
    // Asciidoctor's bare URL: the longest run not ending in `,.?!)`; a final `;` or `:` is cut.
    let end = stop;
    while (end > i && ",.?!)".includes(src[end - 1])) end--;
    const bare = src.slice(i, end);
    if (/[;:]$/.test(bare) || bare.endsWith("://")) fail();
    if (!isReadableTarget(bare)) fail();
    return { end, target: bare, text: bare };
  }

  /** VR-14 rule 5. */
  private checkText(i: number): void {
    const src = this.src;
    const c = src[i];
    // VR-17: between two word characters a `+` can neither open nor close a passthrough.
    if (c === "+" && isWord(src[i - 1]) && isWord(src[i + 1])) return;
    if (TEXT_REFUSED.includes(c)) fail();
    switch (c) {
      case "&":
        ENTITY.lastIndex = i;
        if (ENTITY.test(src)) fail();
        return;
      case "<":
      case ">":
      case "(":
      case ")":
      case "$":
        if (src[i + 1] === c) fail();
        return;
      case ":":
        if (src.startsWith("//", i + 1) && LINK_SCHEME.test(src.slice(Math.max(0, i - 5), i))) {
          fail();
        }
    }
  }
}

/** BR-39: `text` as the inline reader reads it, if that is plain text without marks or atoms. */
export function plainText(text: string): string | null {
  const content = readInline([text]);
  if (content === null) return null;
  if (!content.runs.every((r) => "text" in r && !isMarked(r.marks))) return null;
  return runText(content.runs);
}
