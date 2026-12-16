// BR-04, REQ-007, ADR-003: written-back text renders literally in Asciidoctor 3.0.4 and stays an
// editable paragraph with the same words. Includes the fuzz test of ADR-003 (chapter 8.3).
import { assertEquals } from "@std/assert";
import { classify } from "../src/model/classifier.ts";
import { writeBack } from "../src/model/serializer.ts";
import { disagreements, renderedParagraphs } from "./oracle.ts";

const SOURCE = "Before.\n\nAlpha beta gamma.\nDelta epsilon.\nZeta eta.\n\nAfter.\n";
const OLD = "Alpha beta gamma. Delta epsilon. Zeta eta.";

const normalise = (text: string) => text.split(/[ \t]+/).filter(Boolean).join(" ");

/** Writes `typed` into the middle paragraph; returns the problems found, if any. */
function problems(typed: string): string[] {
  const blocks = classify(SOURCE);
  const id = blocks.findIndex((b) => b.kind === "paragraph" && b.text === OLD);
  const written = writeBack(SOURCE, blocks, new Map([[id, typed]]));
  const want = normalise(typed);
  const found: string[] = [];
  const rendered = renderedParagraphs(written);
  if (JSON.stringify(rendered) !== JSON.stringify(["Before.", want, "After."])) {
    found.push(`renders ${JSON.stringify(rendered)}`);
  }
  const reread = classify(written).filter((b) => b.kind === "paragraph");
  const middle = reread[1];
  if (
    reread.length !== 3 || middle.kind !== "paragraph" || !middle.plain ||
    normalise(middle.text) !== want
  ) {
    found.push(`rereads ${JSON.stringify(reread.map((b) => b.kind === "paragraph" && b.text))}`);
  }
  for (const d of disagreements(written)) found.push(`oracle: ${d.why}`);
  return found.length === 0
    ? []
    : [`${JSON.stringify(typed)} -> ${JSON.stringify(written)}: ${found.join("; ")}`];
}

const TYPED = [
  "Use *stars* and _underscores_.",
  "Price: 5 # per unit ^2 ~3",
  "Write {name} and [x] here.",
  "Visit https://example.org now.",
  "a < b > c & d",
  "Path C:\\temp\\file",
  "== Not a heading",
  "* Not a list",
  "NOTE: not an admonition",
  "// not a comment",
  "include::other.adoc[]",
  "Ends with a plus +",
];

Deno.test("round-trip.feature: Typed markup characters stay literal", async (t) => {
  for (const typed of TYPED) await t.step(typed, () => assertEquals(problems(typed), []));
});

const HARD = [
  "Mail me at a@b.org.",
  "See <<intro>> and xref:x.adoc[X].",
  "link:foo[bar] and kbd:[Ctrl+S]",
  "((index term)) and $$pass$$",
  "Term:: definition",
  "C++ and a+b and ++x++",
  "<b>bold?</b> &amp; &#169;",
  ".NET is fine",
  ":attr: value",
  "it's -- fine... (C)",
  "`code` and #mark# and ^sup^ and ~sub~",
  "footnote:[x] and image:a.png[]",
  "\\*escaped*",
  "{empty} literally and {plus} too",
  "1. not a list",
  "a. not a list",
  "i) not a list",
  "----",
  "''''",
  "x;; y",
  "ifdef::a[] here",
  "Alpha beta gamma. ---- epsilon. Zeta eta.",
  "Alpha beta gamma. - epsilon. ''' eta.",
  "Alpha beta gamma. Delta epsilon. + eta.",
  "Alpha beta gamma. [role] epsilon. .Title eta.",
  "Alpha beta gamma. endif::[] epsilon. Zeta ifdef::x[]",
  "Alpha beta gamma. Delta:: epsilon. Zeta eta.",
  "Alpha beta gamma. include::x[] epsilon. Zeta eta.",
  "Alpha beta gamma. ==== epsilon. Zeta eta.",
  "Alpha beta gamma. // epsilon. Zeta eta.",
  "Alpha beta gamma. TIP: epsilon. Zeta eta.",
];

Deno.test("ADR-003: hard cases render literally and stay editable", async (t) => {
  for (const typed of HARD) await t.step(typed, () => assertEquals(problems(typed), []));
});

/** Deterministic pseudo-random numbers (mulberry32), so a failure can be reproduced. */
function random(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

Deno.test("ADR-003 fuzz: 2,000 random texts render literally and stay editable", () => {
  const next = random(20261216);
  const alphabet = "ab  *_`#^~+{}[]<>\\&@|:;()$.=-/'\"";
  const word = () =>
    Array.from(
      { length: 1 + Math.floor(next() * 8) },
      () => alphabet[Math.floor(next() * alphabet.length)],
    ).join("");
  const kept = OLD.split(" ");
  const failures: string[] = [];
  for (let n = 0; n < 2000; n++) {
    const words = kept.flatMap((w) => next() < 0.3 ? [word()] : next() < 0.15 ? [w, word()] : [w]);
    const typed = words.join(" ").trim();
    if (normalise(typed) === "") continue;
    failures.push(...problems(typed));
    if (failures.length >= 5) break;
  }
  assertEquals(failures, []);
});

/** BR-01, strong form: rewriting every editable paragraph with its own text changes no byte. */
function identityProblems(source: string): string[] {
  const blocks = classify(source);
  const edits = new Map<number, string>();
  blocks.forEach((b, id) => {
    if (b.kind === "paragraph" && b.plain) edits.set(id, b.text);
  });
  return writeBack(source, blocks, edits) === source ? [] : [JSON.stringify(source.slice(0, 80))];
}

Deno.test("round-trip.feature: Saving without changes writes nothing", async () => {
  const failures: string[] = [];
  const root = new URL("../../src/docs/", import.meta.url);
  for await (const file of adocFiles(root)) {
    failures.push(...identityProblems(await Deno.readTextFile(file)));
  }
  for (
    const source of [
      "﻿= T\r\n\r\nWindows text.\r\nSecond line.  \r\n",
      "No final newline.\nSecond line.",
      "{empty}== Guarded\nUse ++*stars*++ in C{plus}{plus}.\n",
      "Tabs\tbetween\twords.\nAnd  two  spaces.\n",
      "{empty} standalone guard\n",
    ]
  ) failures.push(...identityProblems(source));
  assertEquals(failures, []);
});

async function* adocFiles(dir: URL): AsyncGenerator<URL> {
  for await (const e of Deno.readDir(dir)) {
    const url = new URL(e.name + (e.isDirectory ? "/" : ""), dir);
    if (e.isDirectory) yield* adocFiles(url);
    else if (e.name.endsWith(".adoc")) yield url;
  }
}
