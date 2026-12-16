/**
 * ARCH-13: writes the editable paragraphs of the corpus as JSON, for scripts/ruby-oracle.rb to check
 * against Ruby Asciidoctor. Usage: deno task oracle:ruby
 */
import { classify } from "../web/src/model/classifier.ts";
import { corpusFiles, corpusRoots } from "../web/test/corpus.ts";

const { roots, missing } = await corpusRoots();
if (missing.length > 0) throw new Error(`corpus not fetched: ${missing.join(", ")}`);
const files = [];
for await (const { name, source } of corpusFiles(roots)) {
  const lines = source.replace(/^﻿/, "").split("\n").map((l) => l.replace(/\s+$/, ""));
  const paragraphs = classify(source)
    .filter((b) => b.kind === "paragraph" && b.plain)
    .map((b) => ({
      line: b.range.startLine + 1,
      lines: lines.slice(b.range.startLine, b.range.endLine + 1),
    }));
  files.push({ name, source, paragraphs });
}
console.log(JSON.stringify(files));
