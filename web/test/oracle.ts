// Test oracle (ADR-002, ADR-008): Asciidoctor.js 3.0.4. Every paragraph the classifier calls editable
// must be a top-level Asciidoctor paragraph with identical lines whose rendered runs equal the
// reader's runs (round-trip-r1.feature: The inline reader agrees with Asciidoctor). Every list
// item it calls editable must be an Asciidoctor list item of the same kind, level, text lines and
// runs, in a top-level list whose items are all editable and carry nothing but nested lists (C-10).
import Asciidoctor from "@asciidoctor/core";
import { classify } from "../src/model/classifier.ts";
import type { Block } from "../src/model/document.ts";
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
  const blocks = classify(source);
  result.push(...itemDisagreements(doc, blocks, rawLines));
  result.push(...admonitionDisagreements(doc, blocks, rawLines));
  for (const b of blocks) {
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
 * C-15: every admonition paragraph the classifier calls editable is a top-level Asciidoctor
 * admonition of the same label whose lines are the text after the marker, with the same runs.
 */
// deno-lint-ignore no-explicit-any
function admonitionDisagreements(doc: any, blocks: Block[], rawLines: string[]): Disagreement[] {
  // deno-lint-ignore no-explicit-any
  const admonitions = new Map<number, any>();
  // deno-lint-ignore no-explicit-any
  for (const a of doc.findBy({ context: "admonition" }) as any[]) {
    admonitions.set(a.getLineNumber(), a);
  }
  const result: Disagreement[] = [];
  for (const b of blocks) {
    if (b.kind !== "admonition") continue;
    const line = b.range.startLine + 1;
    const fail = (why: string) => result.push({ line, text: b.text, why });
    const a = admonitions.get(line);
    const lines = rawLines.slice(b.range.startLine, b.range.endLine + 1);
    lines[0] = lines[0].slice(b.marker.length);
    if (!a) fail("no Asciidoctor admonition on this line");
    else if (!TOP_LEVEL.has(a.getParent().getContext())) {
      fail(`inside ${a.getParent().getContext()}`);
    } else if (a.getStyle() !== b.label) fail(`label ${a.getStyle()}`);
    else if (a.getContentModel() !== "simple") fail(`content model ${a.getContentModel()}`);
    else if (
      JSON.stringify(a.lines.map((l: string) => l.replace(/\s+$/, ""))) !== JSON.stringify(lines)
    ) {
      fail(`lines differ: ${JSON.stringify(a.lines)}`);
    } else {
      const why = runsDisagreement(lines, b.content, () => a.getContent());
      if (why) fail(why);
    }
  }
  return result;
}

type Item = Extract<Block, { kind: "item" }>;
const LIST_KIND: Record<string, string> = { ulist: "bulleted", olist: "numbered" };

// deno-lint-ignore no-explicit-any
function itemDisagreements(doc: any, blocks: Block[], rawLines: string[]): Disagreement[] {
  // deno-lint-ignore no-explicit-any
  const listItems = new Map<number, any>();
  // deno-lint-ignore no-explicit-any
  for (const li of doc.findBy({ context: "list_item" }) as any[]) {
    if (typeof li.getLineNumber === "function") listItems.set(li.getLineNumber(), li);
  }
  const ours = new Set(blocks.filter((b) => b.kind === "item").map((b) => b.range.startLine + 1));
  const result: Disagreement[] = [];
  for (const b of blocks) {
    if (b.kind !== "item") continue;
    const line = b.range.startLine + 1;
    const fail = (why: string) => result.push({ line, text: b.text, why });
    const li = listItems.get(line);
    if (!li) {
      fail("no Asciidoctor list item on this line");
      continue;
    }
    const why = itemDisagreement(b, li, rawLines, ours);
    if (why) fail(why);
  }
  return result;
}

// deno-lint-ignore no-explicit-any
function itemDisagreement(b: Item, li: any, rawLines: string[], ours: Set<number>): string | null {
  // The lists around the item, innermost first; a nested list's parent is a list item.
  const lists = [];
  let parent = li.getParent();
  while (LIST_KIND[parent.getContext()] !== undefined) {
    lists.push(parent);
    const up = parent.getParent();
    parent = up.getContext() === "list_item" ? up.getParent() : up;
  }
  if (lists.length === 0) return `in ${li.getParent().getContext()}`;
  if (!TOP_LEVEL.has(parent.getContext())) return `list inside ${parent.getContext()}`;
  if (LIST_KIND[lists[0].getContext()] !== b.list) return `kind ${lists[0].getContext()}`;
  if (lists.length !== b.level) return `level ${lists.length}`;
  // deno-lint-ignore no-explicit-any
  const attached = (li.getBlocks() as any[]).filter((c) => LIST_KIND[c.getContext()] === undefined);
  if (attached.length > 0) return `attached ${attached.map((c) => c.getContext())}`;
  // deno-lint-ignore no-explicit-any
  const missing = (lists.at(-1).findBy({ context: "list_item" }) as any[])
    .map((x) => x.getLineNumber()).filter((n: number) => !ours.has(n));
  if (missing.length > 0) return `list items on lines ${missing} are not editable`;
  const lines = rawLines.slice(b.range.startLine, b.range.endLine + 1);
  lines[0] = lines[0].slice(b.marker.length);
  const theirs = String(li.text).split("\n").map((l: string) => l.replace(/\s+$/, ""));
  if (JSON.stringify(theirs) !== JSON.stringify(lines)) {
    return `lines differ: ${JSON.stringify(theirs)}`;
  }
  return runsDisagreement(lines, b.content, () => li.getText());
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
