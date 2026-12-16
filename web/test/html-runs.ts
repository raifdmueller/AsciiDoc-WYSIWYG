/**
 * Test oracle helpers (ADR-002, ADR-008): turns Asciidoctor's HTML for a paragraph into runs, and the
 * reader's runs into the same comparable form. Atoms are replaced by placeholders that keep the
 * first and last character, so Asciidoctor still checks every mark around them (S-7).
 */
import { type Inline, normaliseRuns, type Run } from "../src/model/inline.ts";

/** A comparable run: text with marks, or a hard line break. */
export type OracleRun = { text: string; marks: string } | { br: true };

const TYPOGRAPHY: [RegExp, string][] = [
  [/&#8217;/g, "'"],
  [/&#8230;&#8203;/g, "..."],
  [/&#8201;&#8212;&#8201;/g, " -- "],
  [/&#8212;&#8203;/g, "--"],
  [/&#8212;/g, "--"],
  [/&#169;/g, "(C)"],
  [/&#174;/g, "(R)"],
  [/&#8482;/g, "(TM)"],
  [/&#8592;/g, "<-"],
  [/&#8594;/g, "->"],
  [/&#8656;/g, "<="],
  [/&#8658;/g, "=>"],
];

/** Text of HTML, typographic replacements undone (BR-04). */
export function plainText(html: string): string {
  let text = html;
  for (const [pattern, plain] of TYPOGRAPHY) text = text.replace(pattern, plain);
  return text.replace(/&#8203;/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&#43;/g, "+").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
}

const TAG = /<(\/?)([a-z]+)((?:\s+[a-z-]+="[^"]*")*)\s*\/?>/g;

/** Runs of a paragraph's HTML content; null if it holds an element runs cannot express. */
export function htmlRuns(rendered: string): OracleRun[] | null {
  const html = rendered.replaceAll('<a id="ATOM"></a>', ANCHOR);
  const out: OracleRun[] = [];
  const open: string[] = [];
  let last = 0;
  const text = (to: number) => {
    const t = plainText(html.slice(last, to));
    if (t !== "") out.push({ text: t, marks: open.join("\u0001") });
  };
  for (const m of html.matchAll(TAG)) {
    text(m.index);
    last = m.index + m[0].length;
    const [, closing, name, attrs] = m;
    if (name === "br") {
      out.push({ br: true });
      continue;
    }
    if (closing) {
      open.pop();
      continue;
    }
    if (name === "strong" || name === "em" || name === "code") open.push(name);
    else if (name === "a") {
      const href = attrs.match(/\shref="([^"]*)"/);
      if (!href || /\s(class="(?!bare")|id=|target=|rel=)/.test(attrs)) return null;
      open.push(`link:${plainText(href[1])}`);
    } else return null;
  }
  text(html.length);
  return normalise(out);
}

/** The reader's display runs in the same form; atoms become their placeholders. */
export function readerRuns(runs: readonly Run[]): OracleRun[] {
  return normalise(
    normaliseRuns(runs).map((r) => {
      if ("atom" in r && r.atom === "+") return { br: true };
      const marks = [
        ...(r.marks.strong ? ["strong"] : []),
        ...(r.marks.emphasis ? ["em"] : []),
        ...(r.marks.monospace ? ["code"] : []),
        ...(r.marks.link !== undefined ? [`link:${r.marks.link}`] : []),
      ];
      return {
        text: "atom" in r ? placeholder(r.atom) : r.text,
        marks: marks.sort().join("\u0001"),
      };
    }),
  );
}

/**
 * A stand-in Asciidoctor reads like the atom from outside: the same first character, the same
 * bracket ending (`[…]` can be a role for what follows), and nothing to substitute inside.
 */
export function placeholder(atom: string): string {
  if (atom === "+") return atom;
  if (atom.startsWith("[[")) return ANCHOR;
  if (atom.endsWith("]")) return `${atom[0]}ATOM[ATOM]`;
  return `${atom[0]}ATOM${atom[atom.length - 1]}`;
}

const ANCHOR = "[[ATOM]]";

/** Whitespace collapsed, none before a line break, sorted marks, neighbours with equal marks joined. */
function normalise(runs: OracleRun[]): OracleRun[] {
  const out: OracleRun[] = [];
  for (const r of runs) {
    const run = "br" in r ? r : { text: r.text.replace(/\s+/g, " "), marks: sortMarks(r.marks) };
    const prev = out[out.length - 1];
    if ("br" in run && prev && "text" in prev) prev.text = prev.text.trimEnd();
    if (prev && "text" in prev && "text" in run && prev.marks === run.marks) {
      prev.text = (prev.text + run.text).replace(/\s+/g, " ");
    } else out.push(run);
  }
  const first = out[0];
  if (first && "text" in first) first.text = first.text.trimStart();
  const end = out[out.length - 1];
  if (end && "text" in end) end.text = end.text.trimEnd();
  return out.filter((r) => !("text" in r) || r.text !== "");
}

function sortMarks(marks: string): string {
  return marks === "" ? "" : marks.split("\u0001").sort().join("\u0001");
}

/** Whether a paragraph holds an atom other than a hard line break. */
export function hasAtom(content: Inline): boolean {
  return content.runs.some((r) => "atom" in r && r.atom !== "+");
}

/** The lines with each atom, except a hard line break, replaced by its placeholder. */
export function withPlaceholders(lines: readonly string[], content: Inline): string[] {
  const out = [...lines];
  for (const u of [...content.units].reverse()) {
    let raw = u.raw;
    let from = 0;
    for (const r of u.runs) {
      if (!("atom" in r) || r.atom === "+") continue;
      const at = raw.indexOf(r.atom, from);
      raw = raw.slice(0, at) + placeholder(r.atom) + raw.slice(at + r.atom.length);
      from = at + placeholder(r.atom).length;
    }
    out[u.line] = out[u.line].slice(0, u.start) + raw + out[u.line].slice(u.end);
  }
  return out;
}
