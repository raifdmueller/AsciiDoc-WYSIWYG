// VR-14, ADR-008, BR-23: the inline reader turns a block's lines into units and runs, or refuses.
import { assertEquals } from "@std/assert";
import { type Inline, readInline, type Run, toUnits, unitKey } from "../src/model/inline.ts";

/** Compact form: units separated by " | "; S strong, E emphasis, M monospace, L link, A atom. */
function show(inline: Inline | null): string | null {
  if (inline === null) return null;
  return inline.units.map((u) => u.runs.map(runForm).join("")).join(" | ");
}

function runForm(r: Run): string {
  let s = "atom" in r ? `A(${r.atom})` : r.text;
  if (r.marks.link !== undefined) s = `L(${r.marks.link}|${s})`;
  if (r.marks.monospace) s = `M(${s})`;
  if (r.marks.emphasis) s = `E(${s})`;
  if (r.marks.strong) s = `S(${s})`;
  return s;
}

const read = (...lines: string[]) => show(readInline(lines));

Deno.test("VR-14: plain words are units, as R0's words", () => {
  assertEquals(read("Install the tool."), "Install | the | tool.");
  assertEquals(read("a < b > c & d"), "a | < | b | > | c | & | d");
  assertEquals(read("first line", "second"), "first | line | second");
});

Deno.test("VR-14 rule 1: R0 escapes", () => {
  assertEquals(read("Use ++*stars*++ in C{plus}{plus}"), "Use | *stars* | in | C++");
  assertEquals(read("{empty}- not a list"), "- | not | a | list");
});

Deno.test("VR-14 rule 4: constrained and unconstrained spans", () => {
  assertEquals(read("Some *bold* words"), "Some | S(bold) | words");
  assertEquals(read("see *bold text*, now"), "see | S(bold text), | now");
  assertEquals(read("w**ord**s"), "wS(ord)s");
  assertEquals(read("_it_ and `code` and __x__y"), "E(it) | and | M(code) | and | E(x)y");
  assertEquals(read("*_both_*"), "S(E(both))");
  assertEquals(read("`*a*`"), "S(M(a))");
});

Deno.test("VR-14 rule 4: Asciidoctor's boundaries decide", async (t) => {
  const refused: [string, ...string[]][] = [
    ["word before a constrained mark", "a*b* c"],
    ["word after a constrained mark", "*b*c d"],
    ["`}` before the mark", "a {empty}*b* c"],
    ["`<` before the mark", "x <*a* y"],
    ["underscore is a word character", "_*a*_"],
    ["space after the opening mark", "* a*"],
    ["a span crossing a line", "*a", "b*"],
    ["a span inside its own kind", "*a **b** c*"],
    ["crossing spans", "*a _b* c_"],
    ["a role before the mark", "[x]*a*"],
    ["a backslash before the mark", "\\*a*"],
    ["a stray mark", "a * b"],
    ["unpaired unconstrained", "a**b"],
    ["two constrained marks glued", "*a**b* *c**d*"],
  ];
  for (const [name, ...lines] of refused) {
    await t.step(name, () => assertEquals(read(...lines), null));
  }
});

Deno.test("VR-14 rule 5: refused text", async (t) => {
  const refused = [
    "a # b",
    "x^2^",
    "H~2~O",
    "mail a@b.org",
    "a | b",
    "cost $$5",
    "C++",
    "a + b",
    "{name",
    "[x] text",
    "a << b",
    "a >> b",
    "((index))",
    "&copy; and &#169;",
    "`a`'s",
    '"`quoted`"',
    "see (https://example.com)",
    "ftp://example.com",
    "x;https://example.com",
    '"File > Save" now',
    "tab\u0001control",
  ];
  for (const text of refused) await t.step(text, () => assertEquals(read(text), null));
});

Deno.test("VR-14 rule 5: accepted text near the refused cases", () => {
  assertEquals(read("a&b"), "a&b");
  assertEquals(read("it's fine -- (C)"), "it's | fine | -- | (C)");
  assertEquals(read("see link: here"), "see | link: | here");
  assertEquals(read("HTTPS://x"), "HTTPS://x");
  // R0 escapes `$$` only; a single dollar is text for Asciidoctor.
  assertEquals(read("costs 5$ or $5"), "costs | 5$ | or | $5");
  assertEquals(read('"File" > "Save"'), '"File" | > | "Save"');
});

Deno.test("VR-17, REQ-120: a plus sign between two word characters is text", () => {
  assertEquals(read("Press Shift+Tab."), "Press | Shift+Tab.");
  assertEquals(read("x+y+z and *a+b*"), "x+y+z | and | S(a+b)");
  // Next to R0's escape `++c++`, as Asciidoctor renders it: a+bcd.
  assertEquals(read("a+b++c++d"), "a+bcd");
});

Deno.test("VR-17: a plus sign that may open or close a passthrough stays refused", async (t) => {
  for (const text of ["a+ b", "a +b", "+a", "a+", "a++b", "a+-b", "a.+b", "a+[b]"]) {
    await t.step(text, () => assertEquals(read(text), null));
  }
});

Deno.test("VR-14 rule 2, BR-23: inline atoms", () => {
  assertEquals(read("see <<intro>> and"), "see | A(<<intro>>) | and");
  assertEquals(read("see <<intro,the intro>> now"), "see | A(<<intro,the intro>>) | now");
  assertEquals(
    read("{version} and {url}/x[the docs]"),
    "A({version}) | and | A({url}/x[the docs])",
  );
  assertEquals(read("x{name}y"), "xA({name})y");
  assertEquals(read("[[id]]Text"), "A([[id]])Text");
  assertEquals(read("press kbd:[Ctrl+S] now"), "press | A(kbd:[Ctrl+S]) | now");
  assertEquals(read("note.footnote:[Read this.]"), "note.A(footnote:[Read this.])");
  assertEquals(
    read("xref:other.adoc[Other] image:a.png[]"),
    "A(xref:other.adoc[Other]) | A(image:a.png[])",
  );
  assertEquals(read("pass:[<u>x</u>] and"), "A(pass:[<u>x</u>]) | and");
  assertEquals(read("line one +", "line two"), "line | one | A(+) | line | two");
  assertEquals(read("*see <<intro>>*"), "S(see )S(A(<<intro>>))");
});

Deno.test("VR-14 rule 2: broken atoms keep the block read-only", async (t) => {
  for (
    const text of ["<< x >>", "<<a", "{a b}", "[[1x]]", "kbd:[a", "<<a,_x_>>", "kbd:[a]++*++"]
  ) {
    await t.step(text, () => assertEquals(read(text), null));
  }
  assertEquals(read("<<a", "b>>"), null);
});

Deno.test("VR-14 rule 3: links at the start of a word", () => {
  assertEquals(
    read("https://example.com[the site]."),
    "L(https://example.com|the site).",
  );
  assertEquals(
    read("Visit https://example.com now."),
    "Visit | L(https://example.com|https://example.com) | now.",
  );
  assertEquals(read("at https://example.com."), "at | L(https://example.com|https://example.com).");
  assertEquals(read("link:other.html[Other]"), "L(other.html|Other)");
  // BR-21, REQ-081: kept and shown, never navigable.
  assertEquals(read("link:javascript:alert(1)[this]"), "L(javascript:alert(1)|this)");
  assertEquals(read("https://x.com/?a=1&b=2"), "L(https://x.com/?a=1&b=2|https://x.com/?a=1&b=2)");
  assertEquals(read("https://x.com[]"), "L(https://x.com|https://x.com)");
  assertEquals(read("https://x.com[a]b"), "L(https://x.com|a)b");
});

Deno.test("VR-14 rule 3, F-04, S-01: links Asciidoctor would change are refused", async (t) => {
  const refused = [
    "https://example.com/_x_/y[a]",
    "https://example.com/~x[a]",
    "link:file_name.html[x]",
    "https://x.com/a#b#c[x]",
    "https://x.com[a*b]",
    "https://x.com[a=b]",
    "https://x.com:",
    "*https://x.com[a]*",
    "https://x.com[a]*b*",
    // `[a]` before a passthrough is its role: the link would break.
    "https://x.com[a]++*++",
  ];
  for (const text of refused) await t.step(text, () => assertEquals(read(text), null));
});

Deno.test("ADR-008: display runs keep the whitespace between units", () => {
  const inline = readInline(["Some *bold*  words,", "next"])!;
  assertEquals(inline.runs, [
    { text: "Some ", marks: {} },
    { text: "bold", marks: { strong: true } },
    { text: "  words, next", marks: {} },
  ]);
  assertEquals(inline.units.map((u) => [u.line, u.start, u.end, u.raw]), [
    [0, 0, 4, "Some"],
    [0, 5, 11, "*bold*"],
    [0, 13, 19, "words,"],
    [1, 0, 4, "next"],
  ]);
});

Deno.test("ADR-008: display runs split back into the reader's units", () => {
  const inline = readInline(["see *bold text*, <<intro>> and https://x.com[the site]."])!;
  assertEquals(
    toUnits(inline.runs).map(unitKey),
    inline.units.map((u) => unitKey(u.runs)),
  );
});

Deno.test("ADR-008: a plain unit's key is its text, as R0's word", () => {
  assertEquals(unitKey([{ text: "word", marks: {} }]), "word");
  assertEquals(unitKey([{ text: "word", marks: { strong: true } }]).startsWith("\u0000"), true);
});

Deno.test("round-trip-r1.feature: The inline reader runs in linear time", async (t) => {
  for (const opener of ["*a ", "_a ", "`a ", "[[", "**a ", "<<a ", "{a}", "xref:"]) {
    await t.step(opener, () => {
      const text = opener.repeat(Math.floor(65536 / opener.length));
      const started = performance.now();
      readInline([text]);
      const took = performance.now() - started;
      assertEquals(took <= 100, true, `${took} ms`);
    });
  }
});
