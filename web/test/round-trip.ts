// BR-01 in its strong form: rewriting every editable paragraph with its own text changes no byte.
import { classify } from "../src/model/classifier.ts";
import { writeBack } from "../src/model/serializer.ts";

export function roundTripProblems(source: string): string[] {
  const blocks = classify(source);
  const edits = new Map<number, string>();
  blocks.forEach((b, id) => {
    if (b.kind === "paragraph" && b.plain) edits.set(id, b.text);
  });
  const written = writeBack(source, blocks, edits);
  if (written === source) return [];
  const a = source.split("\n");
  const b = written.split("\n");
  const line = a.findIndex((l, i) => l !== b[i]);
  return [`line ${line + 1}: ${JSON.stringify(a[line])} became ${JSON.stringify(b[line])}`];
}
