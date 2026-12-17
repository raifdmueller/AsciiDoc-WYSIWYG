// SUC-07 self-check, REQ-082: the reader can read a region of a document on its own, starting in
// the state it has at the region's first block, and then reads it as the whole document does.
import { assert, assertEquals } from "@std/assert";
import { classifier } from "../src/model/classifier.ts";
import type { Block } from "../src/model/document.ts";
import { blockShape, contextBounds } from "../src/model/self-check.ts";
import { ADVERSARIAL } from "./adversarial.ts";
import { corpusFiles, corpusRoots } from "./corpus.ts";

/** Blocks `from` to `to`, read together with their context blocks only. */
function regionShapes(source: string, blocks: Block[], from: number, to: number): string[] {
  const [first, last] = contextBounds(blocks, from, to);
  const text = source.slice(blocks[first].range.start, blocks[last].range.end);
  const context = classifier.contextAt(source, blocks, first);
  const read = classifier.read(text, context).map((b) => blockShape(b, text));
  return read.slice(from - first, to - first + 1);
}

function fullShapes(source: string, blocks: Block[], from: number, to: number): string[] {
  return blocks.slice(from, to + 1).map((b) => blockShape(b, source));
}

/** Blocks whose region read differs from the whole read, as `index: shapes`. */
function regionDifferences(source: string): string[] {
  const blocks = classifier.read(source);
  const out: string[] = [];
  // The self-check reads regions only around edits; C-00 documents have nothing to edit.
  if (!blocks.some((b) => b.kind === "paragraph" && b.content !== null)) return out;
  for (let i = 0; i < blocks.length; i++) {
    const from = Math.max(0, i - 1);
    const to = Math.min(blocks.length - 1, i + 1);
    const region = regionShapes(source, blocks, from, to);
    const full = fullShapes(source, blocks, from, to);
    if (JSON.stringify(region) !== JSON.stringify(full)) {
      out.push(
        `${i}: ${JSON.stringify(full).slice(0, 120)} / ${JSON.stringify(region).slice(0, 120)}`,
      );
    }
  }
  return out;
}

Deno.test("SUC-07: a region after the header starts after the header check", () => {
  const source = "= Title\n\nFirst.\n\n= Not a header\n";
  const blocks = classifier.read(source);
  assertEquals(classifier.contextAt(source, blocks, 1), {
    afterHeader: true,
    inPartIntro: false,
    inList: false,
  });
  assertEquals(regionShapes(source, blocks, 1, 2), fullShapes(source, blocks, 1, 2));
});

Deno.test("SUC-07: a region after leading comments only still checks for the header", () => {
  const source = "// note\n\n= Title\n\nText.\n";
  const blocks = classifier.read(source);
  assertEquals(classifier.contextAt(source, blocks, 1), {
    afterHeader: false,
    inPartIntro: false,
    inList: false,
  });
  assertEquals(regionShapes(source, blocks, 1, 2), fullShapes(source, blocks, 1, 2));
});

Deno.test("SUC-07: a region in the intro of a part starts in the part intro", () => {
  const source =
    "= Book\n:doctype: book\n\n= Part\n\nIntro.\n\nMore intro.\n\n== Chapter\n\nText.\n";
  const blocks = classifier.read(source);
  assertEquals(classifier.contextAt(source, blocks, 3).inPartIntro, true);
  assertEquals(classifier.contextAt(source, blocks, 5).inPartIntro, false);
  for (let i = 1; i < blocks.length - 1; i++) {
    assertEquals(regionShapes(source, blocks, i, i + 1), fullShapes(source, blocks, i, i + 1));
  }
});

Deno.test("SUC-07: region reads agree with whole reads on the adversarial set", () => {
  const failures = ADVERSARIAL.flatMap((a) =>
    regionDifferences(a.source).map((d) => `${a.origin}: ${d}`)
  );
  assertEquals(failures, []);
});

Deno.test("SUC-07: region reads agree with whole reads on the corpus", async () => {
  const { roots } = await corpusRoots();
  const failures: string[] = [];
  let regions = 0;
  for await (const { name, source } of corpusFiles(roots)) {
    regions += classifier.read(source).length;
    for (const d of regionDifferences(source)) failures.push(`${name} ${d}`);
  }
  assert(regions > 1000);
  assertEquals(failures, []);
});

Deno.test("SUC-07: the context of a region reaches an empty term across several comments", () => {
  const source = "= T\n\nTerm::\n\n// one\n\n// two\n\nText after the term.\n\nLast.\n";
  const blocks = classifier.read(source);
  const text = blocks.findIndex((b) => source.slice(b.range.start).startsWith("Text"));
  assertEquals(blocks[text].kind, "unsupported");
  assertEquals(regionShapes(source, blocks, text, text), fullShapes(source, blocks, text, text));
});
