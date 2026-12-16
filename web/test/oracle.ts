// Test oracle (ADR-002, ADR-008): Asciidoctor.js 3.0.4. Every paragraph the classifier calls editable
// must be a top-level Asciidoctor paragraph with identical lines whose rendered runs equal the
// reader's runs (round-trip-r1.feature: The inline reader agrees with Asciidoctor).
import Asciidoctor from "@asciidoctor/core";
import { classify } from "../src/model/classifier.ts";
import type { Inline } from "../src/model/inline.ts";
import { hasAtom, htmlRuns, plainText, readerRuns, withPlaceholders } from "./html-runs.ts";

const asciidoctor = Asciidoctor();
// deno-lint-ignore no-explicit-any
const api = asciidoctor as any;
api.LoggerManager.setLogger(api.NullLogger.create());
const TOP_LEVEL = new Set(["document", "preamble", "section"]);

export interface Disagreement {
  line: number;
  text: string;
  why: string;
}

export function disagreements(source: string): Disagreement[] {
  const doc = asciidoctor.load(source, { safe: "safe", sourcemap: true });
  // deno-lint-ignore no-explicit-any
  const paragraphs = new Map<number, any>();
  // deno-lint-ignore no-explicit-any
  for (const p of doc.findBy({ context: "paragraph" }) as any[]) {
    paragraphs.set(p.getLineNumber(), p);
  }
  const rawLines = source.replace(/^\ufeff/, "").split("\n").map((l) => l.replace(/\s+$/, ""));
  const result: Disagreement[] = [];
  for (const b of classify(source)) {
    if (b.kind !== "paragraph" || b.content === null) continue;
    const line = b.range.startLine + 1;
    const lines = rawLines.slice(b.range.startLine, b.range.endLine + 1);
    const p = paragraphs.get(line);
    const fail = (why: string) => result.push({ line, text: b.text, why });
    if (!p) fail("no Asciidoctor paragraph on this line");
    else if (!TOP_LEVEL.has(p.getParent().getContext())) {
      fail(`inside ${p.getParent().getContext()}`);
    } else if (
      JSON.stringify(p.lines.map((l: string) => l.replace(/\s+$/, ""))) !== JSON.stringify(lines)
    ) {
      fail(`lines differ: ${JSON.stringify(p.lines)}`);
    } else {
      const why = runsDisagreement(lines, b.content, () => p.getContent());
      if (why) fail(why);
    }
  }
  return result;
}

/**
 * Compares the reader's runs with Asciidoctor's. Without atoms, the paragraph as rendered in its
 * document; with atoms, the paragraph alone with each atom replaced by its placeholder.
 */
export function runsDisagreement(
  lines: readonly string[],
  content: Inline,
  renderedInPlace: () => string,
): string | null {
  const html = hasAtom(content) ? renderAlone(withPlaceholders(lines, content)) : renderedInPlace();
  if (html === null) return "placeholders change the block";
  const theirs = htmlRuns(html);
  if (theirs === null) return `renders other markup: ${html}`;
  const ours = readerRuns(content.runs);
  return JSON.stringify(theirs) === JSON.stringify(ours)
    ? null
    : `runs differ: Asciidoctor ${JSON.stringify(theirs)}, reader ${JSON.stringify(ours)}`;
}

/** HTML content of a source that must be exactly one paragraph, else null. */
export function renderAlone(lines: readonly string[]): string | null {
  const doc = asciidoctor.load(lines.join("\n"), { safe: "safe" });
  // deno-lint-ignore no-explicit-any
  const blocks = doc.getBlocks() as any[];
  if (blocks.length !== 1 || blocks[0].getContext() !== "paragraph") return null;
  return blocks[0].getContent();
}

/** Text of the top-level paragraphs as Asciidoctor renders them, typographic replacements undone (BR-04). */
export function renderedParagraphs(source: string): string[] {
  const doc = asciidoctor.load(source, { safe: "safe" });
  // deno-lint-ignore no-explicit-any
  return (doc.getBlocks() as any[])
    .map((b) => b.getContext() === "paragraph" ? toText(b.getContent()) : `<${b.getContext()}>`);
}

function toText(html: string): string {
  if (/<[a-z]/i.test(html)) return `<markup> ${html}`;
  return plainText(html).replace(/\s+/g, " ").trim();
}
