// round-trip-r2.feature (BR-39, C-13): random description and title edits, deletion and a new image
// next to every editable corpus block image. Every write reads back as the editor shows it, the
// check while typing agrees, no line outside the image changes, and Asciidoctor reads the new alt
// text and title and the old other attributes.
import { assert, assertEquals } from "@std/assert";
import Asciidoctor from "@asciidoctor/core";
import { classifier } from "../src/model/classifier.ts";
import type { ImageItem, SequenceItem } from "../src/model/document.ts";
import { changedRegions, readsBackAround, readsBackWhole } from "../src/model/self-check.ts";
import { SourceWriter } from "../src/model/serializer.ts";
import { keyOf } from "../src/model/sequence-kinds.ts";
import { corpusFiles, corpusRoots } from "./corpus.ts";
import { disagreements } from "./oracle.ts";

const { roots } = await corpusRoots();
const asciidoctor = Asciidoctor();
// deno-lint-ignore no-explicit-any
(asciidoctor as any).LoggerManager.setLogger((asciidoctor as any).NullLogger.create());

const DESCRIPTIONS = ["Company logo, blue", 'The "new" view', "it's", "  spaced  ", "x]y", "plain"];
const TITLES = ["The logo", "A & B", "Step 1: build"];

/** Asciidoctor's attributes of the image at `line` (1-based), with its alt text and title. */
function imageAt(source: string, line: number): Record<string, unknown> | null {
  const doc = asciidoctor.load(source, { safe: "safe", sourcemap: true });
  // deno-lint-ignore no-explicit-any
  const x = (doc.findBy({ context: "image" }) as any[]).find((i) => i.getLineNumber() === line);
  if (x === undefined) return null;
  const attributes = { ...x.getAttributes() };
  delete attributes.$positional;
  // A titled image gets a figure number: Asciidoctor's bookkeeping, no attribute of the macro.
  delete attributes.attribute_entries;
  return { ...attributes, title: x.hasTitle() ? x.getTitle() : null };
}

Deno.test("round-trip-r2.feature: Random description edits keep the other image attributes", async () => {
  const failures: string[] = [];
  const counts = { images: 0, written: 0, oracle: 0 };
  let k = 0;
  for await (const { name, source } of corpusFiles(roots)) {
    const read = classifier.read(source);
    if (!read.some((b) => b.kind === "image") || disagreements(source).length > 0) continue;
    const writer = new SourceWriter(source, read);
    const base = writer.sequenceFor(new Map());
    const basePlan = writer.plan(base)!;
    const lines = source.split("\n");
    base.forEach((item, at) => {
      if (!("image" in item)) return;
      counts.images++;
      const block = read[keyOf(item)!];
      if (block.kind !== "image") return;
      const description = DESCRIPTIONS[k % DESCRIPTIONS.length];
      const title = TITLES[k % TITLES.length];
      k++;
      const edits: [string, SequenceItem[]][] = [
        ["description", replace(base, at, { ...item, description })],
        ["title", replace(base, at, { ...item, title })],
        ["no title", replace(base, at, { ...item, title: null })],
        ["both", replace(base, at, { ...item, description: "", title })],
        ["remove", base.filter((_, i) => i !== at)],
        ["new", [...base.slice(0, at + 1), newImage, ...base.slice(at + 1)]],
      ];
      for (const [edit, sequence] of edits) {
        const where = `${name}:${block.macroLine + 1} ${edit}`;
        const plan = writer.plan(sequence);
        const written = plan && writer.writePlan(plan);
        if (plan === null || written === null) {
          failures.push(`${where}: not written`);
          continue;
        }
        if (!readsBackWhole(classifier, source, read, writer, plan)) {
          failures.push(`${where}: does not read back`);
          continue;
        }
        const around = readsBackAround(
          classifier,
          source,
          read,
          writer,
          plan,
          changedRegions(basePlan, plan),
        );
        if (!around) failures.push(`${where}: the check while typing refuses it`);
        counts.written++;
        const after = written.split("\n");
        const delta = after.length - lines.length;
        const from = block.range.startLine;
        const to = block.range.endLine;
        const outsideKept = lines.slice(0, from - 1).every((l, i) => after[i] === l) &&
          lines.slice(to + 2).every((l, i) => after[to + 2 + delta + i] === l);
        if (!outsideKept) failures.push(`${where}: a line outside the image changed`);
        if (edit === "remove" || edit === "new") continue;
        // Asciidoctor reads the new alt text and title, and the other attributes as before.
        counts.oracle++;
        const titled = edit === "title" || edit === "both";
        const shift = titled && block.titleLine === null
          ? 1
          : edit === "no title" && block.titleLine !== null
          ? -1
          : 0;
        const theirs = imageAt(written, block.macroLine + 1 + shift);
        const was = imageAt(source, block.macroLine + 1);
        if (theirs === null || was === null) {
          failures.push(`${where}: no Asciidoctor image`);
          continue;
        }
        const wanted = sequence.find((it): it is ImageItem =>
          "image" in it && it.image === item.image
        )!;
        const expected = { ...was };
        if (wanted.description !== item.description) {
          delete expected["default-alt"];
          delete theirs["default-alt"];
          if (wanted.description === "") {
            expected.alt = theirs.alt;
          } else expected.alt = wanted.description;
        }
        expected.title = wanted.title === null ? null : theirs.title;
        if (wanted.title !== null && theirs.title !== htmlOf(wanted.title)) {
          failures.push(`${where}: title ${theirs.title}`);
        }
        if (JSON.stringify(sorted(theirs)) !== JSON.stringify(sorted(expected))) {
          failures.push(
            `${where}: attributes ${JSON.stringify(theirs)} not ${JSON.stringify(expected)}`,
          );
        }
        for (const d of disagreements(written)) {
          failures.push(`${where}: Asciidoctor disagrees at ${d.line}: ${d.why}`);
        }
      }
    });
  }
  assertEquals(failures.slice(0, 10), []);
  // 88 corpus block images: 55 lie in `ifdef::arc42help[]` and stay read-only (AL-14), 6 are
  // examples in code or comments.
  assert(counts.images >= 27, JSON.stringify(counts));
  assert(counts.oracle >= counts.images * 4, JSON.stringify(counts));
});

const newImage: SequenceItem = {
  image: null,
  target: "new image.png",
  description: "A new, shiny picture",
  title: null,
};

function replace(base: SequenceItem[], at: number, item: SequenceItem): SequenceItem[] {
  return base.map((it, i) => i === at ? item : it);
}

function htmlOf(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function sorted(o: Record<string, unknown>): [string, unknown][] {
  return Object.entries(o).sort(([a], [b]) => a.localeCompare(b));
}
