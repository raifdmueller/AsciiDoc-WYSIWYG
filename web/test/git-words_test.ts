// BR-06, REQ-020: in Wiki mode no visible text contains a Git word.
// Reads: web/index.html, web/src/**
import { assertEquals } from "@std/assert";
import { MESSAGES } from "../src/messages.ts";
import { SAMPLE_PROJECT } from "../src/demo/sample.ts";
import { fixedLabels, GIT_WORDS } from "./wiki-texts.ts";

Deno.test("save-wiki-mode.feature: No Git words in Wiki mode", async () => {
  const labels = await fixedLabels();
  for (
    const expected of [
      "Save",
      "Saving…",
      "Saved",
      "Unsaved changes",
      "not editable yet",
      "Keep a copy of my text",
      "Bold (Ctrl+B)",
      "Bulleted list",
      "Empty paragraphs are not saved.",
      "Web address",
      "Remove link",
      "Simulate a colleague",
    ]
  ) {
    assertEquals(labels.includes(expected), true, `label not found by the scan: ${expected}`);
  }
  const texts = [...Object.values(MESSAGES), ...labels];
  assertEquals(texts.filter((t) => GIT_WORDS.test(t)), []);
});

Deno.test("#112: the tutorial and the start page of the demo use no Git words", () => {
  for (const path of ["getting-started.adoc", "index.adoc"]) {
    const words = SAMPLE_PROJECT[path].split("\n").filter((line) => GIT_WORDS.test(line));
    assertEquals(words, [], path);
  }
});
