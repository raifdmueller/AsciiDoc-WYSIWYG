// VR-12 (link address) and VR-13 (link text) as the link dialog checks them.
import { assertEquals } from "@std/assert";
import { webAddress } from "../src/link.ts";
import { refusedInLinkText } from "../src/model/inline.ts";

Deno.test("VR-12: web addresses with http or https pass, the scheme in any case", () => {
  assertEquals(webAddress("https://example.com/a?b=c#d"), "https://example.com/a?b=c#d");
  assertEquals(webAddress("http://example.com"), "http://example.com");
  assertEquals(webAddress("HTTPS://Example.com/X"), "https://Example.com/X");
  assertEquals(webAddress("  https://example.com  "), "https://example.com");
});

Deno.test("VR-12: other schemes, spaces and markup characters are refused", () => {
  for (
    const input of [
      "ftp://example.com",
      "example.com",
      "javascript:alert(1)",
      "https://",
      "https://example.com/a b",
      "https://example.com/{a}",
      "https://example.com/*x*/y",
      "https://example.com/`x`",
      "https://example.com/a'b",
      "https://example.com/a+b",
      "https://example.com/a^b",
      "https://example.com/a$b",
      "https://example.com/a|b",
      "https://example.com/a\\b",
      "https://example.com/a[b]",
      "https://example.com/#a#b",
      "https://example.com/\u0000",
    ]
  ) {
    assertEquals(webAddress(input), null, input);
  }
});

Deno.test("VR-12, VR-15: underscores and tildes are percent-encoded", () => {
  assertEquals(webAddress("https://example.com/_x_/~y"), "https://example.com/%5Fx%5F/%7Ey");
});

Deno.test("VR-12: at most 2048 characters, also after encoding", () => {
  const base = "https://example.com/";
  assertEquals(webAddress(base + "a".repeat(2048 - base.length))?.length, 2048);
  assertEquals(webAddress(base + "a".repeat(2049 - base.length)), null);
  assertEquals(webAddress(base + "_".repeat(1000)), null);
});

Deno.test("VR-13: markup characters cannot be link text; spaces and words can", () => {
  for (const text of ["*", "_", "`", "#", "+", "{", "}", "[", "]", "<", ">", "\\", "|", "^"]) {
    assertEquals(refusedInLinkText(`a${text}b`), true, text);
  }
  for (const text of ["~", "@", "&", "=", '"', "a://b", "\u202e"]) {
    assertEquals(refusedInLinkText(text), true, text);
  }
  assertEquals(refusedInLinkText("two words, and more."), false);
  assertEquals(refusedInLinkText(" "), false);
});
