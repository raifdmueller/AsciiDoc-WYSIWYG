// VR-16, BR-29: section IDs as Asciidoctor.js 3.0.4 makes them, checked on the pinned corpus.
import Asciidoctor from "@asciidoctor/core";
import { assert, assertEquals } from "@std/assert";
import { classify } from "../src/model/classifier.ts";
import {
  baseId,
  DEFAULT_SETTINGS,
  explicitId,
  sectionIds,
  withEntry,
} from "../src/model/section-id.ts";
import { corpusFiles, corpusRoots } from "./corpus.ts";

const asciidoctor = Asciidoctor();
// deno-lint-ignore no-explicit-any
const api = asciidoctor as any;
api.LoggerManager.setLogger(api.NullLogger.create());

/** The IDs Asciidoctor gives to the sections and discrete headings of a source, by title line. */
function asciidoctorIds(source: string): Map<number, string | null> {
  const doc = asciidoctor.load(source, { safe: "safe", sourcemap: true });
  const ids = new Map<number, string | null>();
  type Node = { getContext(): string; getLineNumber(): number; getId(): string | undefined };
  const found = doc.findBy((b: Node) =>
    ["section", "floating_title"].includes(b.getContext())
  ) as unknown as Node[];
  for (const b of found) ids.set(b.getLineNumber() - 1, b.getId() ?? null);
  return ids;
}

/** Our IDs by title line (0-based), with whether they are certain. */
function ourIds(source: string) {
  const blocks = classify(source);
  const ids = sectionIds(source, blocks);
  const out = new Map<number, { id: string | null; certain: boolean }>();
  for (const [block, id] of ids) {
    const b = blocks[block];
    const lines = source.slice(b.range.start, b.range.end).split(/\r?\n/);
    const setext = lines.length >= 2 && /^[=\-~^+]{2,}$/.test(lines[lines.length - 1].trimEnd());
    out.set(b.range.endLine - (setext ? 1 : 0), id);
  }
  return out;
}

Deno.test("VR-16: titles become IDs as Asciidoctor makes them", () => {
  const s = DEFAULT_SETTINGS;
  assertEquals(baseId("Getting started", s), "_getting_started");
  assertEquals(baseId("What's new?", s), "_whats_new");
  assertEquals(baseId("Über uns", s), "_über_uns");
  assertEquals(baseId("A - B . C", s), "_a_b_c");
  assertEquals(baseId("trailing !", s), "_trailing");
  assertEquals(baseId("x__y", s), "_x_y");
  assertEquals(baseId("Getting started", { ...s, prefix: "", separator: "-" }), "getting-started");
  assertEquals(baseId("a_b c", { ...s, separator: "-" }), "_a_b-c");
  assertEquals(baseId("A B", { ...s, separator: "" }), "_ab");
  assertEquals(baseId("-lead", { ...s, prefix: "" }), "lead");
});

Deno.test("VR-16: header attribute entries set prefix, separator and sectids", () => {
  let s = withEntry(DEFAULT_SETTINGS, ":idprefix:");
  assertEquals(s.prefix, "");
  s = withEntry(s, ":idseparator: -");
  assertEquals(s.separator, "-");
  s = withEntry(s, ":idseparator: --");
  assertEquals(s.separator, "-");
  assertEquals(withEntry(DEFAULT_SETTINGS, ":sectids!:").sectids, false);
  assertEquals(withEntry(DEFAULT_SETTINGS, ":!sectids:").sectids, false);
  assertEquals(withEntry(DEFAULT_SETTINGS, ":toc:"), DEFAULT_SETTINGS);
});

Deno.test("VR-16: explicit IDs in metadata", () => {
  assertEquals(explicitId(["[[start]]"]), "start");
  assertEquals(explicitId(["[[start,Start here]]"]), "start");
  assertEquals(explicitId(["[#start.role]"]), "start");
  assertEquals(explicitId(["[appendix#start]"]), "start");
  assertEquals(explicitId(['[id="start"]']), "start");
  assertEquals(explicitId(["[discrete]", ".Title"]), null);
});

Deno.test("VR-16: duplicates count up; claims and unknown titles make an ID uncertain", () => {
  const source =
    "= T\n\n== A\n\n== A\n\n== B {x}\n\n== C\n\nSee <<_c>> and [[_d]].\n\n== D\n\n== E -- F\n";
  const blocks = classify(source);
  const ids = [...sectionIds(source, blocks).values()];
  assertEquals(ids.map((i) => i.id), ["_a", "_a_2", "_b_x", "_c", "_d", "_e_f"]);
  assertEquals(ids.map((i) => i.certain), [true, true, false, true, false, false]);
});

Deno.test("VR-16: a closing marker is no part of the title; :sectids!: gives no IDs", () => {
  const closed = "= T\n\n== Closed ==\n";
  assertEquals([...sectionIds(closed, classify(closed)).values()][0].id, "_closed");
  const off = "= T\n:sectids!:\n\n== A\n";
  assertEquals([...sectionIds(off, classify(off)).values()], [
    { id: null, certain: true, explicit: false },
  ]);
});

Deno.test("VR-16: after an include or an ID attribute in the body, IDs are uncertain", () => {
  for (const between of ["include::other.adoc[]", ":idprefix: x"]) {
    const source = `= T\n\n== A\n\n${between}\n\n== B\n`;
    const ids = [...sectionIds(source, classify(source)).values()];
    assertEquals(ids.map((i) => i.certain), [true, false], between);
  }
});

Deno.test("structure-text.feature: Derived section IDs agree with Asciidoctor", async () => {
  const { roots } = await corpusRoots();
  const failures: string[] = [];
  let certain = 0;
  let uncertain = 0;
  for await (const { name, source } of corpusFiles(roots)) {
    const theirs = asciidoctorIds(source);
    for (const [line, ours] of ourIds(source)) {
      if (!ours.certain) {
        uncertain++;
        continue;
      }
      if (!theirs.has(line)) continue; // not a section for Asciidoctor (in a block, a part intro)
      certain++;
      const id = theirs.get(line);
      if (id !== ours.id) failures.push(`${name}:${line + 1}: ours ${ours.id}, Asciidoctor ${id}`);
    }
  }
  assertEquals(failures.slice(0, 30), [], `${failures.length} of ${certain}`);
  assert(certain > 1000, `certain ${certain}, uncertain ${uncertain}`);
  console.log(`VR-16: ${certain} certain IDs agree, ${uncertain} uncertain`);
});
