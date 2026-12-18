/**
 * Keyboard shortcuts (REQ-136, keyboard map in spec chapter 7): the one list that the toolbar
 * tooltips (REQ-076) and the shortcut dialog show. A test compares it with the keyboard maps of
 * the specification. No DOM.
 */
import type { ControlId } from "./toolbar.ts";

export const GROUPS = ["Text", "Structure", "Document"] as const;
export type ShortcutGroup = typeof GROUPS[number];

export interface Shortcut {
  group: ShortcutGroup;
  /** Key combinations with "Mod" for Ctrl, or Cmd on macOS. */
  keys: readonly string[];
  effect: string;
  /** Where the keys have this effect, if not everywhere. */
  where?: string;
  /** The toolbar control whose tooltip names the first key combination. */
  control?: ControlId;
}

export const SHORTCUTS: readonly Shortcut[] = [
  { group: "Text", keys: ["Enter"], effect: "Split the paragraph or start a new one" },
  { group: "Text", keys: ["Shift+Enter"], effect: "As Enter" },
  {
    group: "Text",
    keys: ["Backspace", "Delete"],
    effect: "Delete a character or the selection; join paragraphs at their edges",
  },
  { group: "Text", keys: ["Mod+Backspace", "Mod+Delete"], effect: "Delete a word" },
  { group: "Text", keys: ["Mod+B"], effect: "Bold", control: "bold" },
  { group: "Text", keys: ["Mod+I"], effect: "Italic", control: "italic" },
  { group: "Text", keys: ["Mod+Shift+M"], effect: "Monospace", control: "monospace" },
  { group: "Text", keys: ["Mod+K"], effect: "Link", control: "link" },
  { group: "Text", keys: ["Mod+X", "Mod+C", "Mod+V"], effect: "Cut, copy and paste as text" },
  {
    group: "Structure",
    keys: ["Tab", "Shift+Tab"],
    effect: "Indent and outdent the item",
    where: "in a list",
  },
  {
    group: "Structure",
    keys: ["Tab", "Shift+Tab"],
    effect: "Next and previous cell; Tab in the last cell adds a row",
    where: "in a table",
  },
  { group: "Structure", keys: ["Tab"], effect: "Insert four spaces", where: "in code" },
  { group: "Structure", keys: ["Enter"], effect: "Start a new line", where: "in code" },
  {
    group: "Structure",
    keys: ["Enter"],
    effect: "Open the picture dialog",
    where: "on a selected picture",
  },
  {
    group: "Structure",
    keys: ["Shift+F10", "Menu"],
    effect: "Open the context menu of the block",
  },
  {
    group: "Structure",
    keys: ["Esc"],
    effect: "Leave the text, so that the next Tab moves on to the next control",
  },
  { group: "Document", keys: ["Mod+Z"], effect: "Undo", control: "undo" },
  { group: "Document", keys: ["Mod+Y", "Mod+Shift+Z"], effect: "Redo", control: "redo" },
  { group: "Document", keys: ["Mod+S"], effect: "Save", control: "save" },
  { group: "Document", keys: ["Mod+O"], effect: "Open a document", control: "open" },
  { group: "Document", keys: ["Mod+/"], effect: "Show these keyboard shortcuts" },
];

/** "Ctrl+B", or "Cmd+B" on macOS. */
export function keyLabel(keys: string, mac: boolean): string {
  return keys.replace(/^Mod\+/, mac ? "Cmd+" : "Ctrl+");
}

/** REQ-076: the key combination a control's tooltip names, if any. */
export function shortcutOf(control: ControlId): string | undefined {
  return SHORTCUTS.find((s) => s.control === control)?.keys[0];
}
