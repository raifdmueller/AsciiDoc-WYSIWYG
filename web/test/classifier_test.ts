// SUC-05: classification rules C-00 to C-09, plus the adversarial cases of the R0 review (SPEC-01, -02, -05, -14).
import { assertEquals } from "@std/assert";
import { classify } from "../src/model/classifier.ts";
import type { Block } from "../src/model/document.ts";

/** Compact form: kind[:detail]@startLine-endLine (lines counted from 1). */
function summary(source: string): string[] {
  return classify(source).map((b) =>
    `${describe(b)}@${b.range.startLine + 1}-${b.range.endLine + 1}`
  );
}

function describe(b: Block): string {
  switch (b.kind) {
    case "header":
      return `header:${b.title ?? ""}`;
    case "heading":
      return `heading${b.level}:${b.text}`;
    case "paragraph":
      return `${b.content !== null ? "text" : "readonly"}:${b.text}`;
    default:
      return b.kind;
  }
}

Deno.test("SUC-05: title, headings and plain paragraphs", () => {
  assertEquals(
    summary("= User Guide\n\n== Getting started\n\nInstall the tool first.\nThen start it.\n"),
    [
      "header:User Guide@1-1",
      "heading1:Getting started@3-3",
      "text:Install the tool first. Then start it.@5-6",
    ],
  );
});

Deno.test("SUC-05 C-01: preprocessor regions, single-line conditionals and includes", () => {
  assertEquals(summary("ifdef::a[]\nText.\nifdef::b[]\nX\nendif::b[]\nendif::a[]\n\nAfter."), [
    "unsupported@1-6",
    "text:After.@8-8",
  ]);
  assertEquals(summary("ifdef::backend-html5[Only in HTML.]"), ["unsupported@1-1"]);
  assertEquals(summary("ifeval::[{x} > 1]\nText.\nendif::[]\n\nAfter."), [
    "unsupported@1-3",
    "text:After.@5-5",
  ]);
  assertEquals(summary("Before.\n\ninclude::other.adoc[]\n\nAfter."), [
    "text:Before.@1-1",
    "unsupported@3-3",
    "text:After.@5-5",
  ]);
  assertEquals(summary("ifndef::x[]\nNever closed."), ["unsupported@1-2"]);
});

Deno.test("SUC-05 C-08: groups touching a preprocessor directive are unsupported", () => {
  // Asciidoctor removes directives before parsing, so the paragraph continues across them.
  assertEquals(summary("Text.\nifndef::x[]\nmore\nendif::[]\nTail.").map((s) => s.split("@")[0]), [
    "unsupported",
    "unsupported",
    "unsupported",
  ]);
  assertEquals(summary("Text.\ninclude::a.adoc[]\nTail.").map((s) => s.split("@")[0]), [
    "unsupported",
    "unsupported",
    "unsupported",
  ]);
  assertEquals(summary("Text.\n\ninclude::a.adoc[]\n\nTail.").map((s) => s.split("@")[0]), [
    "text:Text.",
    "unsupported",
    "text:Tail.",
  ]);
});

Deno.test("SUC-05 C-02: comment lines and comment blocks are hidden; /// is not a comment", () => {
  assertEquals(summary("// note\n\n////\nblock\n////\n\nText."), [
    "hidden@1-1",
    "hidden@3-5",
    "text:Text.@7-7",
  ]);
  assertEquals(summary("Intro.\n\n/// text here\n"), ["text:Intro.@1-1", "unsupported@3-3"]);
});

Deno.test("SUC-05 C-03: delimited blocks, also unclosed, with fences and long table delimiters", () => {
  assertEquals(summary("----\ncode\n\nmore\n----\n\nText."), [
    "unsupported@1-5",
    "text:Text.@7-7",
  ]);
  assertEquals(summary("....\nliteral"), ["unsupported@1-2"]);
  assertEquals(summary("Intro.\n\n```\ncode\n\nmore code\n```\n"), [
    "text:Intro.@1-1",
    "unsupported@3-7",
  ]);
  assertEquals(summary("```ruby\ncode\n```"), ["unsupported@1-3"]);
  assertEquals(summary("|====\n|a |b\n\n|c |d\n|====\n"), ["unsupported@1-5"]);
  assertEquals(summary(",===\na,b\n,==="), ["unsupported@1-3"]);
});

Deno.test("SUC-05 C-03: delimiters with trailing whitespace still count (SPEC-01)", () => {
  assertEquals(summary("Intro.\n\n---- \ncode\n\ncode2\n---- \n"), [
    "text:Intro.@1-1",
    "unsupported@3-7",
  ]);
  assertEquals(summary("-- \ntext\n--"), ["unsupported@1-3"]);
});

Deno.test("SUC-05 C-04: document header with title, # title, or attributes only", () => {
  assertEquals(summary("= Doc\nAuthor Name\n:toc:\n\nText."), [
    "header:Doc@1-3",
    "text:Text.@5-5",
  ]);
  assertEquals(summary("# Title\n\nText."), ["header:Title@1-1", "text:Text.@3-3"]);
  assertEquals(summary(":toc:\n:icons: font\n\nText."), ["header:@1-2", "text:Text.@4-4"]);
  assertEquals(summary("// comment first\n= Doc\n\nText."), [
    "hidden@1-1",
    "header:Doc@2-2",
    "text:Text.@4-4",
  ]);
});

Deno.test("SUC-05 C-05: attribute entries are hidden, including continuation lines (SPEC-01)", () => {
  assertEquals(summary("Intro.\n\n:desc: first part \\\nsecond part\n\nAfter."), [
    "text:Intro.@1-1",
    "hidden@3-4",
    "text:After.@6-6",
  ]);
  assertEquals(summary("Intro.\n\n:!sectnums:\n\nAfter."), [
    "text:Intro.@1-1",
    "hidden@3-3",
    "text:After.@5-5",
  ]);
});

Deno.test("SUC-05 C-06: metadata makes the next block read-only and belongs to its range", () => {
  assertEquals(summary("[source,java]\n----\nclass A {}\n----"), ["unsupported@1-4"]);
  assertEquals(summary(".Title\nA paragraph."), ["unsupported@1-2"]);
  assertEquals(summary("[[anchor]]\nA paragraph."), ["unsupported@1-2"]);
  assertEquals(summary("Intro.\n\n[source]\n\nsome code\n"), [
    "text:Intro.@1-1",
    "unsupported@3-5",
  ]);
  // A comment between metadata and block belongs to the block's range.
  assertEquals(summary("[NOTE]\n// a comment\nText."), ["unsupported@1-3"]);
  assertEquals(summary("Text.\n\n[role=x]"), ["text:Text.@1-1", "hidden@3-3"]);
});

Deno.test("SUC-05 C-07: section titles with = and # set the level", () => {
  assertEquals(summary("= T\n\n== One\n\n=== Two\n\n## Md\n\n###### Five"), [
    "header:T@1-1",
    "heading1:One@3-3",
    "heading2:Two@5-5",
    "heading1:Md@7-7",
    "heading5:Five@9-9",
  ]);
});

Deno.test("SUC-05 C-07b: two-line section titles", () => {
  assertEquals(summary("Getting started\n---------------\n\nInstall the tool first.\n"), [
    "heading1:Getting started@1-2",
    "text:Install the tool first.@4-4",
  ]);
  assertEquals(summary("= T\n\nSub\n~~~\n"), ["header:T@1-1", "heading2:Sub@3-4"]);
});

Deno.test("SUC-07 C-07b (R1): two-line titles are read as Asciidoctor reads them", async (t) => {
  // Asciidoctor: the title does not start with "." and holds a letter or digit; the underline is
  // one character repeated, as long as the title give or take one.
  const titles: [string, string, number | null][] = [
    ["*bold* text", "-----------", 1],
    ["(note) here", "-----------", 1],
    [" ab", "---", 1],
    ["ab::", "----", 1],
    ["NOTE: x", "-------", 1],
    ["ab", "-", 1],
    ["a", "=", 0],
    ["x", "~", 2],
    ["x", "^", 3],
    ["→ x", "~~~", 2],
    ["abc", "-", null],
    [".ab", "---", null],
    ["!!", "--", null],
  ];
  for (const [title, underline, level] of titles) {
    await t.step(`${title} / ${underline}`, () => {
      const [b] = classify(`= T\n\n${title}\n${underline}\n`).slice(1);
      assertEquals(b.kind === "heading" ? b.level : null, level);
    });
  }
});

Deno.test("SUC-05 C-08: groups with block syntax are unsupported", async (t) => {
  const cases = [
    "* first item\n* second item",
    "- item",
    ". step",
    "1. step",
    "a. step",
    "i) first\nii) second",
    "IV) first",
    "Term:: definition",
    "Q;; A",
    "NOTE: Careful.",
    "image::a.png[]",
    "toc::[]",
    "'''",
    "''''",
    "'''''",
    "<<<",
    "Line one\n+\nLine two",
    "Line one\n// note\nLine two",
    " indented first",
    "Text first\n  indented second",
    "Text\n== Not a title here",
    "Text\n:attr: x",
    "Text\n[role]",
  ];
  for (const source of cases) {
    await t.step(JSON.stringify(source), () => {
      assertEquals(summary(source).map((s) => s.split("@")[0]), ["unsupported"]);
    });
  }
});

Deno.test("SUC-05 C-08: a) is not a list in Asciidoctor and stays a paragraph", () => {
  assertEquals(summary("a) first"), ["text:a) first@1-1"]);
});

Deno.test("SUC-07 C-09 (R1): paragraphs the inline reader accepts are editable", async (t) => {
  const cases: [string, string][] = [
    ["This is *important*.", "This is important."],
    ["Use the `run` command.", "Use the run command."],
    ["See https://example.org for more.", "See https://example.org for more."],
    ["The value is {version}.", "The value is {version}."],
    ["See <<intro>>.", "See <<intro>>."],
    ["A footnote.footnote:[Details]", "A footnote.footnote:[Details]"],
    ["Hard break +", "Hard break +"],
  ];
  for (const [source, shown] of cases) {
    await t.step(source, () => assertEquals(summary(source), [`text:${shown}@1-1`]));
  }
});

Deno.test("SUC-07 C-09 (R1): paragraphs the inline reader refuses are read-only", async (t) => {
  for (const source of ["Mail me at writer@example.org.", "x^2^ and #mark#", "a * b"]) {
    await t.step(source, () => assertEquals(summary(source), [`readonly:${source}@1-1`]));
  }
});

Deno.test("structure-text.feature: A paragraph larger than 64 KiB is read-only", () => {
  const line = "word ".repeat(20).trimEnd();
  const lines = (count: number) => Array.from({ length: count }, () => line).join("\n");
  const fits = lines(Math.floor(65536 / (line.length + 1)));
  const small = classify(fits)[0];
  assertEquals(small.kind === "paragraph" && small.content !== null, true);
  const larger = lines(Math.ceil(70 * 1024 / (line.length + 1)));
  const block = classify(larger)[0];
  assertEquals(block.kind === "paragraph" && block.content === null, true);
});

Deno.test("REQ-084: the 64 KiB limit counts UTF-8 bytes", () => {
  const block = classify("ä".repeat(40 * 1024))[0];
  assertEquals(block.kind === "paragraph" && block.content === null, true);
});

Deno.test("VR-10: escape forms count as plain text and are shown decoded", () => {
  assertEquals(summary("Use ++*stars*++ in C{plus}{plus}"), ["text:Use *stars* in C++@1-1"]);
  assertEquals(summary("{empty}- not a list"), ["text:- not a list@1-1"]);
  assertEquals(summary("++*++ not a list"), ["text:* not a list@1-1"]);
  assertEquals(summary("pass ++(++{plus}++(++"), ["text:pass (+(@1-1"]);
});

Deno.test("SPEC-03: a protected {plus} is shown as typed, not as a plus sign", () => {
  assertEquals(summary("Write ++{plus}++ here"), ["text:Write {plus} here@1-1"]);
  assertEquals(summary("Write ++{empty}++ here"), ["text:Write {empty} here@1-1"]);
});

Deno.test("SUC-05: display text joins lines with one space after trimming line ends", () => {
  assertEquals(summary("First line   \nsecond line\t\n"), ["text:First line second line@1-2"]);
});

Deno.test("SUC-05 C-00: a man page is unsupported as a whole", () => {
  assertEquals(summary("= tool(1)\n:doctype: manpage\n\n== NAME\n\ntool - does things\n"), [
    "unsupported@1-6",
  ]);
});

Deno.test("SUC-05 C-00: compat mode makes the whole document read-only (SPEC-02)", () => {
  assertEquals(summary("My Doc\n======\n\nIt is 'fine' and +mono+ here.\n"), ["unsupported@1-4"]);
  assertEquals(summary(":compat-mode:\n\nIt is 'fine' here.\n"), ["unsupported@1-3"]);
  assertEquals(summary("= T\n:compat-mode!:\n\nIt is fine.").map((s) => s.split("@")[0]), [
    "header:T",
    "text:It is fine.",
  ]);
});

Deno.test("BR-13: byte order mark and CRLF do not change classification or ranges", () => {
  const source = "\ufeff= T\r\n\r\nText one.\r\nText two.\r\n";
  assertEquals(summary(source), ["header:T@1-1", "text:Text one. Text two.@3-4"]);
  const p = classify(source)[1];
  assertEquals(source.slice(p.range.start, p.range.end), "Text one.\r\nText two.");
});

Deno.test("SUC-05: ranges are exact offsets into the raw source", () => {
  const source = "= T\n\nOne.\n\n----\nx\n----";
  for (const b of classify(source)) {
    const lines = source.split("\n").slice(b.range.startLine, b.range.endLine + 1).join("\n");
    assertEquals(source.slice(b.range.start, b.range.end), lines);
  }
});

Deno.test("SUC-05: blank lines belong to no block", () => {
  assertEquals(summary("\n\nOne.\n\n\nTwo.\n\n"), ["text:One.@3-3", "text:Two.@6-6"]);
});
