// VR-10, VR-11, ADR-003: escape forms written per word, decoded in one pass.
import { assertEquals } from "@std/assert";
import { decodeToken, encodeWord, neutralise } from "../src/model/escapes.ts";

Deno.test("VR-11 rule 1: a word without markup characters stays unchanged", () => {
  for (const w of ["Hello", "world.", "it's", "--", "(C)", "a.b", "Ünïcödé", "x y"]) {
    assertEquals(encodeWord(w), w);
  }
});

Deno.test("VR-11 rule 2: each plus becomes {plus}, each other part with markup is a passthrough", () => {
  const cases: [string, string][] = [
    ["*stars*", "++*stars*++"],
    ["1+1", "1{plus}1"],
    ["C++", "C{plus}{plus}"],
    ["*", "++*++"],
    ["*a+b*", "++*a++{plus}++b*++"],
    ["{name}", "++{name}++"],
    ["https://example.org", "++https://example.org++"],
    ["Term::", "++Term::++"],
    ["x;;", "++x;;++"],
    ["kbd:[Ctrl+S]", "++kbd:[Ctrl++{plus}++S]++"],
    ["a<b", "++a<b++"],
    ["$$", "++$$++"],
    ["((x", "++((x++"],
    ["+", "{plus}"],
    ["{plus}", "++{plus}++"],
    ["{empty}", "++{empty}++"],
  ];
  for (const [word, encoded] of cases) assertEquals(encodeWord(word), encoded, word);
});

Deno.test("SPEC-03: decoding is one left-to-right pass", () => {
  const cases: [string, string][] = [
    ["++*stars*++", "*stars*"],
    ["1{plus}1", "1+1"],
    ["++*a++{plus}++b*++", "*a+b*"],
    ["++{plus}++", "{plus}"],
    ["++{empty}++", "{empty}"],
    ["{empty}==", "=="],
    ["{empty}", ""],
    ["plain", "plain"],
  ];
  for (const [token, word] of cases) assertEquals(decodeToken(token, true), word, token);
});

Deno.test("SPEC-03: {empty} is an escape form only at the start of a line", () => {
  assertEquals(decodeToken("{empty}x", false), "{empty}x");
  assertEquals(neutralise("a {empty}x"), "a {empty}x");
});

Deno.test("SPEC-03: every encoded word decodes to itself", () => {
  for (const w of ["*a+b*", "{plus}", "++x++", "C++", "a++b", "+*+", "{empty}", "x{plus}y+z"]) {
    assertEquals(decodeToken(encodeWord(w), true), w, w);
  }
});

Deno.test("VR-10: escape forms are replaced by a neutral x", () => {
  assertEquals(neutralise("Use ++*stars*++ in C{plus}{plus}"), "Use x in Cxx");
  assertEquals(neutralise("{empty}== Not"), "== Not");
  assertEquals(neutralise("pass:[({plus}(]"), "pass:[(x(]");
  assertEquals(neutralise("++{plus}++"), "x");
});
