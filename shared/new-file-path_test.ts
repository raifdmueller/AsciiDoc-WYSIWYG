// VR-18, VR-24: the name of a new picture, which paths the backend accepts for it, and when two
// paths name the same file on Windows and macOS. The table holds the names of VR-24's test table.
import { assertEquals } from "@std/assert";
import { comparisonKey, newFileName, newFilePathProblem } from "./new-file-path.ts";

const none = () => false;

Deno.test("VR-24: the name table of new file paths", () => {
  const cases: [string, "ok" | "name" | "folder"][] = [
    ["images/logo.png", "ok"],
    ["docs/images/screen-shot-1.png", "ok"],
    ["a.jpg", "ok"],
    ["a.jpeg", "ok"],
    ["a.gif", "ok"],
    ["a.webp", "ok"],
    ["a.svg", "ok"],
    ["a_b.c-d.png", "ok"],
    ["0.png", "ok"],
    [`${"a".repeat(95)}.png`, "ok"],
    [`${"a".repeat(96)}.png`, "name"],
    ["Logo.png", "name"],
    ["logo.PNG", "name"],
    ["logo.bmp", "name"],
    ["logo", "name"],
    [".logo.png", "name"],
    ["-logo.png", "name"],
    ["_logo.png", "name"],
    ["lo go.png", "name"],
    ["lögo.png", "name"],
    ["logo.png.", "name"],
    ["logo.png ", "name"],
    ["con.png", "name"],
    ["CON.png", "name"],
    ["nul.png", "name"],
    ["com1.png", "name"],
    ["lpt9.png", "name"],
    ["com0.png", "name"],
    ["conin$.png", "name"],
    ["con.v2.png", "name"],
    ["console.png", "ok"],
    ["prn1.png", "ok"],
    ["abc~1.png", "name"],
    ["abc~x.png", "name"],
    ["new folder/a.png", "ok"],
    ["New_Folder.2/a.png", "ok"],
    ["folder./a.png", "folder"],
    ["folder /a.png", "folder"],
    [" folder/a.png", "folder"],
    [".hidden/a.png", "folder"],
    ["aux/a.png", "folder"],
    ["aux.d/a.png", "folder"],
    ["PROGRA~1/a.png", "folder"],
    ["ordner-ä/a.png", "folder"],
    ["a:b/a.png", "folder"],
    ["../a.png", "folder"],
    ["images//a.png", "folder"],
    ["/images/a.png", "folder"],
    [".git/a.png", "folder"],
    [".GIT./a.png", "folder"],
  ];
  for (const [path, expected] of cases) {
    const problem = newFilePathProblem(path, none);
    assertEquals(problem ?? "ok", expected, path);
  }
  assertEquals(cases.length >= 40, true);
});

Deno.test("VR-24: a tracked folder may keep a name a new folder could not have", () => {
  const tracked = (folder: string) => folder === "Ordner Ä" || folder === "Ordner Ä/Bilder";
  assertEquals(newFilePathProblem("Ordner Ä/Bilder/a.png", tracked), null);
  assertEquals(newFilePathProblem("Ordner Ä/neu ü/a.png", tracked), "folder");
  // VR-01 still holds for a tracked folder.
  assertEquals(newFilePathProblem("a:b/a.png", (f) => f === "a:b"), "folder");
  assertEquals(newFilePathProblem("aux/a.png", (f) => f === "aux"), "folder");
  assertEquals(newFilePathProblem("PROGRA~1/a.png", (f) => f === "PROGRA~1"), "folder");
  assertEquals(newFilePathProblem("Bilder./a.png", (f) => f === "Bilder."), "folder");
});

Deno.test("VR-24: paths with the same comparison key are the same file", () => {
  const same: [string, string][] = [
    ["images/Logo.png", "images/logo.png"],
    ["IMAGES/logo.PNG", "images/logo.png"],
    ["images/strasse.png", "images/STRAßE.png"],
    ["images/ﬁle.png", "images/file.png"],
    ["images./logo.png", "images/logo.png"],
    ["images /logo.png", "images/logo.png"],
    ["images/logo.png.", "images/logo.png"],
    ["images/caf\u00e9.png", "images/cafe\u0301.png"],
    ["images/Ａ.png", "images/a.png"],
  ];
  for (const [a, b] of same) assertEquals(comparisonKey(a), comparisonKey(b), `${a} = ${b}`);
  assertEquals(comparisonKey("images/a.png") === comparisonKey("images/b.png"), false);
  assertEquals(comparisonKey("a/b.png") === comparisonKey("a.b.png"), false);
});

Deno.test("VR-18: the new name comes from the picked file's name and passes VR-24", () => {
  const cases: [string, string][] = [
    ["Screen Shot 1.PNG", "screen-shot-1.png"],
    ["Übersicht.jpg", "ubersicht.jpg"],
    ["Straße.png", "strasse.png"],
    [".hidden.png", "hidden.png"],
    ["con.png", "image-con.png"],
    ["con.v2.png", "image-con.v2.png"],
    ["日本.png", "image.png"],
    ["photo.JPEG", "photo.jpeg"],
    // Runs become one `-` each; hyphens that were there stay (VR-18 does not merge them).
    ["a  --  b__.svg", "a----b.svg"],
    ["--.png", "image.png"],
    ["x~1.png", "x-1.png"],
    [`${"long".repeat(40)}.webp`, `${"long".repeat(20)}.webp`],
    ["Ｆｕｌｌ.gif", "full.gif"],
  ];
  for (const [picked, name] of cases) {
    assertEquals(newFileName(picked, "image/png"), name, picked);
    assertEquals(newFilePathProblem(`images/${name}`, none), null, name);
  }
  // Without an image extension, the type of the content names it.
  assertEquals(newFileName("Clipboard", "image/png"), "clipboard.png");
  assertEquals(newFileName("scan.tiff", "image/jpeg"), "scan.tiff.jpg");
});
