// SUC-01, VR-07, SEC-16: token properties are verified here, because they are not black-box testable.
import { assert, assertEquals } from "@std/assert";
import { newToken, tokensEqual } from "../src/http/token.ts";

Deno.test("SUC-01 VR-07: a token carries 256 random bits, URL-safe", () => {
  const t = newToken();
  assertEquals(t.length, 43);
  assert(/^[A-Za-z0-9_-]+$/.test(t), t);
});

Deno.test("SUC-01: every token is new", () => {
  const seen = new Set(Array.from({ length: 1000 }, newToken));
  assertEquals(seen.size, 1000);
});

Deno.test("VR-07: tokens compare equal only when identical", () => {
  const t = newToken();
  assert(tokensEqual(t, t));
  assert(!tokensEqual(t, newToken()));
  assert(!tokensEqual(t, t.slice(0, -1)));
  assert(!tokensEqual(t, ""));
  assert(!tokensEqual("abc", "ABC"));
});
