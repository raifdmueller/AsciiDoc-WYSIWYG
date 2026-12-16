// BR-19, BR-22, VR-15: random formatting edits through the editor's own commands on every editable
// paragraph of the pinned corpus. Each edit goes the writer's way: editor state, Session (writer and
// self-check), source. Asciidoctor.js must render the edited paragraph exactly as the editor shows
// it, or the editor refuses the edit (REQ-075).
import { assert, assertEquals } from "@std/assert";
import type { Node as PMNode } from "prosemirror-model";
import { type Command, EditorState, TextSelection, type Transaction } from "prosemirror-state";
import { editingPlugins, toggleFormat } from "../src/editing.ts";
import { editorSequence, paragraphRuns, toProseMirror } from "../src/editor-view.ts";
import { applyLink, linkContext, removeLink, startLink } from "../src/link.ts";
import { classify } from "../src/model/classifier.ts";
import { Session } from "../src/session.ts";
import { corpusFiles, corpusRoots } from "./corpus.ts";
import { FakeStore } from "./fake-store.ts";
import { readerRuns } from "./html-runs.ts";
import { renderAlone, runsDisagreement } from "./oracle.ts";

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
  "bold",
  "italic",
  "monospace",
  "bold twice",
  "link",
  "link at the cursor",
  "remove a link",
  "change a link's address",
] as const;
type Kind = typeof KINDS[number];
const LINK_EDITS: Kind[] = ["remove a link", "change a link's address"];

/** Addresses the writer might enter: `_` and `~` are encoded (VR-12), the rest kept. */
const ADDRESSES = [
  "https://example.com/a_b",
  "http://example.com/~user/x?y=1&z=2#top",
  "https://docs.example.com/x",
];

/** Runs `command` on `state`; the new state, or null if it changed nothing. */
function run(state: EditorState, command: Command): EditorState | null {
  let next: EditorState | null = null;
  command(state, (tr: Transaction) => (next = state.apply(tr)));
  return next;
}

/** A random selection in the paragraph at `start` (inside the paragraph node), or a cursor. */
function selection(doc: PMNode, start: number, size: number, next: () => number, cursor: boolean) {
  const a = start + Math.floor(next() * (size + 1));
  const b = cursor ? a : start + Math.floor(next() * (size + 1));
  return TextSelection.create(doc, Math.min(a, b), Math.max(a, b));
}

/** The first link in the paragraph at `start`, as a cursor inside it; null if it has none. */
function inLink(doc: PMNode, start: number, paragraph: PMNode): TextSelection | null {
  let at: number | null = null;
  paragraph.forEach((child, offset) => {
    const link = child.marks.some((m) => m.type.name === "link" || m.type.name === "url");
    if (at === null && link && child.isText) at = start + offset + 1;
  });
  return at === null ? null : TextSelection.create(doc, at);
}

/** One edit of `kind` on the paragraph at `start`; null if it does not apply. */
function edit(base: EditorState, start: number, kind: Kind, next: () => number) {
  const paragraph = base.doc.resolve(start).parent;
  const size = paragraph.content.size;
  const address = ADDRESSES[Math.floor(next() * ADDRESSES.length)];
  const withSelection = (sel: TextSelection | null) =>
    sel === null ? null : base.apply(base.tr.setSelection(sel));
  switch (kind) {
    case "bold":
    case "italic":
    case "monospace": {
      const state = withSelection(selection(base.doc, start, size, next, false));
      const mark = kind === "bold" ? "strong" : kind === "italic" ? "emphasis" : "monospace";
      return state && run(state, toggleFormat(mark));
    }
    case "bold twice": {
      const state = withSelection(selection(base.doc, start, size, next, false));
      const once = state && run(state, toggleFormat("strong"));
      if (once === null) return null;
      const again = once.apply(once.tr.setSelection(selection(once.doc, start, size, next, false)));
      return run(again, toggleFormat("strong"));
    }
    case "link":
    case "link at the cursor": {
      const state = withSelection(selection(base.doc, start, size, next, kind !== "link"));
      if (state === null) return null;
      let opened = state;
      if (startLink(state, (tr) => (opened = state.apply(tr))) === null) return null;
      const outcome = applyLink(opened, address, "new words");
      return "error" in outcome ? null : opened.apply(outcome.tr);
    }
    case "remove a link":
    case "change a link's address": {
      const state = withSelection(inLink(base.doc, start, paragraph));
      if (state === null || linkContext(state).kind !== "edit") return null;
      if (kind === "remove a link") return state.apply(removeLink(state));
      const outcome = applyLink(state, address);
      return "error" in outcome ? null : state.apply(outcome.tr);
    }
  }
}

Deno.test("round-trip-r1.feature: Random formatting edits render as shown", async () => {
  const next = random(3112);
  const failures: string[] = [];
  const counts = { accepted: 0, refused: 0 } as Record<string, number>;
  for await (const { name, source } of corpusFiles(roots)) {
    const store = new FakeStore();
    store.files.set(name, source);
    const session = new Session(store);
    const view = await session.start("tok", name);
    if (view.kind !== "document") continue;
    const base = EditorState.create({
      doc: toProseMirror(view.blocks),
      plugins: editingPlugins({ onHint: () => {}, nextKey: view.blocks.length }),
    });
    const paragraphs: { start: number; id: number }[] = [];
    base.doc.forEach((node, offset) => {
      if (node.type.name === "paragraph") {
        paragraphs.push({ start: offset + 1, id: node.attrs.blockId });
      }
    });
    for (const { start, id } of paragraphs) {
      // Few paragraphs have links: those get a link edit every other time.
      const paragraph = base.doc.resolve(start).parent;
      const linked = inLink(base.doc, start, paragraph) !== null && next() < 0.5;
      const kind = linked
        ? LINK_EDITS[Math.floor(next() * LINK_EDITS.length)]
        : KINDS[Math.floor(next() * KINDS.length)];
      const edited = edit(base, start, kind, next);
      if (edited === null || edited.doc.eq(base.doc)) continue;
      const where = `${name} block ${id} ${kind}`;
      if (!session.edit(editorSequence(edited.doc)).accepted) {
        counts.refused++;
        continue;
      }
      counts.accepted++;
      counts[kind] = (counts[kind] ?? 0) + 1;
      // The editor shows these runs; the written source must read back and render as them.
      const shown = paragraphRuns(edited.doc.child(base.doc.resolve(start).index(0)));
      const written = session.openDocument!.written;
      const block = classify(written)[id];
      if (block?.kind !== "paragraph" || block.content === null) {
        failures.push(`${where}: no editable paragraph after writing`);
        continue;
      }
      // Whitespace between units is not kept (SUC-07): compare as Asciidoctor would show it.
      assertEquals(readerRuns(block.content.runs), readerRuns(shown), where);
      const lines = written.split("\n").slice(block.range.startLine, block.range.endLine + 1);
      const why = runsDisagreement(
        lines,
        { units: block.content.units, runs: shown },
        () => renderAlone(lines) ?? "",
      );
      if (why) failures.push(`${where}: ${why}`);
    }
  }
  assertEquals(failures.slice(0, 5), []);
  assert(counts.accepted > 1000, JSON.stringify(counts));
  for (const kind of KINDS) assert((counts[kind] ?? 0) > 20, JSON.stringify(counts));
});
