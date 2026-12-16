// BR-06, REQ-020: in Wiki mode no visible text contains a Git word.
import { assertEquals } from "@std/assert";
import { MESSAGES } from "../src/messages.ts";

const GIT_WORDS = /\b(git|commit|push|pull|branch|merge|rebase|checkout|clone|repository|head)\b/i;

/** Visible texts outside the message catalogue: the page and the labels the code sets. */
async function fixedLabels(): Promise<string[]> {
  const html = await Deno.readTextFile(new URL("../index.html", import.meta.url));
  const body = html.split("<body")[1].replace(/<[^>]+>/g, "\n");
  const attributes = [...html.matchAll(/(?:placeholder|title|aria-label)="([^"]*)"/g)].map((m) =>
    m[1]
  );
  const code = await Deno.readTextFile(new URL("../src/main.ts", import.meta.url));
  // Capitalised string literals of the entry module are the status labels it shows.
  const statuses = [...code.matchAll(/"([A-Z][a-z][^"]*)"/g)].map((m) => m[1]);
  const view = await Deno.readTextFile(new URL("../src/editor-view.ts", import.meta.url));
  const labels = [...view.matchAll(/class: "readonly-label" \}, "([^"]+)"/g)].map((m) => m[1]);
  return [...body.split("\n"), ...attributes, ...statuses, ...labels].map((t) => t.trim())
    .filter(Boolean);
}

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
    ]
  ) {
    assertEquals(labels.includes(expected), true, `label not found by the scan: ${expected}`);
  }
  const texts = [...Object.values(MESSAGES), ...labels];
  assertEquals(texts.filter((t) => GIT_WORDS.test(t)), []);
});
