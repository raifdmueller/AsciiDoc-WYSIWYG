// BR-16, BR-25, REQ-063 to REQ-067: random list edits through the editor's own commands and list
// rules on every corpus document: text, levels, kinds, conversions, splits and joins. Each edit goes
// the writer's way (editor state, Session with writer and self-check, source); Asciidoctor.js, the
// test oracle (ADR-002), must read every editable item as the editor shows it, and only the lines
// of the lists the edit touches may change.
import { assert, assertEquals } from "@std/assert";
import { chainCommands } from "prosemirror-commands";
import { type Command, EditorState, TextSelection, type Transaction } from "prosemirror-state";
import { editingPlugins, joinParagraphs, splitParagraph } from "../src/editing.ts";
import { editorSequence, paragraphRuns, toProseMirror } from "../src/editor-view.ts";
import {
  backspaceAtItemStart,
  enterInEmptyItem,
  indentItem,
  outdentItem,
  toggleList,
} from "../src/lists.ts";
import { attachesToList, classify, contextAt } from "../src/model/classifier.ts";
import type { Block } from "../src/model/document.ts";
import { isDirective } from "../src/model/block-syntax.ts";
import { readInline, runText } from "../src/model/inline.ts";
import { P } from "../src/model/patterns.ts";
import { Session } from "../src/session.ts";
import { corpusFiles, corpusRoots } from "./corpus.ts";
import { FakeStore } from "./fake-store.ts";
import { disagreements } from "./oracle.ts";

const { roots } = await corpusRoots();

/** Deterministic pseudo-random numbers (mulberry32), so a failure can be reproduced. */
function random(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let r = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

const KINDS = [
  "retext",
  "indent",
  "outdent",
  "other kind",
  "to paragraph",
  "to list",
  "enter",
  "backspace",
  "delete",
] as const;
type Kind = typeof KINDS[number];
/** Typed item texts; those that look like markup stay text (BR-20). */
const TEXTS = ["Fresh item", "*one* and _two_", "* not nested", ". not numbered", "a + b"];

const enter = chainCommands(enterInEmptyItem, splitParagraph);
const backspace = chainCommands(backspaceAtItemStart, joinParagraphs("backward"));

/** Runs `command` on `state`; the new state, or null if it changed nothing. */
function run(state: EditorState, command: Command): EditorState | null {
  let next: EditorState | null = null;
  command(state, (tr: Transaction) => (next = state.apply(tr)));
  return next;
}

/** The state with the cursor in block `index`: at `where` of its text. */
function at(state: EditorState, index: number, where: "start" | "end"): EditorState {
  let pos = 0;
  for (let i = 0; i < index; i++) pos += state.doc.child(i).nodeSize;
  const node = state.doc.child(index);
  const cursor = where === "start" ? pos + 1 : pos + node.nodeSize - 1;
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, cursor)));
}

function edit(base: EditorState, index: number, kind: Kind, next: () => number) {
  const node = base.doc.child(index);
  const list = node.attrs.list;
  switch (kind) {
    case "retext": {
      let pos = 0;
      for (let i = 0; i < index; i++) pos += base.doc.child(i).nodeSize;
      const text = TEXTS[Math.floor(next() * TEXTS.length)];
      // Plain text, also where the old text was a link.
      return base.apply(
        base.tr.replaceWith(pos + 1, pos + node.nodeSize - 1, base.schema.text(text)),
      );
    }
    case "indent":
      return run(at(base, index, "start"), indentItem);
    case "outdent":
      return run(at(base, index, "start"), outdentItem);
    case "other kind":
      return run(
        at(base, index, "start"),
        toggleList(list === "bulleted" ? "numbered" : "bulleted"),
      );
    case "to paragraph":
      return run(at(base, index, "start"), toggleList(list));
    case "to list":
      return run(at(base, index, "start"), toggleList(next() < 0.5 ? "bulleted" : "numbered"));
    case "enter": {
      const state = run(at(base, index, "end"), enter);
      return state && state.apply(state.tr.insertText("new"));
    }
    case "backspace":
      return run(at(base, index, "start"), backspace);
    case "delete":
      return run(at(base, index, "end"), joinParagraphs("forward"));
  }
}

/** Lines that differ, as one hunk: the larger of the removed and the added line counts. */
function changedLines(before: string[], after: string[]): number {
  let p = 0;
  while (p < before.length && p < after.length && before[p] === after[p]) p++;
  let q = 0;
  while (
    q < before.length - p && q < after.length - p &&
    before[before.length - 1 - q] === after[after.length - 1 - q]
  ) q++;
  return Math.max(before.length - p - q, after.length - p - q);
}

/** The lines of block `id` and of the lists right before, at and after it. */
function touchedLines(blocks: Block[], id: number): number {
  let first = id;
  while (first > 0 && (blocks[first - 1].kind === "item" || blocks[first].kind === "item")) {
    if (blocks[first - 1].kind !== "item") break;
    first--;
  }
  if (first > 0 && blocks[first].kind !== "item" && blocks[first - 1].kind === "item") first--;
  while (first > 0 && blocks[first - 1].kind === "item") first--;
  let last = id;
  if (last + 1 < blocks.length && blocks[last + 1].kind === "item") last++;
  while (
    last + 1 < blocks.length && blocks[last].kind === "item" && blocks[last + 1].kind === "item"
  ) last++;
  return blocks[last].range.endLine - blocks[first].range.startLine + 1;
}

/**
 * An edit that ends a list with block `last` takes the block after it into the list where Asciidoctor
 * adds that block to a list: an indented block, a description list, or a read-only list (AL-10). The
 * editor refuses such an edit (REQ-075). `last` is a paragraph that becomes an item, or the block
 * that Delete joins into the last item.
 */
function pullsNextBlock(source: string, blocks: Block[], last: number): boolean {
  const after = blocks[last + 1];
  // A simple list after it joins the new item, or gets a separator (BR-25).
  if (after === undefined || after.kind === "hidden" || after.kind === "item") return false;
  const first = source.slice(after.range.start, after.range.end).split("\n")[0].trimEnd();
  return after.range.startLine > blocks[last].range.endLine + 1 && attachesToList(first);
}

function followsDirective(source: string, block: Block): boolean {
  const before = source.slice(0, block.range.start).split("\n").filter((l) => l.trim() !== "");
  return before.length > 0 && isDirective(before[before.length - 1]);
}

/** An edit that refuses legitimately because Asciidoctor would join a list into a read-only one. */
function joinsReadOnlyList(source: string, blocks: Block[], id: number, kind: Kind): boolean {
  switch (kind) {
    case "to list":
      // A new item right after a read-only list continues that list (AL-10); one after a directive
      // is read-only itself (C-10).
      return contextAt(source, blocks, id).inList || followsDirective(source, blocks[id]) ||
        pullsNextBlock(source, blocks, id);
    case "delete":
      return id + 1 < blocks.length && blocks[id + 1].kind !== "item" &&
        pullsNextBlock(source, blocks, id + 1);
    default:
      return false;
  }
}

/**
 * An edit that refuses legitimately because its read-back differs (structure-text.feature: An edit
 * that would not read back is refused): Delete joins two texts whose markup characters pair across
 * the seam, such as the backtick of `kbd:[Alt+`]` and a later monospace span.
 */
function joinReadsDifferently(source: string, blocks: Block[], id: number, kind: Kind): boolean {
  if (kind !== "delete" || id + 1 >= blocks.length) return false;
  const lines = source.split("\n");
  const text = (b: Block) => {
    if (b.kind !== "item" && b.kind !== "paragraph") return null;
    const own = lines.slice(b.range.startLine, b.range.endLine + 1);
    if (b.kind === "item") own[0] = own[0].slice(own[0].match(P.ITEM)![1].length);
    return own;
  };
  const [a, b] = [text(blocks[id]), text(blocks[id + 1])];
  if (a === null || b === null) return false;
  const [first, second, joined] = [readInline(a), readInline(b), readInline([...a, ...b])];
  if (first === null || second === null) return false;
  return joined === null ||
    runText(joined.runs) !== `${runText(first.runs)} ${runText(second.runs)}`;
}

/** The items of a document as kind, level and text: what the editor shows and the source holds. */
const shownItems = (state: EditorState) => {
  const out: string[] = [];
  state.doc.forEach((n) => {
    if (n.type.name === "item" && n.content.size > 0) {
      out.push(`${n.attrs.list}${n.attrs.level}:${norm(runText(paragraphRuns(n)))}`);
    }
  });
  return out;
};
const readItems = (source: string) =>
  classify(source).flatMap((b) => b.kind === "item" ? [`${b.list}${b.level}:${norm(b.text)}`] : []);
const norm = (text: string) => text.replace(/\s+/g, " ").trim();

Deno.test("round-trip-r1.feature: Random heading, list kind and hidden-block edits stay local and correct", async (t) => {
  // Headings: heading-edits_test.ts; hidden blocks: structure-edits_test.ts; lists here.
  const next = random(3333);
  const failures: string[] = [];
  const counts = {
    accepted: 0,
    refused: 0,
    "refused, as it would join a read-only list": 0,
    "refused, as the joined text would read differently": 0,
    unchanged: 0,
  } as Record<string, number>;
  for await (const { name, source } of corpusFiles(roots)) {
    if (disagreements(source).length > 0) continue;
    const blocks = classify(source);
    const items = blocks.flatMap((b, id) => b.kind === "item" ? [id] : []);
    const paragraphs = blocks.flatMap((b, id) =>
      b.kind === "paragraph" && b.content !== null ? [id] : []
    );
    if (items.length === 0) continue;
    const lines = source.split("\n");
    // Two rounds: the corpus has about 120 documents with simple lists.
    for (const kind of [...KINDS, ...KINDS]) {
      const pool = kind === "to list" ? paragraphs : items;
      const id = pool[Math.floor(next() * pool.length)];
      if (id === undefined) continue;
      const store = new FakeStore();
      store.files.set(name, source);
      const session = new Session(store);
      const view = await session.start("tok", name);
      if (view.kind !== "document") continue;
      const base = EditorState.create({
        doc: toProseMirror(view.blocks),
        plugins: editingPlugins({ onHint: () => {}, nextKey: view.blocks.length }),
      });
      const edited = edit(base, id, kind, next);
      if (edited === null || edited.doc.eq(base.doc)) {
        counts.unchanged++;
        continue;
      }
      const where = `${name} ${kind} at ${blocks[id].range.startLine + 1}`;
      const joins = joinsReadOnlyList(source, blocks, id, kind);
      if (!session.edit(editorSequence(edited.doc)).accepted) {
        const readsDifferently = joinReadsDifferently(source, blocks, id, kind);
        counts[
          joins
            ? "refused, as it would join a read-only list"
            : readsDifferently
            ? "refused, as the joined text would read differently"
            : "refused"
        ]++;
        if (!joins && !readsDifferently) failures.push(`${where}: refused`);
        continue;
      }
      if (joins && kind === "to list") {
        failures.push(`${where}: accepted, but joins a read-only list`);
      }
      counts.accepted++;
      counts[kind] = (counts[kind] ?? 0) + 1;
      const written = session.openDocument!.written;
      assertEquals(readItems(written), shownItems(edited), where);
      for (const d of disagreements(written)) {
        failures.push(`${where}: Asciidoctor disagrees at ${d.line}: ${d.why}`);
      }
      // BR-16: only the lists the edit touches change, with separators (blank, //-, blank) on
      // both sides, and for a paragraph that becomes an item its own lines.
      // BR-29: a heading that Delete joins into an item renumbers the later ones, which keep their old
      // IDs on anchor lines of their own (heading-edits_test.ts checks those).
      const kept = new Set(lines);
      const changed = changedLines(
        lines,
        written.split("\n").filter((l) => kept.has(l) || !/^\[\[[^\]]+\]\]$/.test(l)),
      );
      const budget = touchedLines(blocks, id) + 6;
      if (changed > budget) failures.push(`${where}: ${changed} lines changed, ${budget} allowed`);
    }
  }
  await t.step(`edits ${JSON.stringify(counts)}`, () => {});
  assertEquals(failures.slice(0, 15), []);
  assert(counts.accepted > 1000, JSON.stringify(counts));
  assert(
    counts["refused, as it would join a read-only list"] < counts.accepted / 20,
    JSON.stringify(counts),
  );
  assert(
    counts["refused, as the joined text would read differently"] < counts.accepted / 100,
    JSON.stringify(counts),
  );
  for (const kind of KINDS) assert((counts[kind] ?? 0) > 20, JSON.stringify(counts));
});
