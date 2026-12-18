// BR-06, REQ-020: in Wiki mode no visible text contains a Git word.
// Reads: web/index.html, web/src/**
import { assertEquals } from "@std/assert";
import { EMPTY_PLACEHOLDER } from "../src/editing.ts";
import { ATOM_TOOLTIP } from "../src/editor-view.ts";
import { MESSAGES } from "../src/messages.ts";
import { CONTROLS, tooltip } from "../src/toolbar.ts";
import { demoPage } from "../../scripts/build-demo.ts";
import { SAMPLE_PROJECT } from "../src/demo/sample.ts";

// Inflected forms count too: "committed", "pushed", "merged".
const GIT_WORDS =
  /\b(git|commit(s|ted)?|push(es|ed)?|pull(s|ed)?|branch(es)?|merge[sd]?|rebase[sd]?|checkout|clone[sd]?|repositor(y|ies)|head)\b/i;

/** Visible texts outside the message catalogue: the page and the labels the code sets. */
async function fixedLabels(): Promise<string[]> {
  // #56: the demo page adds a banner and a dialog to the editor page.
  const html = demoPage(await Deno.readTextFile(new URL("../index.html", import.meta.url)));
  const body = html.split("<body")[1].replace(/<[^>]+>/g, "\n");
  const attributes = [...html.matchAll(/(?:placeholder|title|aria-label)="([^"]*)"/g)].map((m) =>
    m[1]
  );
  const code = await Deno.readTextFile(new URL("../src/editor-app.ts", import.meta.url)) +
    await Deno.readTextFile(new URL("../src/demo/main.ts", import.meta.url));
  // Capitalised string literals of the editor page are the status labels it shows.
  const statuses = [...code.matchAll(/"([A-Z][a-z][^"]*)"/g)].map((m) => m[1]);
  const view = await Deno.readTextFile(new URL("../src/editor-view.ts", import.meta.url));
  const labels = [...view.matchAll(/class: "readonly-label" \}, "([^"]+)"/g)].map((m) => m[1]);
  // Labels and tooltips set from code: toolbar, placeholder, atom tooltip.
  const set = [
    ...CONTROLS.flatMap((c) => [tooltip(c, false), tooltip(c, true)]),
    EMPTY_PLACEHOLDER,
    ATOM_TOOLTIP,
  ];
  return [...body.split("\n"), ...attributes, ...statuses, ...labels, ...set].map((t) => t.trim())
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
