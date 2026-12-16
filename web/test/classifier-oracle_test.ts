// SUC-05, ADR-002, R-02: the classifier never calls something editable that Asciidoctor reads differently.
import { assertEquals } from "@std/assert";
import { disagreements } from "./oracle.ts";

/** Adversarial cases (review SPEC-01, -02, -05, -14) and near misses around every rule. */
const ADVERSARIAL = [
  "Intro.\n\n```\ncode\n\nmore code\n```\n",
  "Intro.\n\n```ruby\ncode\n```\n",
  "Intro.\n\n---- \ncode\n\ncode2\n---- \n",
  "Intro.\n\n-- \ntext\n\nmore\n--\n",
  "Intro.\n\n|====\n|a |b\n\n|c |d\n|====\n",
  "Intro.\n\n[source]\n\nsome code\n",
  "Intro.\n\n:desc: first part \\\nsecond part\n\nAfter.\n",
  "Intro.\n\n/// text here\n",
  "Intro.\n\n# Heading\n\nText.\n",
  "Intro.\n\ni) first\nii) second\n",
  "Intro.\n\nIV) first\n",
  "Intro.\n\na) first\n",
  "My Doc\n======\n\nIt is 'fine' and +mono+ here.\n",
  ":compat-mode:\n\nIt is 'fine' here.\n",
  "Text first\n  indented second\n",
  "Line one\n// note\nLine two\n",
  "[NOTE]\n// a comment\nText.\n",
  "Text.\nifdef::x[]\nmore\nendif::[]\n",
  "Text.\nifndef::x[]\nmore\nendif::[]\nTail.\n",
  "Text.\ninclude::nope.adoc[]\nTail.\n",
  "Text.\nifdef::x[Inline.]\nTail.\n",
  "ifdef::backend-html5[Only in HTML.]\n\nAfter.\n",
  "Intro.\n\n.Title\nText.\n",
  "Intro.\n\n[[id]]\nText.\n",
  "Term:: definition\n\nText.\n",
  "Getting started\n---------------\n\nInstall the tool first.\n",
  "Use ++*stars*++ in C{plus}{plus}.\n",
  "{empty}- not a list\n",
  "pass ++(++{plus}++(++\n",
  "Some text --\nwith a dash line\n",
  "Text\n----\n",
  "Text\n====\n",
  "Abc\n~~~\n\nMore.\n",
  "Text.\n\n'''\n\nMore.\n",
  "Text.\n\n''''\n\nMore.\n",
  "Text.\n\n''''''\n\nMore.\n",
  "﻿= T\r\n\r\nWindows text.\r\nSecond line.\r\n",
  "= T\n\nText.\n\n= Second level-0 title\n\nMore.\n",
  "Text\n:attr: value\n",
  "== Section\nText right below the title.\n",
  "Text.\n+\nContinued.\n",
  "Text\nNOTE: inline\n",
  "<1> callout\n",
  "* item\ncontinued line\n\nAfter.\n",
];

Deno.test("SUC-05 oracle: adversarial cases", async (t) => {
  for (const source of ADVERSARIAL) {
    await t.step(JSON.stringify(source).slice(0, 60), () => {
      assertEquals(disagreements(source), []);
    });
  }
});

Deno.test("SUC-05 oracle: the documentation of this repository", async () => {
  const root = new URL("../../src/docs/", import.meta.url);
  const failures: string[] = [];
  for await (const file of adocFiles(root)) {
    for (const d of disagreements(await Deno.readTextFile(file))) {
      failures.push(
        `${file.pathname.split("/src/docs/")[1]}:${d.line} ${d.why}: ${d.text.slice(0, 60)}`,
      );
    }
  }
  assertEquals(failures, []);
});

async function* adocFiles(dir: URL): AsyncGenerator<URL> {
  for await (const e of Deno.readDir(dir)) {
    const url = new URL(e.name + (e.isDirectory ? "/" : ""), dir);
    if (e.isDirectory) yield* adocFiles(url);
    else if (e.name.endsWith(".adoc")) yield url;
  }
}
