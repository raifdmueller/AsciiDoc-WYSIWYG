// VR-15, BR-19, REQ-075: the canonical writer writes a unit from its runs, or refuses it.
import { assert, assertEquals } from "@std/assert";
import { writeUnit } from "../src/model/canonical-writer.ts";
import { type Marks, readInline, type Run } from "../src/model/inline.ts";
import { renderAlone, runsDisagreement } from "./oracle.ts";

const t = (text: string, marks: Marks = {}): Run => ({ text, marks });
const atom = (source: string, marks: Marks = {}): Run => ({ atom: source, marks });
const S = { strong: true } as const;
const E = { emphasis: true } as const;
const M = { monospace: true } as const;

Deno.test("VR-15: a plain word is escaped as in R0", () => {
  assertEquals(writeUnit([t("word")]), "word");
  assertEquals(writeUnit([t("*stars*")]), "++*stars*++");
  assertEquals(writeUnit([t("C++")]), "C{plus}{plus}");
});

Deno.test("VR-15 rule 2: constrained form where it reads back, else unconstrained", () => {
  assertEquals(writeUnit([t("bold", S)]), "*bold*");
  assertEquals(writeUnit([t("bold text", S), t(",")]), "*bold text*,");
  assertEquals(writeUnit([t("w"), t("ord", S), t("s")]), "w**ord**s");
  assertEquals(writeUnit([t("it", E)]), "_it_");
  assertEquals(writeUnit([t("code", M)]), "`code`");
  assertEquals(writeUnit([t("bold ", S)]), "**bold **");
});

Deno.test("VR-15 rule 1: the mark that runs longest is the outer span", () => {
  assertEquals(writeUnit([t("a", { strong: true, emphasis: true }), t("b", E)]), "_**a**b_");
  assertEquals(writeUnit([t("a", S), t("b", { strong: true, monospace: true })]), "*a``b``*");
});

Deno.test("VR-15 rule 3: links", () => {
  assertEquals(
    writeUnit([t("the site", { link: "https://example.com" })]),
    "https://example.com[the site]",
  );
  assertEquals(
    writeUnit([t("https://example.com", { link: "https://example.com" })]),
    "https://example.com[]",
  );
  assertEquals(writeUnit([t("Other", { link: "other.html" })]), "link:other.html[Other]");
});

Deno.test("VR-15 rule 4: {empty} after a link glued to more text", () => {
  assertEquals(writeUnit([t("a", { link: "https://x.com" }), t(".")]), "https://x.com[a].");
  assertEquals(writeUnit([t("a", { link: "https://x.com" }), t("b")]), "https://x.com[a]{empty}b");
});

Deno.test("VR-15 rule 4: {empty} after an atom that ends in a bracket", () => {
  assertEquals(writeUnit([atom("kbd:[Ctrl+S]"), t("*x")]), "kbd:[Ctrl+S]{empty}++*x++");
  assertEquals(writeUnit([atom("kbd:[Ctrl+S]"), t(".")]), "kbd:[Ctrl+S].");
});

Deno.test("VR-15 rule 5: {empty} between a backtick and a quote", () => {
  const written = writeUnit([t("a", M), t("'s")]);
  assert(written !== null && written.includes("`{empty}'"), String(written));
});

Deno.test("VR-15 rule 6, BR-23: atoms are written as their source", () => {
  assertEquals(
    writeUnit([t("see "), atom("<<intro>>")].map((r) => ({ ...r, marks: S }))),
    "*see <<intro>>*",
  );
});

Deno.test("REQ-075, BR-22: a unit that would not read back is refused", () => {
  assertEquals(writeUnit([t("a*b", { link: "https://x.com" })]), null);
  assertEquals(writeUnit([t("a", { strong: true, link: "https://x.com" })]), null);
  assertEquals(writeUnit([t("x"), t("a", { link: "https://x.com" })]), null);
});

/** Deterministic pseudo-random numbers (mulberry32), so a failure can be reproduced. */
function random(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let r = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

const TOKENS = [
  "a",
  "b",
  "word",
  "*",
  "_",
  "`",
  "+",
  "#",
  "^",
  "~",
  "{",
  "}",
  "[",
  "]",
  "<",
  ">",
  "&",
  "@",
  "|",
  "\\",
  "$",
  "'",
  '"',
  ":",
  ";",
  ".",
  ",",
  "(",
  ")",
  "-",
  "--",
  "x_y",
  "{x}",
  "<<y>>",
  " ",
];
const TARGETS = ["https://example.com", "https://x.org/a?b=1&c=2", "https://x.org/p#f", "rel.html"];
const ATOMS = ["<<intro>>", "{version}", "kbd:[Ctrl+S]", "footnote:[Note.]", "[[id]]"];

function randomUnit(next: () => number): Run[] {
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)];
  const runs: Run[] = [];
  for (let n = 1 + Math.floor(next() * 4); n > 0; n--) {
    const roll = next();
    if (roll < 0.12) {
      runs.push({ atom: pick(ATOMS), marks: next() < 0.5 ? {} : { strong: true } });
      continue;
    }
    let text = "";
    for (let k = 1 + Math.floor(next() * 4); k > 0; k--) text += pick(TOKENS);
    if (roll < 0.27) {
      runs.push({ text: next() < 0.5 ? text : "plain words", marks: { link: pick(TARGETS) } });
      continue;
    }
    const marks: { strong?: true; emphasis?: true; monospace?: true } = {};
    if (next() < 0.5) marks.strong = true;
    if (next() < 0.4) marks.emphasis = true;
    if (next() < 0.3) marks.monospace = true;
    // Whitespace separates units unless it lies inside formatting.
    if (Object.keys(marks).length === 0) text = text.replace(/\s/g, "");
    if (text !== "") runs.push({ text, marks });
  }
  return runs;
}

Deno.test("round-trip-r1.feature: The canonical writer survives fuzzing", () => {
  const next = random(20261216);
  const failures: string[] = [];
  let written = 0;
  let refused = 0;
  for (let n = 0; n < 5000 && failures.length < 5; n++) {
    const runs = randomUnit(next);
    const unit = writeUnit(runs);
    if (unit === null) {
      refused++;
      continue;
    }
    written++;
    const lines = [`w ${unit} w`];
    const content = readInline(lines);
    if (content === null) {
      failures.push(`${JSON.stringify(runs)} -> ${unit}: does not read back`);
      continue;
    }
    // Asciidoctor must render the intended runs; atoms are checked through placeholders.
    const intended = { units: content.units, runs: [t("w "), ...runs, t(" w")] };
    const why = runsDisagreement(lines, intended, () => renderAlone(lines) ?? "");
    if (why) failures.push(`${JSON.stringify(runs)} -> ${unit}: ${why}`);
  }
  assertEquals(failures, []);
  assert(written > 2000, `only ${written} written, ${refused} refused`);
});
