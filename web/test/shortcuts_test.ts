// REQ-136, REQ-076: one list of shortcuts for the tooltips and the shortcut dialog, compared with the
// keyboard maps of spec R1 and R2 (chapter 7).
// Reads: src/docs/spec/**
import { assert, assertEquals } from "@std/assert";
import { GROUPS, keyLabel, shortcutOf, SHORTCUTS } from "../src/shortcuts.ts";
import { CONTROLS, tooltip } from "../src/toolbar.ts";

const SPEC = new URL("../../src/docs/spec/", import.meta.url);

/** The key combinations of a keyboard map table, with Ctrl written as Mod. */
async function keyboardMap(release: string): Promise<Set<string>> {
  const text = await Deno.readTextFile(new URL(`${release}/_07-supplementary.adoc`, SPEC));
  const start = text.indexOf("== Keyboard map");
  const table = text.slice(start, text.indexOf("|===", text.indexOf("|===", start) + 4));
  const keys = new Set<string>();
  for (const line of table.split("\n")) {
    // Only the first cell of a row names keys; the effect may mention keys too.
    const cell = line.match(/^\|([^|]*)\|/)?.[1] ?? "";
    for (const m of cell.matchAll(/kbd:\[([^\]]+)\]/g)) keys.add(m[1].replace(/^Ctrl\+/, "Mod+"));
  }
  return keys;
}

Deno.test("REQ-136: the shortcut list holds exactly the keys of the keyboard maps", async () => {
  const spec = new Set([...await keyboardMap("r1"), ...await keyboardMap("r2")]);
  const listed = new Set(SHORTCUTS.flatMap((s) => s.keys));
  assertEquals([...listed].filter((k) => !spec.has(k)).sort(), []);
  assertEquals([...spec].filter((k) => !listed.has(k)).sort(), []);
});

Deno.test("REQ-136: every shortcut belongs to one of the three groups", () => {
  assertEquals(GROUPS, ["Text", "Structure", "Document"]);
  for (const s of SHORTCUTS) assert(GROUPS.includes(s.group), s.effect);
  for (const g of GROUPS) assert(SHORTCUTS.some((s) => s.group === g), g);
});

Deno.test("REQ-136, REQ-076: the tooltips take their shortcut from the shortcut list", () => {
  const bold = CONTROLS.find((c) => c.id === "bold")!;
  assertEquals(tooltip(bold, false), "Bold (Ctrl+B)");
  assertEquals(tooltip(bold, true), "Bold (Cmd+B)");
  for (const control of CONTROLS) {
    const keys = shortcutOf(control.id);
    const expected = keys === undefined
      ? control.label
      : `${control.label} (${keyLabel(keys, false)})`;
    assertEquals(tooltip(control, false), expected);
  }
  assertEquals(shortcutOf("redo"), "Mod+Y");
  assertEquals(shortcutOf("style"), undefined);
});

Deno.test("REQ-136: keys read Ctrl, or Cmd on macOS", () => {
  assertEquals(keyLabel("Mod+Shift+M", false), "Ctrl+Shift+M");
  assertEquals(keyLabel("Mod+Shift+M", true), "Cmd+Shift+M");
  assertEquals(keyLabel("Shift+Tab", true), "Shift+Tab");
});
