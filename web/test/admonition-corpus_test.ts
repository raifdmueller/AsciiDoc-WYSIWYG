// #68, C-15, BR-34, REQ-075: every admonition paragraph of the corpus gets a text edit, a kind
// change, loses its label and gains a new one. Each result must pass the self-check, change only the
// admonition's own lines, and read in Asciidoctor (the oracle) as the editor shows it.
import { assert, assertEquals } from "@std/assert";
import { classifier } from "../src/model/classifier.ts";
import { ADMONITION_LABELS, type SequenceItem } from "../src/model/document.ts";
import { readsBackWhole } from "../src/model/self-check.ts";
import { SourceWriter } from "../src/model/serializer.ts";
import { corpusFiles, corpusRoots } from "./corpus.ts";
import { disagreements } from "./oracle.ts";
import { textRuns } from "./runs.ts";

const { roots } = await corpusRoots();

type Edit = (item: Extract<SequenceItem, { admonition: number | null }>) => SequenceItem;
const EDITS: Record<string, Edit> = {
  "text": (it) => ({ ...it, runs: [...it.runs, ...textRuns(" Added words.")] }),
  "kind": (it) => ({
    ...it,
    label: ADMONITION_LABELS[(ADMONITION_LABELS.indexOf(it.label) + 1) % 5],
  }),
  "to paragraph": (it) => ({ paragraph: it.admonition, runs: it.runs }),
};

Deno.test("#68, C-15: corpus admonition paragraphs take text, kind and label edits", async () => {
  const failures: string[] = [];
  const counts: Record<string, number> = { admonitions: 0, written: 0, refused: 0 };
  for await (const { name, source } of corpusFiles(roots)) {
    const blocks = classifier.read(source);
    if (!blocks.some((b) => b.kind === "admonition")) continue;
    if (disagreements(source).length > 0) continue;
    const writer = new SourceWriter(source, blocks);
    const base = writer.sequenceFor(new Map());
    const lines = source.split("\n");
    base.forEach((item, i) => {
      if (!("admonition" in item)) return;
      counts.admonitions++;
      const block = blocks[item.admonition!];
      for (const [kind, edit] of Object.entries(EDITS)) {
        const sequence = [...base];
        sequence[i] = edit(item);
        const plan = writer.plan(sequence);
        const written = plan && writer.writePlan(plan);
        if (plan === null || written === null) {
          failures.push(`${name}:${block.range.startLine + 1} ${kind}: not written`);
          continue;
        }
        if (!readsBackWhole(classifier, source, blocks, writer, plan)) {
          counts.refused++;
          continue;
        }
        counts.written++;
        // Only the admonition's own lines change, and the lines after it stay in place.
        const out = written.split("\n");
        const { startLine, endLine } = block.range;
        const shift = out.length - lines.length;
        const outside = lines.some((l, n) =>
          n < startLine ? out[n] !== l : n > endLine ? out[n + shift] !== l : false
        );
        if (outside) failures.push(`${name}:${startLine + 1} ${kind}: lines outside changed`);
        for (const d of disagreements(written)) {
          failures.push(`${name}:${startLine + 1} ${kind}: Asciidoctor disagrees: ${d.why}`);
        }
      }
    });
  }
  assertEquals(failures.slice(0, 10), []);
  // 107 admonition paragraphs when this test was written.
  assert(counts.admonitions > 100, JSON.stringify(counts));
  assertEquals(counts.refused, 0, JSON.stringify(counts));
});
