// REQ-124: link targets the editor marks, and web addresses with a user name or password.
import { assertEquals } from "@std/assert";
import { hasCredentials, unusualTarget } from "../src/link-targets.ts";

Deno.test("REQ-124: http, https, mailto and relative targets are usual", () => {
  for (
    const target of [
      "https://example.com",
      "HTTP://example.com/a",
      "mailto:a@b.org",
      "other.adoc",
      "../docs/a.adoc#part",
      "#top",
      "a/b:c",
    ]
  ) assertEquals(unusualTarget(target), false, target);
});

Deno.test("REQ-124: other schemes are unusual", () => {
  for (
    const target of [
      "javascript:alert(1)",
      "JavaScript:x",
      "data:text/html,abc",
      "file:///etc/passwd",
      "ftp://example.com",
      "vbscript:x",
      "c:/windows",
    ]
  ) assertEquals(unusualTarget(target), true, target);
});

Deno.test("REQ-124: a user name or password before the host is found", () => {
  assertEquals(hasCredentials("https://user:pw@example.com/"), true);
  assertEquals(hasCredentials("https://user@example.com"), true);
  assertEquals(hasCredentials(" HTTP://u@host "), true);
  assertEquals(hasCredentials("https://example.com/@me"), false);
  assertEquals(hasCredentials("https://example.com/?a=b@c"), false);
  assertEquals(hasCredentials("https://example.com#x@y"), false);
  assertEquals(hasCredentials("mailto:a@b.org"), false);
  assertEquals(hasCredentials("https://example.com"), false);
});
