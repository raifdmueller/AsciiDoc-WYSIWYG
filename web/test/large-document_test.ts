// QS-16, REQ-125: the 1 MiB document of the latency tests.
import { assertEquals } from "@std/assert";
import { largeDocument, PICTURE_FILE } from "./large-document.ts";

Deno.test("QS-16: the large document names no picture file, so measuring loads none", async () => {
  // The measured project holds index.adoc only; a picture it names is missing and answers 404
  // (REQ-108), which the browser reports as an error and the latency test counts as a problem.
  const named = (await largeDocument()).split("\n").filter((line) => PICTURE_FILE.test(line));
  assertEquals(named, []);
  assertEquals(PICTURE_FILE.test("See image:reload.svg[reload,16]."), true);
  assertEquals(PICTURE_FILE.test("image::images/a.png[]"), true);
  assertEquals(PICTURE_FILE.test("image:https://example.org/a.svg[x]"), false);
});
