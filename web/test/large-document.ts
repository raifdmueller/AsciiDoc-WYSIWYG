// QS-16, REQ-082: "a 1 MiB document built from corpus paragraphs, headings and lists"
// (round-trip-r1.feature). Deterministic: files in name order, repeated until the size is reached.
import { classify } from "../src/model/classifier.ts";
import { P } from "../src/model/patterns.ts";
import { corpusFiles, corpusRoots } from "./corpus.ts";

export const MIB = 1024 * 1024;

/** A picture macro that names a file, not a web address: the editor would load it (REQ-103). */
export const PICTURE_FILE = /image::?(?![a-z][a-z0-9+.-]*:)[^\s[]+\[/i;

export async function largeDocument(bytes = MIB): Promise<string> {
  const { roots } = await corpusRoots();
  const files: { name: string; source: string }[] = [];
  for await (const f of corpusFiles(roots)) files.push(f);
  files.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const blocks: string[] = [];
  for (const { source } of files) {
    const text = source.replace(/^\ufeff/, "").replace(/\r\n/g, "\n");
    for (const b of classify(text)) {
      const part = text.slice(b.range.start, b.range.end).trimEnd();
      const isList = b.kind === "unsupported" && P.LIST.test(part);
      // The measured project has no pictures; a missing one answers 404 (REQ-108).
      if (PICTURE_FILE.test(part)) continue;
      if (b.kind === "paragraph" || (b.kind === "heading" && b.level >= 1) || isList) {
        blocks.push(part);
      }
    }
  }
  const encoder = new TextEncoder();
  const parts = ["= Large document"];
  let size = encoder.encode(parts[0]).length;
  for (let i = 0; size < bytes; i++) {
    const part = blocks[i % blocks.length];
    parts.push(part);
    size += encoder.encode(part).length + 2;
  }
  return parts.join("\n\n") + "\n";
}
