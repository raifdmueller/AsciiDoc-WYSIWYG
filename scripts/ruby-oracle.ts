/**
 * ARCH-13, VR-14: writes the editable paragraphs of the corpus as JSON, with the runs the reader
 * found, for scripts/ruby-oracle.rb to render with Ruby Asciidoctor and scripts/ruby-oracle-compare.ts
 * to compare. Usage: deno task oracle:ruby
 */
import { classify } from "../web/src/model/classifier.ts";
import { corpusFiles, corpusRoots } from "../web/test/corpus.ts";
import { hasAtom, readerRuns, withPlaceholders } from "../web/test/html-runs.ts";

const { roots, missing } = await corpusRoots();
if (missing.length > 0) throw new Error(`corpus not fetched: ${missing.join(", ")}`);
const files = [];
for await (const { name, source } of corpusFiles(roots)) {
  const lines = source.replace(/^\ufeff/, "").split("\n").map((l) => l.replace(/\s+$/, ""));
  const paragraphs = classify(source).flatMap((b) => {
    if (b.kind !== "paragraph" || b.content === null) return [];
    const own = lines.slice(b.range.startLine, b.range.endLine + 1);
    return [{
      line: b.range.startLine + 1,
      lines: own,
      // With atoms, Ruby renders the paragraph alone with placeholders (as the Asciidoctor.js oracle).
      alone: hasAtom(b.content) ? withPlaceholders(own, b.content) : null,
      expected: readerRuns(b.content.runs),
    }];
  });
  files.push({ name, source, paragraphs });
}
console.log(JSON.stringify(files));
