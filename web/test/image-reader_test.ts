// UC-09, C-13, BR-39: the reader finds editable block images; Asciidoctor agrees (ADR-002).
import { assertEquals } from "@std/assert";
import { classify } from "../src/model/classifier.ts";
import type { Block } from "../src/model/document.ts";
import { disagreements } from "./oracle.ts";

type Image = Extract<Block, { kind: "image" }>;

const images = (source: string) =>
  classify(source).filter((b): b is Image => b.kind === "image").map((b) => ({
    lines: [b.range.startLine, b.range.endLine],
    target: b.target,
    description: b.attributes.description,
    title: b.title,
  }));

const kinds = (source: string) => classify(source).map((b) => b.kind);

Deno.test("C-13, REQ-103: the model reads block images with target, description and title", () => {
  const source =
    "= Guide\n:imagesdir: images\n\nIntro.\n\n.Our logo\nimage::logo.png[Logo,200]\n\n" +
    "Text with image:logo.png[small logo] inside.\n";
  assertEquals(images(source), [{
    lines: [5, 6],
    target: "logo.png",
    description: "Logo",
    title: "Our logo",
  }]);
  assertEquals(kinds(source), ["header", "paragraph", "image", "paragraph"]);
  assertEquals(disagreements(source), []);
});

Deno.test("C-13: block images with a title, an ID or a role, and without a description", () => {
  const cases: [string, string, string | null, string | null][] = [
    ["image::a.png[]\n", "a.png", null, null],
    ["image::a.png[,200]\n", "a.png", null, null],
    ["[[logo]]\nimage::a.png[x]\n", "a.png", "x", null],
    ["[#logo.big]\n.Title\nimage::a.png[x]\n", "a.png", "x", "Title"],
    ["[role=thumb]\nimage::a.png[x,alt=y]\n", "a.png", "y", null],
    ["// note\n.A & B\nimage::sub/a b.png[x]\n", "sub/a b.png", "x", "A & B"],
    ["image::{imagesdir}/a.png[x]\n", "{imagesdir}/a.png", "x", null],
    ["image::https://example.com/a.png[x]\n", "https://example.com/a.png", "x", null],
    ['image::a.png["x, y",200,link=https://example.com]\n', "a.png", "x, y", null],
  ];
  for (const [source, target, description, title] of cases) {
    assertEquals(
      images(source).map((i) => [i.target, i.description, i.title]),
      [[target, description, title]],
      source,
    );
    assertEquals(disagreements(source), [], source);
  }
});

Deno.test("C-13: images Asciidoctor reads in other ways stay read-only", () => {
  for (
    const source of [
      "image::a.png[{alt}]\n",
      "image::a.png['quoted']\n",
      "image::a.png[x]\nNext line.\n",
      "Before.\nimage::a.png[x]\n",
      "[thumb]\nimage::a.png[x]\n",
      ".Title *bold*\nimage::a.png[x]\n",
      ".Title {x}\nimage::a.png[x]\n",
      "[subs=none]\nimage::a.png[x]\n",
      "Term::\nimage::a.png[x]\n",
      "* item\n+\nimage::a.png[x]\n",
      "image::a.png[x] more\n",
      "image::[x]\n",
      "ifdef::x[]\nimage::a.png[x]\nendif::[]\n",
    ]
  ) {
    assertEquals(images(source), [], source);
    assertEquals(disagreements(source), [], source);
  }
});

Deno.test("C-13: images inside boxes", () => {
  const source = "****\n.Inside\nimage::a.png[x]\n****\n";
  assertEquals(kinds(source), ["fence", "image", "fence"]);
  assertEquals(images(source)[0].title, "Inside");
  assertEquals(disagreements(source), []);
});

Deno.test("C-09: an inline image stays an atom of its paragraph", () => {
  const source = "image:a.png[x]\n";
  assertEquals(kinds(source), ["paragraph"]);
  assertEquals(disagreements(source), []);
});

Deno.test("C-13: a block image line that fails C-13 is never paragraph text", () => {
  for (const source of ["image::a b.png[{x}]\n", "image::a b.png['q']\n"]) {
    assertEquals(kinds(source), ["unsupported"], source);
    assertEquals(disagreements(source), [], source);
  }
});

Deno.test("SUC-07: a region whose first line touches the block before reads no image", () => {
  const context = { afterHeader: true, inPartIntro: false, inList: false, touching: true };
  assertEquals(classify("image::a.png[x]\n", context).map((b) => b.kind), ["unsupported"]);
});
