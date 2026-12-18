// SUC-05: classification rules C-00 to C-09, plus the adversarial cases of the R0 review (SPEC-01, -02, -05, -14).
import { assertEquals } from "@std/assert";
import { classifier, classify } from "../src/model/classifier.ts";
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
    case "item":
      return `item:${b.list}${b.level}:${b.marker}:${b.text}`;
    case "admonition":
      return `admonition:${b.label}:${b.marker}:${b.text}`;
    case "fence":
      return `${b.side}-${b.box}${b.depth}${b.label ? ":" + b.label : ""}${
        b.title !== null ? ":" + b.title : ""
      }${b.id !== null ? "#" + b.id : ""}`;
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
  // C-14: a closed listing or literal block is a code block.
  assertEquals(summary("----\ncode\n\nmore\n----\n\nText."), [
    "code@1-5",
    "text:Text.@7-7",
  ]);
  assertEquals(summary("....\nliteral"), ["unsupported@1-2"]);
  assertEquals(summary("Intro.\n\n```\ncode\n\nmore code\n```\n"), [
    "text:Intro.@1-1",
    "unsupported@3-7",
  ]);
  assertEquals(summary("```ruby\ncode\n```"), ["unsupported@1-3"]);
  // C-12: a simple table, also with a longer delimiter, is a table.
  assertEquals(summary("|====\n|a |b\n\n|c |d\n|====\n"), ["table@1-5"]);
  assertEquals(summary(",===\na,b\n,==="), ["unsupported@1-3"]);
});

Deno.test("SUC-05 C-03: delimiters with trailing whitespace still count (SPEC-01)", () => {
  assertEquals(summary("Intro.\n\n---- \ncode\n\ncode2\n---- \n"), [
    "text:Intro.@1-1",
    "code@3-7",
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
  assertEquals(summary("[source,java]\n----\nclass A {}\n----"), ["code@1-4"]);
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
    "1. step",
    "a. step",
    "i) first\nii) second",
    "IV) first",
    "Term:: definition",
    "Q;; A",
    // R2: C-15 reads a label on the first line; on a later line it stays block syntax.
    "Text\nNOTE: Careful.",
    // C-13 (R2) reads a block image; other block macros stay unsupported.
    "video::a.mp4[]",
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

Deno.test("SUC-07 C-10: a simple list becomes one item block per item", () => {
  assertEquals(summary("* first item\n* second item"), [
    "item:bulleted1:* :first item@1-1",
    "item:bulleted1:* :second item@2-2",
  ]);
  assertEquals(summary("- item"), ["item:bulleted1:- :item@1-1"]);
  assertEquals(summary(". step\n.. sub\n... subsub\n. next"), [
    "item:numbered1:. :step@1-1",
    "item:numbered2:.. :sub@2-2",
    "item:numbered3:... :subsub@3-3",
    "item:numbered1:. :next@4-4",
  ]);
  assertEquals(summary("- a\n** b\n*** c\n**** d\n***** e"), [
    "item:bulleted1:- :a@1-1",
    "item:bulleted2:** :b@2-2",
    "item:bulleted3:*** :c@3-3",
    "item:bulleted4:**** :d@4-4",
    "item:bulleted5:***** :e@5-5",
  ]);
});

Deno.test("SUC-07 C-10: continuation lines, marker whitespace and blank lines between items", () => {
  assertEquals(summary("*  first\nmore *text*\n\n\n*\tsecond\n\nAfter."), [
    "item:bulleted1:*  :first more text@1-2",
    "item:bulleted1:*\t:second@5-5",
    "text:After.@7-7",
  ]);
  const [item] = classify("* a *b*\nc");
  assertEquals(item.kind === "item" && item.content.units.map((u) => [u.line, u.start, u.raw]), [
    [0, 0, "a"],
    [0, 2, "*b*"],
    [1, 0, "c"],
  ]);
});

Deno.test("SUC-07 C-10: hidden lines and other blocks end a list", () => {
  assertEquals(summary("* a\n\n//-\n\n. b"), [
    "item:bulleted1:* :a@1-1",
    "hidden@3-3",
    "item:numbered1:. :b@5-5",
  ]);
  assertEquals(summary("* a\n\n// note\n\n* b").map((s) => s.split(":")[0]), [
    "item",
    "hidden@3-3",
    "item",
  ]);
  assertEquals(summary("* a\n\n----\nx\n----\n\n* b").map((s) => s.split(":")[0]), [
    "item",
    "code@3-5",
    "item",
  ]);
  assertEquals(summary("== T\n* a\n\n== U").map((s) => s.split(":")[0]), [
    "heading1",
    "item",
    "heading1",
  ]);
});

Deno.test("edit-list.feature: Lists outside the simple subset stay read-only", async (t) => {
  const cases: [string, number][] = [
    ["[square]\n* a", 1],
    ["* [x] done", 1],
    ["* [ ] open\n\n* b", 2],
    ["* a\n\n* [*] b", 2],
    ["1. explicit number", 1],
    ["* a\n*** too deep", 1],
    ["* a\n. mixed kind", 1],
    ["* a\n.. mixed kind nested", 1],
    ["* a\n\n. nested by Asciidoctor", 2],
    ["** starts deep", 1],
    ["* a\n- nested by Asciidoctor", 1],
    ["- a\n\n* nested by Asciidoctor", 2],
    ["* a\n// note\n* b", 1],
    ["* a\n[role]\n* b", 1],
    ["* a\n+\nattached", 1],
    ["* a\n\n+\nattached", 2],
    ["* a\n\n  literal attached", 2],
    ["* a\n\n  * indented item", 2],
    ["* a\n\nterm:: attached", 2],
    ["* a\n\n1. attached", 2],
    ["* a\n  indented continuation", 1],
    ["* a\nNOTE: x", 1],
    ["* a *unclosed", 1],
    ["* image:a.png[] ok\n\n* *x", 2],
  ];
  for (const [source, count] of cases) {
    await t.step(JSON.stringify(source), () => {
      assertEquals(summary(source), [`unsupported@1-${source.split("\n").length}`], `${count}`);
    });
  }
});

Deno.test("SUC-07 C-10: a list that is not simple is one read-only block", () => {
  // Asciidoctor reads one list: a later part of it must not look like a simple list of its own.
  assertEquals(summary("* [x] a\n\n* b\n\n\n* c\n\nAfter."), [
    "unsupported@1-6",
    "text:After.@8-8",
  ]);
  // Delimiters and directives end it, so that C-01 and C-03 read them as in R0.
  assertEquals(summary("* [x] a\n----\nx\n\n* y\n----"), ["unsupported@1-1", "unsupported@2-6"]);
  assertEquals(summary("* a\n\nifndef::x[]\n* b\nendif::[]"), [
    "unsupported@1-1",
    "unsupported@3-5",
  ]);
  assertEquals(summary("include::x.adoc[]\n\n* a"), ["unsupported@1-1", "unsupported@3-3"]);
  assertEquals(summary("* a\nifdef::x[]\n* b\nendif::[]"), ["unsupported@1-1", "unsupported@2-4"]);
});

Deno.test("SUC-07 C-10: lists after metadata, an empty term, a directive or in a part intro are read-only", () => {
  assertEquals(summary("Term::\n\n* a").map((s) => s.split("@")[0]), [
    "unsupported",
    "unsupported",
  ]);
  assertEquals(summary("ifdef::x[]\nA\nendif::[]\n* a").map((s) => s.split("@")[0]), [
    "unsupported",
    "unsupported",
  ]);
  assertEquals(
    summary("= Book\n:doctype: book\n\n= Part\n\n* a").at(-1)!.split("@")[0],
    "unsupported",
  );
});

Deno.test("SUC-07 C-10: a list where Asciidoctor may still be inside a list is read-only", () => {
  const kinds = (source: string) => classify(source).map((b) => b.kind);
  // Asciidoctor nests the list in the description list item or the callout.
  assertEquals(kinds("Purpose::\nText.\n\n* a"), ["unsupported", "unsupported"]);
  assertEquals(kinds("<1> x\n\n* a"), ["unsupported", "unsupported"]);
  assertEquals(kinds("Term:: d\n+\n----\nx\n----\n\n* a"), [
    "unsupported",
    "unsupported",
    "unsupported",
  ]);
  // The block attached with + keeps the list open, so ". b" is the list's third item.
  assertEquals(kinds(". a\n. b\n+\n....\nx\n....\n. c"), [
    "unsupported",
    "unsupported",
    "unsupported",
  ]);
  // A paragraph or a comment ends the description list.
  assertEquals(kinds("Term:: d\n\nPara.\n\n* a"), ["unsupported", "paragraph", "item"]);
  assertEquals(kinds("Term:: d\n\n// note\n\n* a"), ["unsupported", "hidden", "item"]);
  // An empty term takes the next block across comments, a list too.
  assertEquals(kinds("Term::\n\n// note\n\n* a"), ["unsupported", "hidden", "unsupported"]);
  // List lines inside a delimited block do not count.
  assertEquals(kinds("----\n* x\n----\n\n* a"), ["code", "item"]);
});

Deno.test("SUC-07 C-10: a region read knows that it may be inside a list", () => {
  const source = "Term:: d\n+\n----\nx\n----\n\n* a\n";
  const blocks = classify(source);
  assertEquals(classifier.contextAt(source, blocks, 2).inList, true);
  assertEquals(classifier.contextAt(source, blocks, 1).inList, true);
  assertEquals(classifier.contextAt(source, blocks, 0).inList, false);
  const region = source.slice(blocks[1].range.start);
  assertEquals(classify(region, classifier.contextAt(source, blocks, 1)).map((b) => b.kind), [
    "unsupported",
    "unsupported",
  ]);
});

Deno.test("REQ-084 C-10: a list larger than 64 KiB is read-only", () => {
  const item = `* ${"word ".repeat(1000)}\n`;
  assertEquals(classify(item.repeat(14)).map((b) => b.kind), ["unsupported"]);
  assertEquals(new Set(classify(item.repeat(13)).map((b) => b.kind)), new Set(["item"]));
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

Deno.test("SUC-05 C-00: a block attribute line above a box is no setext document title", () => {
  // Asciidoctor reads `[TIP]` as block metadata before it looks for a section title.
  assertEquals(classify("[TIP]\n====\nX.\n====\n").map((b) => b.kind), [
    "fence",
    "paragraph",
    "fence",
  ]);
  assertEquals(summary("[[a]]\nMy Doc\n======\n\nText.\n"), ["unsupported@1-5"]);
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

Deno.test("C-15: an admonition paragraph is editable; its label is a managed piece", () => {
  assertEquals(summary("NOTE: Short *note*.\nsecond line\n\nTIP:\tTabbed.\n\nWARNING:  Two."), [
    "admonition:NOTE:NOTE: :Short note. second line@1-2",
    "admonition:TIP:TIP:\t:Tabbed.@4-4",
    "admonition:WARNING:WARNING:  :Two.@6-6",
  ]);
  assertEquals(summary("CAUTION: a\n\nIMPORTANT: b").map((s) => s.split(":")[1]), [
    "CAUTION",
    "IMPORTANT",
  ]);
});

Deno.test("C-15, C-08: an admonition paragraph stays read-only where C-09 would refuse it", () => {
  // A label on a later line, block syntax in the text, a title above, or text the reader refuses.
  assertEquals(summary("Intro.\nNOTE: later"), ["unsupported@1-2"]);
  assertEquals(summary("NOTE: x\n* not an item"), ["unsupported@1-2"]);
  assertEquals(summary(".Title\nNOTE: y"), ["unsupported@1-2"]);
  assertEquals(summary("NOTE: * text"), ["unsupported@1-1"]);
  assertEquals(summary("NOTE:"), ["text:NOTE:@1-1"]);
  assertEquals(summary("Note: lower case is text"), ["text:Note: lower case is text@1-1"]);
});

Deno.test("C-11: a box splits into fences and the blocks inside", () => {
  assertEquals(summary("[WARNING]\n.Careful\n====\nBack up first.\n\n* one\n* two\n===="), [
    "open-admonition1:WARNING:Careful@1-3",
    "text:Back up first.@4-4",
    "item:bulleted1:* :one@6-6",
    "item:bulleted1:* :two@7-7",
    "close-admonition1:WARNING:Careful@8-8",
  ]);
  assertEquals(summary("****\nSide note.\n****\n\n[example]\n====\nX.\n===="), [
    "open-sidebar1@1-1",
    "text:Side note.@2-2",
    "close-sidebar1@3-3",
    "open-example1@5-6",
    "text:X.@7-7",
    "close-example1@8-8",
  ]);
  assertEquals(summary("[[id]]\n[.role]\n// c\n****\nA.\n****"), [
    "open-sidebar1#id@1-4",
    "text:A.@5-5",
    "close-sidebar1#id@6-6",
  ]);
  // An empty box is two fences.
  assertEquals(summary("====\n===="), ["open-example1@1-1", "close-example1@2-2"]);
});

Deno.test("C-11, BR-33: a box knows its ID from an anchor line or its attribute line", () => {
  assertEquals(
    summary("[[warn]]\n[WARNING]\n====\nX.\n====")[0],
    "open-admonition1:WARNING#warn@1-3",
  );
  assertEquals(summary("[sidebar#side.role]\n****\nX.\n****")[0], "open-sidebar1#side@1-2");
  assertEquals(summary("A.\n\n[#ex]\n====\nX.\n====")[3], "close-example1#ex@6-6");
  assertEquals(summary("[.role]\n====\nX.\n====")[0], "open-example1@1-2");
});

Deno.test("C-11: a role or an ID may also stand as a named attribute", () => {
  assertEquals(summary('[role="arc42help"]\n****\nHelp.\n****')[0], "open-sidebar1@1-2");
  assertEquals(summary("[NOTE,role=hint]\n====\nX.\n====")[0], "open-admonition1:NOTE@1-2");
  assertEquals(summary("[sidebar,id=s, role='a b']\n****\nX.\n****")[0], "open-sidebar1#s@1-2");
  // Any other named attribute, or a positional one after the style, keeps the box read-only.
  for (const meta of ['[NOTE,caption="Hint"]', "[role=x,NOTE]", "[example,foo]", '[role="a,b"]']) {
    assertEquals(summary(`${meta}\n====\nX.\n====`).map((s) => s.split("@")[0]), [
      "unsupported",
    ]);
  }
});

Deno.test("C-11, D-R2-8: boxes nest two levels; a third level is read-only", () => {
  assertEquals(summary("=====\n****\nDeep.\n****\n====="), [
    "open-example1@1-1",
    "open-sidebar2@2-2",
    "text:Deep.@3-3",
    "close-sidebar2@4-4",
    "close-example1@5-5",
  ]);
  assertEquals(summary("=====\n*****\n====\nDeeper.\n====\n*****\n====="), [
    "open-example1@1-1",
    "open-sidebar2@2-2",
    "unsupported@3-5",
    "close-sidebar2@6-6",
    "close-example1@7-7",
  ]);
});

Deno.test("C-11, BR-32: a section title inside a box is read-only", () => {
  assertEquals(summary("====\n== Not a section\n\nText.\n===="), [
    "open-example1@1-1",
    "unsupported@2-2",
    "text:Text.@4-4",
    "close-example1@5-5",
  ]);
});

Deno.test("C-11: other boxes stay read-only as a whole", () => {
  const whole = (source: string) =>
    assertEquals(summary(source).map((s) => s.split("@")[0]), ["unsupported"]);
  whole("____\nQuote.\n____");
  whole("--\nOpen.\n--");
  whole("[abstract]\n====\nX.\n====");
  whole("[%collapsible]\n====\nX.\n====");
  whole("[sidebar]\n====\nX.\n====");
  whole("[NOTE]\n****\nX.\n****");
  whole("====\nNot closed.");
  whole("[NOTE,caption=Hint]\n====\nX.\n====");
  // Attached to a list item with a continuation line: Asciidoctor puts it inside the item.
  assertEquals(summary("* a\n+\n====\nX.\n====").map((s) => s.split("@")[0]), [
    "unsupported",
    "unsupported",
  ]);
  // A list's `+` with the box's style line, read with the list (asciidoctor/ms-word.adoc).
  assertEquals(summary(". a\n+\n[NOTE]\n====\nX.\n====").map((s) => s.split("@")[0]), [
    "unsupported",
    "unsupported",
  ]);
});

Deno.test("REQ-133, C-08: a paragraph whose first line starts with '> ' is a quote, read-only", () => {
  assertEquals(summary("> quoted text\n> more\n\nAfter.\n"), [
    "unsupported@1-2",
    "text:After.@4-4",
  ]);
  // Asciidoctor needs it on the first line; the editor is stricter and keeps any such line, so
  // that a join cannot turn it into a first line (the line guard shares the rule).
  assertEquals(summary("Text\n> no quote\n"), ["unsupported@1-2"]);
  assertEquals(summary(">no space\n"), ["text:>no space@1-1"]);
  // Asciidoctor drops trailing spaces first: "> " alone is a paragraph ">".
  assertEquals(summary("> \n"), ["text:>@1-1"]);
});
