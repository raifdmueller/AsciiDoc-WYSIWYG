// BR-06, BR-44: the words Wiki mode never shows, and the texts the Wiki-mode editor page can show.
// Reads: web/index.html, web/src/**
import { EMPTY_PLACEHOLDER } from "../src/editing.ts";
import { ATOM_TOOLTIP } from "../src/editor-view.ts";
import { CONTROLS, shortcutsTooltip, tooltip } from "../src/toolbar.ts";
import { demoPage } from "../../scripts/build-demo.ts";

// Inflected forms count too: "committed", "pushed", "merged".
export const GIT_WORDS =
  /\b(git|commit(s|ted)?|push(es|ed)?|pull(s|ed)?|branch(es)?|merge[sd]?|rebase[sd]?|checkout|clone[sd]?|repositor(y|ies)|head)\b/i;

/** Visible texts outside the message catalogue: the page and the labels the code sets. */
export async function fixedLabels(): Promise<string[]> {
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
    shortcutsTooltip(false),
    shortcutsTooltip(true),
    EMPTY_PLACEHOLDER,
    ATOM_TOOLTIP,
  ];
  return [...body.split("\n"), ...attributes, ...statuses, ...labels, ...set].map((t) => t.trim())
    .filter(Boolean);
}
