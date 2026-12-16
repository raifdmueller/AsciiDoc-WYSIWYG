// BR-05, SPEC-23: new words are mapped to the original lines of a paragraph.
import { assertEquals } from "@std/assert";
import { mapWords, type Piece } from "../src/model/line-mapping.ts";

const lines = (text: string) => text.split("\n").map((l) => l.split(" "));
const words = (text: string) => text === "" ? [] : text.split(" ");

/** Renders the plan: unchanged lines as "=", changed lines with kept words as-is and typed words in []. */
function show(oldText: string, newText: string): string[] {
  const old = lines(oldText);
  return mapWords(old, words(newText)).map((plan, i) =>
    plan === "unchanged"
      ? "="
      : plan.map((p: Piece) => "kept" in p ? old[i][p.kept] : `[${p.typed}]`).join(" ")
  );
}

const THREE = "The first sentence.\nThe second sentence.\nThe third sentence.";

Deno.test("BR-05: a line whose words are all unchanged stays as it is", () => {
  assertEquals(show(THREE, "The first sentence. The second sentence. The third sentence."), [
    "=",
    "=",
    "=",
  ]);
});

Deno.test("round-trip.feature: Line breaks within an edited paragraph stay stable (replace)", () => {
  assertEquals(
    show(THREE, "The first sentence. The next sentence. The third sentence."),
    ["=", "The [next] sentence.", "="],
  );
});

Deno.test("round-trip.feature: Line breaks within an edited paragraph stay stable (insert at boundary)", () => {
  assertEquals(
    show(THREE, "The first sentence. More. The second sentence. The third sentence."),
    ["The first sentence. [More.]", "=", "="],
  );
});

Deno.test("round-trip.feature: Line breaks within an edited paragraph stay stable (delete line)", () => {
  assertEquals(show(THREE, "The first sentence. The third sentence."), ["=", "", "="]);
});

Deno.test("BR-05: a replaced first word of a line stays on that line", () => {
  assertEquals(
    show(THREE, "The first sentence. A second sentence. The third sentence."),
    ["=", "[A] second sentence.", "="],
  );
});

Deno.test("BR-05: text inserted before the first word goes to the first line", () => {
  assertEquals(show("a b\nc d", "x a b c d"), ["[x] a b", "="]);
});

Deno.test("BR-05: text appended after the last word goes to the last line", () => {
  assertEquals(show("a b\nc d", "a b c d x"), ["=", "c d [x]"]);
});

Deno.test("BR-05: a replacement across a line boundary goes to the earlier line", () => {
  assertEquals(show("a b\nc d", "a x d"), ["a [x]", "d"]);
});

Deno.test("SPEC-23: of repeated words, those are kept that leave the most lines unchanged", () => {
  assertEquals(show("a b\na c", "a c"), ["", "="]);
  assertEquals(show("x a\nb a", "x a"), ["=", ""]);
  assertEquals(show("a b c\nb a", "a b a"), ["a", "="]);
});

Deno.test("SPEC-23: if several alignments change equally few lines, the earliest old words are kept", () => {
  assertEquals(mapWords([["a", "a"]], ["a"]), [[{ kept: 0 }]]);
  assertEquals(mapWords([["a", "x", "a"]], ["a"]), [[{ kept: 0 }]]);
});

Deno.test("BR-09: deleting every word empties every line", () => {
  assertEquals(show("a b\nc", ""), ["", ""]);
});

Deno.test("SPEC-23: replacing all text keeps the new words on the first line", () => {
  assertEquals(show("a b\nc d", "x y"), ["[x] [y]", ""]);
});
