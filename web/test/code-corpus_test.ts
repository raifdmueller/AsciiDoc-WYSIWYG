// round-trip-r2.feature (BR-40, REQ-115, C-14): line edits, emptying, language changes, deletion
// and a new block next to every editable corpus code block. Every write reads back as the editor
// shows it, the check while typing agrees with the whole one, no line outside the block changes,
// and Asciidoctor reads the code the reader reads.
import { assert, assertEquals } from "@std/assert";
import { classifier } from "../src/model/classifier.ts";
import type { CodeItem, SequenceItem } from "../src/model/document.ts";
import { changedRegions, readsBackAround, readsBackWhole } from "../src/model/self-check.ts";
import { SourceWriter } from "../src/model/serializer.ts";
import { keyOf } from "../src/model/sequence-kinds.ts";
import { corpusFiles, corpusRoots } from "./corpus.ts";
import { disagreements } from "./oracle.ts";

const { roots } = await corpusRoots();

const EDITS = [
  "line",
  "insert",
  "delete",
  "empty",
  "language",
  "plain",
  "remove",
  "new",
] as const;
type Edit = typeof EDITS[number];

/** The base sequence with `edit` applied to the code item at `at`; null where it does not apply. */
function edited(base: SequenceItem[], at: number, edit: Edit): SequenceItem[] | null {
  const s = [...base];
  const code = s[at] as CodeItem;
  const lines = code.text === "" ? [] : code.text.split("\n");
  const middle = Math.floor(lines.length / 2);
  const text = (l: string[]) => ({ ...code, text: l.join("\n") });
  switch (edit) {
    case "line":
      if (lines.length === 0) return null;
      s[at] = text(lines.map((l, i) => i === middle ? `${l} // edited  ` : l));
      return s;
    case "insert":
      s[at] = text([...lines.slice(0, middle), "    inserted\t<1>", ...lines.slice(middle)]);
      return s;
    case "delete":
      if (lines.length === 0) return null;
      s[at] = text(lines.filter((_, i) => i !== middle));
      return s;
    case "empty":
      s[at] = text([]);
      return s;
    case "language":
      if (code.literal) return null;
      s[at] = { ...code, language: code.language === "bash" ? "python" : "bash" };
      return s;
    case "plain":
      if (code.language === null) return null;
      s[at] = { ...code, language: null };
      return s;
    case "remove":
      s.splice(at, 1);
      return s;
    case "new":
      s.splice(at + 1, 0, { code: null, language: "yaml", literal: false, text: "a: 1\n  b: two" });
      return s;
  }
}

/** Whether `after` keeps the base lines before line `from` and after line `to` unchanged. */
function keepsOutside(before: string[], after: string[], from: number, to: number): boolean {
  const tail = before.length - 1 - to;
  if (after.length < Math.max(0, from) + Math.max(0, tail)) return false;
  for (let i = 0; i < from; i++) if (before[i] !== after[i]) return false;
  for (let i = 1; i <= tail; i++) {
    if (before[before.length - i] !== after[after.length - i]) return false;
  }
  return true;
}

Deno.test("round-trip-r2.feature: Random code edits are written byte for byte", async () => {
  const failures: string[] = [];
  const counts = { blocks: 0, written: 0, refused: 0, oracle: 0 };
  for await (const { name, source } of corpusFiles(roots)) {
    const read = classifier.read(source);
    if (!read.some((b) => b.kind === "code") || disagreements(source).length > 0) continue;
    const writer = new SourceWriter(source, read);
    const base = writer.sequenceFor(new Map());
    const basePlan = writer.plan(base)!;
    const lines = source.split("\n");
    base.forEach((item, at) => {
      if (!("code" in item)) return;
      counts.blocks++;
      const block = read[keyOf(item)!];
      EDITS.forEach((edit, k) => {
        const sequence = edited(base, at, edit);
        if (sequence === null) return;
        const where = `${name}:${block.range.startLine + 1} ${edit}`;
        const plan = writer.plan(sequence);
        const written = plan && writer.writePlan(plan);
        if (plan === null || written === null) {
          // BR-17: nothing goes between a block and a callout list or comment that touches it.
          const next = read[keyOf(item)! + 1];
          if (edit === "new" && next?.range.startLine === block.range.endLine + 1) {
            return void counts.refused++;
          }
          return void failures.push(`${where}: not written`);
        }
        const whole = readsBackWhole(classifier, source, read, writer, plan);
        if (!whole) return void failures.push(`${where}: does not read back`);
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
        // BR-40: only the block's lines change; a removed block takes one blank line along.
        if (
          !keepsOutside(
            lines,
            written.split("\n"),
            block.range.startLine - 1,
            block.range.endLine + 1,
          )
        ) {
          failures.push(`${where}: a line outside the block changed`);
        }
        if (k === counts.blocks % EDITS.length) {
          counts.oracle++;
          for (const d of disagreements(written)) {
            failures.push(`${where}: Asciidoctor disagrees at ${d.line}: ${d.why}`);
          }
        }
      });
    });
  }
  assertEquals(failures.slice(0, 10), []);
  assert(counts.blocks >= 380, JSON.stringify(counts));
  assert(counts.refused <= counts.written / 100, JSON.stringify(counts));
});
