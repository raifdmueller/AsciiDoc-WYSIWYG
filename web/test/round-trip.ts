// BR-01 in its strong form: rewriting every editable paragraph with its own content changes no byte
// (round-trip-r1.feature: Every corpus document reads and writes back unchanged).
import { classify } from "../src/model/classifier.ts";
import type { Run } from "../src/model/inline.ts";
import { writeBack } from "../src/model/serializer.ts";

export function roundTripProblems(source: string): string[] {
  const blocks = classify(source);
  const edits = new Map<number, readonly Run[]>();
  blocks.forEach((b, id) => {
    if (b.kind === "paragraph" && b.content !== null) edits.set(id, b.content.runs);
  });
  const written = writeBack(source, blocks, edits);
  if (written === source) return [];
  if (written === null) return ["the writer refuses to write the document back"];
  const a = source.split("\n");
  const b = written.split("\n");
  const line = a.findIndex((l, i) => l !== b[i]);
  return [`line ${line + 1}: ${JSON.stringify(a[line])} became ${JSON.stringify(b[line])}`];
}
