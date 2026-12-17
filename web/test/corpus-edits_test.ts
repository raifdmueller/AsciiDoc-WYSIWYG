// BR-02, BR-19, VR-14, VR-15 (S-7): random edits on every editable paragraph of the pinned corpus.
// Text-only edits are byte-identical to R0; mark edits are written so that Asciidoctor renders
// them as the editor shows them, or refused.
import { assert, assertEquals } from "@std/assert";
import { classify } from "../src/model/classifier.ts";
import type { Block } from "../src/model/document.ts";
import { isMarked, type Marks, type Run, toUnits } from "../src/model/inline.ts";
import { readBack, readsBackAround } from "../src/model/self-check.ts";
import { SourceWriter, writeBack } from "../src/model/serializer.ts";
import { classifier } from "../src/model/classifier.ts";
import { corpusFiles, corpusRoots } from "./corpus.ts";
import { renderAlone, runsDisagreement } from "./oracle.ts";
import { isR0Plain, type R0Paragraph, writeBackR0 } from "./r0-writer.ts";
import { textRuns } from "./runs.ts";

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

type Paragraph = Extract<Block, { kind: "paragraph" }>;

function lines(source: string): string[] {
  return source.replace(/^\ufeff/, "").split("\n").map((l) => l.replace(/\s+$/, ""));
}

const WORDS = [
  "new",
  "word",
  "*x*",
  "a_b",
  "C++",
  "{y}",
  "<z>",
  "x#1",
  "`q`",
  "~",
  "-",
  "==",
  "a;",
];

Deno.test("round-trip-r1.feature: Text-only edits are byte-identical to R0", async () => {
  const next = random(2026);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)];
  const failures: string[] = [];
  let compared = 0;
  for await (const { name, source } of corpusFiles(roots)) {
    const blocks = classify(source);
    const all = lines(source);
    const r0: (R0Paragraph | null)[] = blocks.map((b) =>
      b.kind === "paragraph"
        ? { range: b.range, plain: isR0Plain(all.slice(b.range.startLine, b.range.endLine + 1)) }
        : null
    );
    blocks.forEach((b, id) => {
      if (b.kind !== "paragraph" || b.content === null || !r0[id]!.plain) return;
      const words = b.text.split(/[ \t]+/).filter(Boolean);
      for (let n = 0; n < 2; n++) {
        const edited = [...words];
        const at = Math.floor(next() * (edited.length + 1));
        const roll = next();
        if (roll < 0.4 && edited.length > 0) edited[Math.min(at, edited.length - 1)] = pick(WORDS);
        else if (roll < 0.7) edited.splice(at, 0, pick(WORDS), pick(WORDS));
        else edited.splice(at, 2);
        const text = edited.join(" ");
        const before = writeBackR0(source, r0, new Map([[id, text]]));
        const after = writeBack(source, blocks, new Map([[id, textRuns(text)]]));
        compared++;
        if (before !== after) failures.push(`${name}:${b.range.startLine + 1} ${text}`);
      }
    });
  }
  assert(compared > 1000, `only ${compared} edits`);
  assertEquals(failures.slice(0, 5), []);
});

/** The nine kinds of mark edits of spike S-7, on a paragraph's units. */
const KINDS = [
  "bold a plain word",
  "remove all marks from a formatted unit",
  "change a word inside a formatted span",
  "italic inside a word",
  "insert a new link",
  "type markup inside a formatted span",
  "delete a formatted unit",
  "type plain words and *kein* before a formatted unit",
  "make two plain words italic",
] as const;

const plainWord = (u: Run[]) => u.length === 1 && "text" in u[0] && !isMarked(u[0].marks);
const formatted = (u: Run[]) => u.some((r) => isMarked(r.marks));
const E: Marks = { emphasis: true };

/** Applies one kind of edit; null if the paragraph has no unit it applies to. */
function markEdit(units: Run[][], kind: typeof KINDS[number], next: () => number): Run[][] | null {
  const pickIndex = (ok: (u: Run[]) => boolean) => {
    const at = units.map((u, i) => ok(u) ? i : -1).filter((i) => i >= 0);
    return at.length === 0 ? -1 : at[Math.floor(next() * at.length)];
  };
  const out = units.map((u) => [...u]);
  const text = (u: Run[]) => (u[0] as { text: string }).text;
  switch (kind) {
    case "bold a plain word": {
      const i = pickIndex(plainWord);
      if (i < 0) return null;
      out[i] = [{ text: text(out[i]), marks: { strong: true } }];
      return out;
    }
    case "remove all marks from a formatted unit": {
      const i = pickIndex(formatted);
      if (i < 0) return null;
      out[i] = out[i].map((r) =>
        "atom" in r ? { atom: r.atom, marks: {} } : { text: r.text, marks: {} }
      );
      return out;
    }
    case "change a word inside a formatted span":
    case "type markup inside a formatted span": {
      const i = pickIndex((u) => u.some((r) => "text" in r && isMarked(r.marks) && !r.marks.link));
      if (i < 0) return null;
      const k = out[i].findIndex((r) => "text" in r && isMarked(r.marks) && !r.marks.link);
      const r = out[i][k] as { text: string; marks: Marks };
      const typed = kind === "type markup inside a formatted span" ? "a*b_c" : "changed";
      out[i][k] = { text: `${r.text.slice(0, 1)}${typed}${r.text.slice(1)}`, marks: r.marks };
      return out;
    }
    case "italic inside a word": {
      const i = pickIndex((u) => plainWord(u) && /^\p{L}{4,}$/u.test(text(u)));
      if (i < 0) return null;
      const w = text(out[i]);
      out[i] = [{ text: w[0], marks: {} }, { text: w.slice(1, -1), marks: E }, {
        text: w.slice(-1),
        marks: {},
      }];
      return out;
    }
    case "insert a new link": {
      const at = Math.floor(next() * (out.length + 1));
      out.splice(at, 0, [{ text: "new link", marks: { link: "https://example.com/new" } }]);
      return out;
    }
    case "delete a formatted unit": {
      const i = pickIndex(formatted);
      if (i < 0 || out.length < 2) return null;
      out.splice(i, 1);
      return out;
    }
    case "type plain words and *kein* before a formatted unit": {
      const i = pickIndex(formatted);
      if (i < 0) return null;
      out.splice(i, 0, [{ text: "plain", marks: {} }], [{ text: "*kein*", marks: {} }]);
      return out;
    }
    case "make two plain words italic": {
      const i = units.findIndex((u, k) => plainWord(u) && units[k + 1] && plainWord(units[k + 1]));
      if (i < 0) return null;
      out.splice(i, 2, [{ text: `${text(out[i])} ${text(out[i + 1])}`, marks: E }]);
      return out;
    }
  }
}

/** The editor's runs for these units: units separated by one space. */
function display(units: Run[][]): Run[] {
  return units.flatMap((u, i) => i === 0 ? u : [{ text: " ", marks: {} }, ...u]);
}

Deno.test("format-text.feature: Writer fuzz set", async () => {
  const next = random(1216);
  const failures: string[] = [];
  const counts = { accepted: 0, refused: 0 };
  for await (const { name, source } of corpusFiles(roots)) {
    const blocks = classify(source);
    const writer = new SourceWriter(source, blocks);
    blocks.forEach((b, id) => {
      if (b.kind !== "paragraph" || b.content === null) return;
      const kind = KINDS[Math.floor(next() * KINDS.length)];
      const units = markEdit(toUnits(b.content.runs), kind, next);
      if (units === null) return;
      const runs = display(units);
      const edits = new Map([[id, runs]]);
      const written = writeBack(source, blocks, edits);
      // REQ-075: the editor refuses what the writer cannot write or what does not read back.
      const reread = written === null ? null : readBack(classifier, source, blocks, edits, written);
      // REQ-082: the region check while typing decides as the whole-document check does.
      const plan = writer.plan(writer.sequenceFor(edits))!;
      const changed = plan.regions.flatMap((items, k) => items.length > 0 ? [k] : []);
      const around = writer.writePlan(plan) === written &&
        readsBackAround(classifier, source, blocks, writer, plan, changed);
      if (around !== (written !== null && reread !== null)) {
        failures.push(`${name}:${b.range.startLine + 1} ${kind}: region check says ${around}`);
      }
      if (written === null || reread === null) {
        counts.refused++;
        return;
      }
      counts.accepted++;
      const why = asciidoctorDisagrees(written, reread[id] as Paragraph, runs);
      if (why) failures.push(`${name}:${b.range.startLine + 1} ${kind}: ${why}`);
    });
  }
  assertEquals(failures.slice(0, 5), []);
  assert(counts.accepted > 1000, JSON.stringify(counts));
});

/** Asciidoctor renders the written paragraph as the editor's runs, or says why not. */
function asciidoctorDisagrees(written: string, block: Paragraph, runs: Run[]): string | null {
  // The self-check passed: the paragraph keeps its index and reads back as `runs`.
  const paragraph = lines(written).slice(block.range.startLine, block.range.endLine + 1);
  return runsDisagreement(
    paragraph,
    { units: block.content!.units, runs },
    () => renderAlone(paragraph) ?? "",
  );
}
