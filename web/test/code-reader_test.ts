// UC-10, C-14, BR-40: the reader finds editable code blocks; Asciidoctor agrees (ADR-002).
import { assertEquals } from "@std/assert";
import { classify } from "../src/model/classifier.ts";
import type { Block } from "../src/model/document.ts";
import { disagreements } from "./oracle.ts";

type Code = Extract<Block, { kind: "code" }>;

const codes = (source: string) =>
  classify(source).filter((b): b is Code => b.kind === "code").map((b) => ({
    lines: [b.range.startLine, b.range.endLine],
    delimiter: b.delimiter,
    literal: b.literal,
    language: b.language,
    text: b.text,
  }));

const kinds = (source: string) => classify(source).map((b) => b.kind);

Deno.test("edit-code.feature: A code block shows in monospace with its language", () => {
  const source = 'Intro.\n\n[source,bash]\n----\n./gradlew build\necho  "two  spaces"\n----\n';
  assertEquals(codes(source), [{
    lines: [2, 6],
    delimiter: "----",
    literal: false,
    language: "bash",
    text: './gradlew build\necho  "two  spaces"',
  }]);
  assertEquals(disagreements(source), []);
});

Deno.test("C-14: listing and literal blocks, with and without style and language", () => {
  const cases: [string, boolean, string | null][] = [
    ["----\nx\n----\n", false, null],
    ["[source]\n----\nx\n----\n", false, null],
    ["[listing]\n----\nx\n----\n", false, null],
    ["[,ruby]\n------\nx\n------\n", false, "ruby"],
    ["[source, c++]\n----\nx\n----\n", false, "c++"],
    ["[source%linenums,java,indent=0]\n----\nx\n----\n", false, "java"],
    ["....\nx\n....\n", true, null],
    ["[literal]\n.....\nx\n.....\n", true, null],
    [".Build\n[[build]]\n[source,bash]\n----\nx\n----\n", false, "bash"],
  ];
  for (const [source, literal, language] of cases) {
    assertEquals(codes(source).map((c) => [c.literal, c.language, c.text]), [[
      literal,
      language,
      "x",
    ]], source);
    assertEquals(disagreements(source), [], source);
  }
});

Deno.test("BR-40: code keeps its spaces, tabs, callouts and attribute references byte for byte", () => {
  const source = "----\n  a\t b  \n{not-replaced} <1>\n\n  \n----\n";
  assertEquals(codes(source)[0].text, "  a\t b  \n{not-replaced} <1>\n\n  ");
  assertEquals(codes("----\r\nx \r\ny\r\n----\r\n")[0].text, "x \ny");
  assertEquals(codes("----\n----\n")[0].text, "");
});

Deno.test("edit-code.feature: Code that Asciidoctor would change stays read-only", () => {
  const big = "x".repeat(100) + "\n";
  for (
    const source of [
      '[source,bash,subs="attributes+"]\n----\nx\n----\n',
      "[subs=attributes+]\n----\nx\n----\n",
      "----\ninclude::other.adoc[]\n----\n",
      "----\n\\include::other.adoc[]\n----\n",
      "----\n\\ifdef::x[]\n----\n",
      "----\nifdef::x[]\na\nendif::[]\n----\n",
      `----\n${big.repeat(660)}----\n`,
      "[source,{lang}]\n----\nx\n----\n",
      // An attribute reference may stand for `subs=…`.
      ":x: subs=attributes+\n\n[source,bash,{x}]\n----\n{x}\n----\n",
      // Asciidoctor puts a block attached with + into the term before it.
      "Term:: d\n+\n----\nx\n----\n",
      "[listing,bash]\n----\nx\n----\n",
      "[source,bash]\n....\nx\n....\n",
      "[literal]\n----\nx\n----\n",
      "[verse]\n____\nx\n____\n",
      "----\nx\n",
      "Text.\n----\nx\n----\n",
    ]
  ) {
    assertEquals(codes(source), [], source);
  }
});

Deno.test("C-14: a code block in a box is read inside the box", () => {
  const source = "====\nRun:\n\n[source,bash]\n----\nmake\n----\n====\n";
  assertEquals(kinds(source), ["fence", "paragraph", "code", "fence"]);
  assertEquals(codes(source)[0].text, "make");
  assertEquals(disagreements(source), []);
});

Deno.test("AL-15: a code block shows only its own language, not one it takes from source-language", () => {
  const source = ":source-language: ruby\n\n[source]\n----\nx\n----\n\n----\ny\n----\n";
  assertEquals(codes(source).map((c) => c.language), [null, null]);
  assertEquals(disagreements(source), []);
});
