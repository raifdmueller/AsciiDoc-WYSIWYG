// Test oracle (ADR-002, ADR-008): Asciidoctor.js 3.0.4. Every paragraph the classifier calls editable
// must be a top-level Asciidoctor paragraph with identical lines whose rendered runs equal the
// reader's runs (round-trip-r1.feature: The inline reader agrees with Asciidoctor). Every list
// item it calls editable must be an Asciidoctor list item of the same kind, level, text lines and
// runs, in a top-level list whose items are all editable and carry nothing but nested lists (C-10).
import Asciidoctor from "@asciidoctor/core";
import { classify } from "../src/model/classifier.ts";
import type { Block } from "../src/model/document.ts";
import { type Inline, readInline } from "../src/model/inline.ts";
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
  const boxes = boxStacks(blocks);
  result.push(...itemDisagreements(doc, blocks, rawLines, boxes));
  result.push(...admonitionDisagreements(doc, blocks, rawLines, boxes));
  result.push(...boxDisagreements(doc, blocks));
  result.push(...codeDisagreements(doc, blocks, boxes));
  result.push(...tableDisagreements(doc, blocks, boxes));
  result.push(...imageDisagreements(doc, blocks, boxes));
  for (const [id, b] of blocks.entries()) {
    if (b.kind !== "paragraph" || b.content === null) continue;
    const line = b.range.startLine + 1;
    const lines = rawLines.slice(b.range.startLine, b.range.endLine + 1);
    const p = paragraphs.get(line);
    const fail = (why: string) => result.push({ line, text: b.text, why });
    const outside = p ? parentsDisagree(p, boxes[id]) : null;
    if (!p) fail("no Asciidoctor paragraph on this line");
    else if (outside !== null) fail(outside);
    else if (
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
function admonitionDisagreements(
  // deno-lint-ignore no-explicit-any
  doc: any,
  blocks: Block[],
  rawLines: string[],
  boxes: Fence[][],
): Disagreement[] {
  // deno-lint-ignore no-explicit-any
  const admonitions = new Map<number, any>();
  // deno-lint-ignore no-explicit-any
  for (const a of doc.findBy({ context: "admonition" }) as any[]) {
    admonitions.set(a.getLineNumber(), a);
  }
  const result: Disagreement[] = [];
  for (const [id, b] of blocks.entries()) {
    if (b.kind !== "admonition") continue;
    const line = b.range.startLine + 1;
    const fail = (why: string) => result.push({ line, text: b.text, why });
    const a = admonitions.get(line);
    const lines = rawLines.slice(b.range.startLine, b.range.endLine + 1);
    lines[0] = lines[0].slice(b.marker.length);
    const outside = a ? parentsDisagree(a, boxes[id]) : null;
    if (!a) fail("no Asciidoctor admonition on this line");
    else if (outside !== null) fail(outside);
    else if (a.getStyle() !== b.label) fail(`label ${a.getStyle()}`);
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

type Fence = Extract<Block, { kind: "fence" }>;
const BOX_CONTEXT = { sidebar: "sidebar", example: "example", admonition: "admonition" } as const;

/** C-11: for every block, the opening fences of the boxes around it, outermost first. */
function boxStacks(blocks: Block[]): Fence[][] {
  const stack: Fence[] = [];
  return blocks.map((b) => {
    if (b.kind === "fence" && b.side === "close") stack.pop();
    const here = [...stack];
    if (b.kind === "fence" && b.side === "open") stack.push(b);
    return here;
  });
}

/**
 * C-11: null if Asciidoctor puts `node` in the boxes of `stack`, innermost first, each of the
 * fence's kind, label and delimiter line, and the outermost at the top level.
 */
// deno-lint-ignore no-explicit-any
function parentsDisagree(node: any, stack: Fence[]): string | null {
  let parent = node.getParent();
  for (let k = stack.length - 1; k >= 0; k--) {
    const f = stack[k];
    const context = BOX_CONTEXT[f.box];
    if (parent.getContext() !== context) return `inside ${parent.getContext()}, not ${context}`;
    if (f.label !== null && parent.getStyle() !== f.label) return `box style ${parent.getStyle()}`;
    if (parent.getLineNumber() !== f.range.endLine + 1) {
      return `box at line ${parent.getLineNumber()}, not ${f.range.endLine + 1}`;
    }
    parent = parent.getParent();
  }
  return TOP_LEVEL.has(parent.getContext()) ? null : `inside ${parent.getContext()}`;
}

/** C-11: every box the reader splits is a compound box of that kind, title and ID in Asciidoctor. */
// deno-lint-ignore no-explicit-any
function boxDisagreements(doc: any, blocks: Block[]): Disagreement[] {
  // deno-lint-ignore no-explicit-any
  const found = new Map<number, any>();
  for (const context of Object.values(BOX_CONTEXT)) {
    // deno-lint-ignore no-explicit-any
    for (const x of doc.findBy({ context }) as any[]) found.set(x.getLineNumber(), x);
  }
  const result: Disagreement[] = [];
  for (const b of blocks) {
    if (b.kind !== "fence" || b.side !== "open") continue;
    const line = b.range.endLine + 1;
    const x = found.get(line);
    const fail = (why: string) => result.push({ line, text: b.delimiter, why });
    if (!x) fail("no Asciidoctor box on this line");
    else if (x.getContext() !== BOX_CONTEXT[b.box]) fail(`box is ${x.getContext()}`);
    else if (b.label !== null && x.getStyle() !== b.label) fail(`style ${x.getStyle()}`);
    else if (x.hasTitle() !== (b.title !== null)) fail("title differs");
    else if ((x.getId() ?? null) !== b.id) fail(`id ${x.getId()}`);
    else if (x.getContentModel() !== "compound") fail(`content model ${x.getContentModel()}`);
  }
  return result;
}

/**
 * C-14: every code block the reader finds is an Asciidoctor listing (`source` or `listing` style)
 * or literal block on its delimiter line, in the same boxes, with the same language and lines.
 */
// deno-lint-ignore no-explicit-any
function codeDisagreements(doc: any, blocks: Block[], boxes: Fence[][]): Disagreement[] {
  // deno-lint-ignore no-explicit-any
  const found = new Map<number, any>();
  for (const context of ["listing", "literal"]) {
    // deno-lint-ignore no-explicit-any
    for (const x of doc.findBy({ context }) as any[]) found.set(x.getLineNumber(), x);
  }
  const result: Disagreement[] = [];
  // AL-15: a block without a language of its own may take the document's `source-language`.
  const inherits = doc.hasAttribute("source-language");
  for (const [id, b] of blocks.entries()) {
    if (b.kind !== "code") continue;
    const line = b.delimiterLine + 1;
    const x = found.get(line);
    const fail = (why: string) => result.push({ line, text: b.delimiter, why });
    const context = b.literal ? "literal" : "listing";
    const lines = b.text === "" ? [] : b.text.split("\n").map((l) => l.replace(/\s+$/, ""));
    const outside = x ? parentsDisagree(x, boxes[id]) : null;
    if (!x) fail("no Asciidoctor code block on this line");
    else if (outside !== null) fail(outside);
    else if (x.getContext() !== context) fail(`code block is ${x.getContext()}`);
    else if (
      (x.getAttribute("language") ?? null) !== b.language && !(b.language === null && inherits)
    ) {
      fail(`language ${x.getAttribute("language")}`);
    } else if (JSON.stringify(x.lines) !== JSON.stringify(lines)) {
      fail(`lines differ: ${JSON.stringify(x.lines)}`);
    }
  }
  return result;
}

/**
 * C-13: every block image the reader calls editable is an Asciidoctor image at its macro line, in
 * the same boxes, with the same target, description (or none) and plain title (BR-39).
 */
// deno-lint-ignore no-explicit-any
function imageDisagreements(doc: any, blocks: Block[], boxes: Fence[][]): Disagreement[] {
  // deno-lint-ignore no-explicit-any
  const found = new Map<number, any>();
  // deno-lint-ignore no-explicit-any
  for (const x of doc.findBy({ context: "image" }) as any[]) found.set(x.getLineNumber(), x);
  const result: Disagreement[] = [];
  for (const [id, b] of blocks.entries()) {
    if (b.kind !== "image") continue;
    const line = b.macroLine + 1;
    const x = found.get(line);
    const fail = (why: string) => result.push({ line, text: b.target, why });
    const outside = x ? parentsDisagree(x, boxes[id]) : null;
    const description = b.attributes.description;
    if (!x) fail("no Asciidoctor image on this line");
    else if (outside !== null) fail(outside);
    // REQ-108: a target with an attribute reference is shown as a placeholder; only its
    // description and title are edited, which Asciidoctor reads after the reference is replaced.
    else if (!b.target.includes("{") && x.getAttribute("target") !== b.target) {
      fail(`target ${x.getAttribute("target")}`);
    } else if (
      description === null ? !x.hasAttribute("default-alt") : x.getAttribute("alt") !== description
    ) {
      fail(`description ${x.getAttribute("alt")}`);
    } else if (b.title === null ? x.hasTitle() : !x.hasTitle()) {
      fail(`title ${x.hasTitle() ? x.getTitle() : "none"}`);
    } else if (b.titleLine !== null) {
      const raw = rawTitle(doc, b.titleLine);
      const why = runsDisagreement([raw], readInline([raw])!, () => x.getTitle());
      if (why !== null) fail(`title ${why}`);
    }
  }
  return result;
}

// deno-lint-ignore no-explicit-any
function rawTitle(doc: any, line: number): string {
  return String(doc.getSourceLines()[line]).replace(/\s+$/, "").slice(1);
}

/**
 * C-12: every table the reader calls simple is an Asciidoctor table at that line, in the same
 * boxes, with the same header, rows and cell texts, the same alignment and style per cell, and
 * the same inline runs in every cell that is not locked.
 */
// deno-lint-ignore no-explicit-any
function tableDisagreements(doc: any, blocks: Block[], boxes: Fence[][]): Disagreement[] {
  // deno-lint-ignore no-explicit-any
  const found = new Map<number, any>();
  // deno-lint-ignore no-explicit-any
  for (const t of doc.findBy({ context: "table" }) as any[]) found.set(t.getLineNumber(), t);
  const result: Disagreement[] = [];
  for (const [id, b] of blocks.entries()) {
    if (b.kind !== "table") continue;
    const line = b.delimiterLine + 1;
    const fail = (why: string) => result.push({ line, text: b.delimiter, why });
    const t = found.get(line);
    const outside = t ? parentsDisagree(t, boxes[id]) : null;
    if (!t) {
      fail("no Asciidoctor table on this line");
      continue;
    }
    if (outside !== null) {
      fail(outside);
      continue;
    }
    const rows = t.getRows();
    const head = rows.getHead();
    if ((head.length > 0) !== b.header) fail(`header ${head.length > 0}`);
    // deno-lint-ignore no-explicit-any
    const theirs = [...head, ...rows.getBody(), ...rows.getFoot()] as any[][];
    if (theirs.length !== b.rows.length) {
      fail(`${theirs.length} rows, not ${b.rows.length}`);
      continue;
    }
    for (const [r, row] of b.rows.entries()) {
      if (theirs[r].length !== row.length) fail(`row ${r + 1} has ${theirs[r].length} cells`);
      for (const [c, cell] of row.entries()) {
        const x = theirs[r][c];
        if (x === undefined) continue;
        const where = `row ${r + 1}, cell ${c + 1}`;
        const style = typeof x.$style() === "string" ? x.$style() : null;
        if (x.$source() !== cell.text) fail(`${where}: text ${JSON.stringify(x.$source())}`);
        else if ((x.getColumnSpan() ?? 1) !== 1 || (x.getRowSpan() ?? 1) !== 1) {
          fail(`${where}: span`);
        } else if (x.getAttribute("halign") !== (cell.halign ?? "left")) {
          fail(`${where}: halign ${x.getAttribute("halign")}`);
        } else if (x.getAttribute("valign") !== (cell.valign ?? "top")) {
          fail(`${where}: valign ${x.getAttribute("valign")}`);
        } else if (style !== cell.style) fail(`${where}: style ${style}`);
        else if (cell.content !== null) {
          const why = runsDisagreement(cell.text.split("\n"), cell.content, () => x.getText());
          if (why) fail(`${where}: ${why}`);
        }
      }
    }
  }
  return result;
}

type Item = Extract<Block, { kind: "item" }>;
const LIST_KIND: Record<string, string> = { ulist: "bulleted", olist: "numbered" };

function itemDisagreements(
  // deno-lint-ignore no-explicit-any
  doc: any,
  blocks: Block[],
  rawLines: string[],
  boxes: Fence[][],
): Disagreement[] {
  // deno-lint-ignore no-explicit-any
  const listItems = new Map<number, any>();
  // deno-lint-ignore no-explicit-any
  for (const li of doc.findBy({ context: "list_item" }) as any[]) {
    if (typeof li.getLineNumber === "function") listItems.set(li.getLineNumber(), li);
  }
  const ours = new Set(blocks.filter((b) => b.kind === "item").map((b) => b.range.startLine + 1));
  const result: Disagreement[] = [];
  for (const [id, b] of blocks.entries()) {
    if (b.kind !== "item") continue;
    const line = b.range.startLine + 1;
    const fail = (why: string) => result.push({ line, text: b.text, why });
    const li = listItems.get(line);
    if (!li) {
      fail("no Asciidoctor list item on this line");
      continue;
    }
    const why = itemDisagreement(b, li, rawLines, ours, boxes[id]);
    if (why) fail(why);
  }
  return result;
}

function itemDisagreement(
  b: Item,
  // deno-lint-ignore no-explicit-any
  li: any,
  rawLines: string[],
  ours: Set<number>,
  boxes: Fence[],
): string | null {
  // The lists around the item, innermost first; a nested list's parent is a list item.
  const lists = [];
  let parent = li.getParent();
  while (LIST_KIND[parent.getContext()] !== undefined) {
    lists.push(parent);
    const up = parent.getParent();
    parent = up.getContext() === "list_item" ? up.getParent() : up;
  }
  if (lists.length === 0) return `in ${li.getParent().getContext()}`;
  const outside = parentsDisagree(lists.at(-1), boxes);
  if (outside !== null) return `list ${outside}`;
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
