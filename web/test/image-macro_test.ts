// VR-21, BR-39: the attribute list of an image macro: its description is read and rewritten as
// Asciidoctor reads it, and every other attribute keeps its bytes (UC-09, add-image.feature).
import { assert, assertEquals } from "@std/assert";
import Asciidoctor from "@asciidoctor/core";
import {
  descriptionProblem,
  inlineImage,
  inlineImageWith,
  parseImageAttributes,
  withDescription,
} from "../src/model/image-macro.ts";

const asciidoctor = Asciidoctor();
// deno-lint-ignore no-explicit-any
(asciidoctor as any).LoggerManager.setLogger((asciidoctor as any).NullLogger.create());

/** Asciidoctor's alt text and other attributes of a block image with this attribute list. */
function oracle(list: string): { alt: string; width?: string; height?: string; link?: string } {
  const doc = asciidoctor.load(`image::a.png[${list}]\n`, { safe: "safe" });
  const b = doc.getBlocks()[0];
  if (b?.getContext() !== "image") throw new Error(`no image for [${list}]`);
  const out: Record<string, string> = { alt: b.getAttribute("alt") };
  for (const name of ["width", "height", "link"]) {
    const v = b.getAttribute(name);
    if (v !== undefined) out[name] = v;
  }
  return out as { alt: string };
}

/** Asciidoctor's alt text of an inline image with this attribute list. */
function inlineAlt(list: string): string | null {
  const html = asciidoctor.convert(`Text image:a.png[${list}] end\n`, { safe: "safe" }) as string;
  const m = html.match(/<img src="a\.png" alt="([^"]*)"/);
  if (m === null || !html.includes("</span> end")) return null;
  return m[1].replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

Deno.test("VR-21: the description is the first positional value or alt=, as Asciidoctor reads it", () => {
  const cases: [string, string | null][] = [
    ["Logo,200", "Logo"],
    ["Logo", "Logo"],
    ["", null],
    [",200", null],
    ['"x, y",200', "x, y"],
    ['"say \\"hi\\"",200', 'say "hi"'],
    ["x,alt=y", "y"],
    ["alt=y,x", "y"],
    ['alt="",200', ""],
    ["width=200", null],
    [" x , 200", "x"],
    ['"  x  "', "  x  "],
    ['"x]y"', "x]y"],
    ["x,200,link=http://example.com", "x"],
    ["%hardbreaks", "%hardbreaks"],
    ["a&b<c>", "a&b<c>"],
    ["x,", "x"],
  ];
  for (const [list, description] of cases) {
    const parsed = parseImageAttributes(list, false);
    assert(parsed !== null, list);
    assertEquals(parsed.description, description, list);
    if (description !== null) assertEquals(oracle(list).alt, description, list);
  }
});

Deno.test("VR-21: lists Asciidoctor reads in other ways do not parse", () => {
  for (
    const list of [
      "{alt}",
      "x,{w}",
      "'single quoted',20",
      "a b=c",
      "x\ty",
      'x"y',
      '"x"y',
      '"a\\"',
      "x,alt='y'",
      "x]y",
      'x,"unclosed',
    ]
  ) {
    assertEquals(parseImageAttributes(list, false), null, list);
  }
});

Deno.test("BR-39: a new description rewrites only its value; the other attributes keep their bytes", () => {
  const cases: [string, string, string][] = [
    ["Logo,200", "Company logo, blue", '"Company logo, blue",200'],
    ["Logo,200", "Company logo", "Company logo,200"],
    ["Logo , 200", "New", "New , 200"],
    ["x,alt=y,200", "z", "x,alt=z,200"],
    ["", "New", "New"],
    [",200", "New", "New,200"],
    ["width=200", "New", "New,width=200"],
    ["Logo,200", "", ",200"],
    ["Logo", "", ""],
    ["width=200", "", "width=200"],
    ["x,alt=y", "", 'x,alt=""'],
    ['"a, b",200,link=http://x', "c", "c,200,link=http://x"],
    ["Logo", "it's", '"it\'s"'],
    ["Logo", 'say "hi"', '"say \\"hi\\""'],
    ["Logo", " padded ", '" padded "'],
    ["Logo", "a=b", '"a=b"'],
    ["Logo", "x]y", '"x]y"'],
    ["Logo", "a -- b (C)", "a -- b (C)"],
    ["Logo", "back\\slash", "back\\slash"],
  ];
  for (const [list, description, written] of cases) {
    const parsed = parseImageAttributes(list, false)!;
    assertEquals(withDescription(parsed, description), written, `${list} <- ${description}`);
    const reread = parseImageAttributes(written, false);
    assertEquals(reread?.description ?? "", description, written);
    const before = oracle(list);
    const after = oracle(written);
    if (description !== "") assertEquals(after.alt, description, written);
    assertEquals({ ...after, alt: "" }, { ...before, alt: "" }, written);
  }
});

Deno.test("VR-21, M-33: descriptions that cannot be written are refused", () => {
  for (const d of ["a\nb", "{x}", "a}", "tab\there", "bell\u0007", "quoted needs \\, here"]) {
    assert(descriptionProblem(d, false), JSON.stringify(d));
  }
  for (const d of ["plain", "", "a, b", 'say "hi"', "x]y", "back\\slash", "Übersicht"]) {
    assertEquals(descriptionProblem(d, false), false, JSON.stringify(d));
  }
  // An inline macro ends at the first `]`, even inside quotes.
  assert(descriptionProblem("x]y", true));
  assert(descriptionProblem("ends with \\", true));
});

Deno.test("VR-21: inline images read and write their description as Asciidoctor does", () => {
  const cases: [string, string][] = [
    ["small logo", "big logo"],
    ["x,20", "a, b"],
    ['"a, b",20', 'say "hi"'],
    ["", "new"],
    ["x,alt=y", "z"],
  ];
  for (const [list, description] of cases) {
    const parsed = parseImageAttributes(list, true)!;
    assert(parsed !== null, list);
    const written = withDescription(parsed, description);
    assertEquals(inlineAlt(written), description, written);
  }
  assertEquals(parseImageAttributes('"x]y"', true), null);
});

Deno.test("VR-21, BR-39: random descriptions round-trip through Asciidoctor", () => {
  const alphabet = [
    "a",
    "Z",
    " ",
    ",",
    '"',
    "'",
    "=",
    "]",
    "\\",
    "ä",
    "-",
    ".",
    "#",
    "%",
    "&",
    "<",
  ];
  let seed = 7;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  let written = 0;
  for (let k = 0; k < 400; k++) {
    const length = 1 + Math.floor(next() * 8);
    let d = "";
    for (let i = 0; i < length; i++) d += alphabet[Math.floor(next() * alphabet.length)];
    for (const list of ["Logo,200", "", "x,alt=y", "width=20"]) {
      if (descriptionProblem(d, false)) continue;
      const out = withDescription(parseImageAttributes(list, false)!, d);
      assertEquals(parseImageAttributes(out, false)?.description, d, `${list} <- ${d}`);
      assertEquals(oracle(out).alt, d, `${list} <- ${JSON.stringify(d)}: ${out}`);
      written++;
    }
  }
  assert(written > 1000, `${written}`);
});

Deno.test("BR-39, REQ-104: an inline image atom gets a new description, its target kept", () => {
  const at = inlineImage("image:logo.png[small logo,20]")!;
  assertEquals(at.target, "logo.png");
  assertEquals(at.attributes.description, "small logo");
  assertEquals(inlineImageWith(at, "a, b"), 'image:logo.png["a, b",20]');
  assertEquals(inlineAlt(inlineImageWith(at, "a, b").slice("image:logo.png[".length, -1)), "a, b");
  const spaced = inlineImage("image:my logo.png[]")!;
  assertEquals(spaced.target, "my logo.png");
  assertEquals(spaced.attributes.description, null);
  assertEquals(inlineImageWith(spaced, "Logo"), "image:my logo.png[Logo]");
  for (
    const source of ["image:a.png[x]y]", "image::a.png[]", "image:[x]", "kbd:[x]", "image: a.png[]"]
  ) {
    assertEquals(inlineImage(source), null, source);
  }
});
