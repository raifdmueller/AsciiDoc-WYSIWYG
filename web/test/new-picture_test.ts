// VR-23, REQ-105, REQ-110: the folder of a new picture and the target the document uses for a file.
import { assertEquals } from "@std/assert";
import { newPictureFolder, pictureTarget } from "../src/new-picture.ts";

const DOC = "docs/guide/index.adoc";

Deno.test("VR-23: a new picture goes to the header's imagesdir first", () => {
  const images = new Set(["docs/guide/images/a.png"]);
  assertEquals(newPictureFolder(DOC, "pics", ["a.png"], images), "docs/guide/pics");
  assertEquals(newPictureFolder(DOC, "../shared/img", [], images), "docs/shared/img");
  // An imagesdir above the project root is no folder: the next rule decides.
  assertEquals(newPictureFolder("a.adoc", "../x", [], new Set()), "images");
});

Deno.test("VR-23: else where most of the document's pictures are", () => {
  const images = new Set([
    "docs/guide/images/a.png",
    "docs/shared/b.png",
    "docs/shared/c.png",
    "images/d.png",
  ]);
  const targets = [
    "a.png",
    "../shared/b.png",
    "../shared/c.png",
    "https://x.org/e.png",
    "none.png",
  ];
  assertEquals(newPictureFolder(DOC, null, targets, images), "docs/shared");
  // A tie goes to the first folder in the document.
  assertEquals(
    newPictureFolder(DOC, null, ["a.png", "../shared/b.png"], images),
    "docs/guide/images",
  );
});

Deno.test("VR-23: else the nearest images folder with pictures, else images next to the document", () => {
  const images = new Set(["docs/images/old/a.png", "images/b.png"]);
  assertEquals(newPictureFolder(DOC, null, [], images), "docs/images");
  assertEquals(newPictureFolder(DOC, null, [], new Set(["images/b.png"])), "images");
  assertEquals(newPictureFolder(DOC, null, [], new Set()), "docs/guide/images");
  assertEquals(newPictureFolder("index.adoc", null, [], new Set()), "images");
});

Deno.test("VR-23, REQ-105: the target names the file, in the form of the document's references", () => {
  const images = new Set(["docs/guide/images/a.png", "docs/shared/b.png", "images/c.png"]);
  const target = (path: string, targets: string[] = [], imagesdir: string | null = null) =>
    pictureTarget(path, DOC, imagesdir, targets, images);
  // The bare name, where the search finds the file.
  assertEquals(target("docs/guide/images/new.png"), "new.png");
  assertEquals(target("docs/guide/new.png"), "new.png");
  assertEquals(target("images/c.png"), "c.png");
  // The form of the other references to that folder.
  assertEquals(target("docs/guide/images/new.png", ["images/a.png"]), "images/new.png");
  assertEquals(target("docs/shared/new.png", ["../shared/b.png"]), "../shared/new.png");
  // A folder the search does not reach: the path relative to the document.
  assertEquals(target("docs/shared/new.png"), "../shared/new.png");
  assertEquals(target("assets/x/new.png"), "../../assets/x/new.png");
  // A nearer file of the same name would win the search: the bare name does not name the file.
  assertEquals(target("images/a.png"), "../../images/a.png");
  // With imagesdir, relative to it.
  assertEquals(target("docs/guide/pics/new.png", [], "pics"), "new.png");
  assertEquals(target("docs/guide/pics/sub/new.png", [], "pics"), "sub/new.png");
  assertEquals(
    target("docs/guide/pics/new.png", ["{imagesdir}/a.png"], "pics"),
    "{imagesdir}/new.png",
  );
});
