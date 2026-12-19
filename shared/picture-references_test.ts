// SUC-14, SUC-15, VR-23: which picture entries a document refers to, read from its source.
import { assertEquals } from "@std/assert";
import { imageMacroTargets, referencedPictures } from "./picture-references.ts";

Deno.test("VR-23: block and inline image macros give their targets, escaped ones none", () => {
  const source = [
    "= Guide",
    "",
    "image::logo.png[Logo]",
    "Text with image:icons/ok.svg[OK] and image:my pic.png[] inline.",
    "image::{imagesdir}/a b.png[]",
    "\\image:escaped.png[] is text.",
    "----",
    "image::in-code.png[]",
    "----",
  ].join("\n");
  assertEquals(imageMacroTargets(source), [
    "logo.png",
    "icons/ok.svg",
    "my pic.png",
    "{imagesdir}/a b.png",
    "in-code.png",
  ]);
});

Deno.test("VR-23: a target resolves against the header's imagesdir and the document's folder", () => {
  const pictures = new Set(["docs/images/new.png", "docs/other.png", "images/top.png"]);
  const doc = "= Guide\n:imagesdir: images\n\nimage::new.png[]\n";
  assertEquals(referencedPictures("docs/guide.adoc", doc, pictures), ["docs/images/new.png"]);
  // Without imagesdir, VR-23 rule 3 searches the folder, its images folder, then the parents.
  const plain = "= Guide\n\nimage::other.png[] image:top.png[]\n";
  assertEquals(referencedPictures("docs/guide.adoc", plain, pictures), [
    "docs/other.png",
    "images/top.png",
  ]);
});

Deno.test("SUC-14: a reference the search cannot resolve, or a web picture, names no entry", () => {
  const pictures = new Set(["images/x.png"]);
  const doc = "image::{diagrams}/x.png[]\nimage::https://example.com/x.png[]\nimage::../x.png[]\n";
  assertEquals(referencedPictures("guide.adoc", doc, pictures), []);
});

Deno.test("SUC-14: each referred picture appears once, in path order, for any number of references", () => {
  const pictures = new Set(["images/a.png", "images/b.png"]);
  for (const n of [1, 2, 10]) {
    const doc = "= G\n\n" +
      Array.from({ length: n }, () => "image::b.png[] image:a.png[]").join("\n");
    assertEquals(referencedPictures("guide.adoc", doc, pictures), ["images/a.png", "images/b.png"]);
  }
});
