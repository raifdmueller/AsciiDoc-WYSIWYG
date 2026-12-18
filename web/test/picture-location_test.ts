// VR-23, REQ-108: which file an image target names, and which targets the editor never requests.
import { assertEquals } from "@std/assert";
import { headerImagesdir, locatePicture } from "../src/picture-location.ts";

const none = new Set<string>();

Deno.test("REQ-108: targets that are no file reference send no request", () => {
  const at = (target: string) => locatePicture(target, "docs/guide.adoc", null, none);
  assertEquals(at("https://example.com/a.png"), { kind: "web" });
  assertEquals(at("//cdn.example.com/a.png"), { kind: "web" });
  assertEquals(at("data:image/png;base64,AAAA"), { kind: "web" });
  // Rule 3 also searches `docs/images`, from where `../../a.png` is the project's `a.png`.
  assertEquals(at("../../a.png"), { kind: "file", path: "a.png" });
  // Any scheme counts, as in Asciidoctor; such a name is no file of the project.
  assertEquals(at("a:b.png"), { kind: "web" });
  for (
    const target of [
      "/etc/a.png",
      "\\\\server\\a.png",
      "{diagrams}/a.png",
      "a{x}.png",
      "../../../a.png",
      "a.txt",
      "images/.git/a.png",
    ]
  ) {
    assertEquals(at(target), { kind: "unresolved" }, target);
  }
});

Deno.test("VR-23: the nearest existing file wins, from the document's folder to the root", () => {
  const images = new Set(["docs/images/logo.png", "images/logo.png", "images/root.png"]);
  const at = (target: string, doc = "docs/guide.adoc") => locatePicture(target, doc, null, images);
  assertEquals(at("logo.png"), { kind: "file", path: "docs/images/logo.png" });
  assertEquals(at("root.png"), { kind: "file", path: "images/root.png" });
  assertEquals(at("images/root.png"), { kind: "file", path: "images/root.png" });
  assertEquals(at("../images/logo.png"), { kind: "file", path: "images/logo.png" });
  assertEquals(at("./logo.png"), { kind: "file", path: "docs/images/logo.png" });
  assertEquals(at("logo.png", "guide.adoc"), { kind: "file", path: "images/logo.png" });
  // `{imagesdir}` at the start stands for the folder rule 3 searches.
  assertEquals(at("{imagesdir}/logo.png"), { kind: "file", path: "docs/images/logo.png" });
  // A file the list does not hold may still be untracked: it is requested next to the document.
  assertEquals(at("new.png"), { kind: "file", path: "docs/new.png" });
  assertEquals(at("sub dir/new.png"), { kind: "file", path: "docs/sub dir/new.png" });
});

Deno.test("VR-23: an imagesdir in the header is resolved against the document's folder", () => {
  const images = new Set(["docs/images/logo.png", "docs/pics/logo.png"]);
  const at = (target: string, dir: string | null) =>
    locatePicture(target, "docs/guide.adoc", dir, images);
  assertEquals(at("logo.png", "pics"), { kind: "file", path: "docs/pics/logo.png" });
  assertEquals(at("logo.png", "./pics/"), { kind: "file", path: "docs/pics/logo.png" });
  assertEquals(at("logo.png", "../shared"), { kind: "file", path: "shared/logo.png" });
  assertEquals(at("{imagesdir}/logo.png", "pics"), { kind: "file", path: "docs/pics/logo.png" });
  assertEquals(at("logo.png", "../../out"), { kind: "unresolved" });
});

Deno.test("VR-23: the header's imagesdir counts only as a relative path without references", () => {
  assertEquals(headerImagesdir("= Guide\n:imagesdir: pics\n\nText.\n"), "pics");
  assertEquals(headerImagesdir("// note\n:imagesdir: a\n= Guide\n:imagesdir: b\n\n"), "b");
  assertEquals(headerImagesdir("= Guide\r\n:imagesdir:  pics  \r\n\r\n"), "pics");
  assertEquals(headerImagesdir("= Guide\n:imagesdir: pics\n:imagesdir!:\n\n"), null);
  assertEquals(headerImagesdir("= Guide\n\n:imagesdir: pics\n"), null);
  assertEquals(headerImagesdir("Text.\n:imagesdir: pics\n"), null);
  assertEquals(headerImagesdir("= Guide\nJane Doe\nv1.0\n:imagesdir: pics\n\n"), "pics");
  assertEquals(headerImagesdir("= Guide\nJane Doe\nv1.0\nText.\n:imagesdir: pics\n"), null);
  for (const value of ["{root}/img", "/abs", "https://x.org/i", "C:\\img", "a\\b", ""]) {
    assertEquals(headerImagesdir(`= Guide\n:imagesdir: ${value}\n\n`), null, value);
  }
});
