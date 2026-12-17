/**
 * Toolbar (REQ-076, REQ-077, REQ-062): its controls, their labels and shortcuts, and which of them
 * are enabled and active for an editor state. No DOM: main.ts draws the result.
 */
import { redo, redoDepth, undo, undoDepth } from "prosemirror-history";
import type { MarkType } from "prosemirror-model";
import type { Command, EditorState, Transaction } from "prosemirror-state";
import { formattable, toggleFormat } from "./editing.ts";
import { linkContext } from "./link.ts";
import { listActive, listEnabled, toggleList } from "./lists.ts";
import { styleMenuEnabled } from "./styles.ts";
import { boxMenu, insertRange } from "./box-commands.ts";

export type ControlId =
  | "open"
  | "save"
  | "undo"
  | "redo"
  | "style"
  | "bold"
  | "italic"
  | "monospace"
  | "link"
  | "bulleted"
  | "numbered"
  | "insert"
  | "box";

export interface Control {
  id: ControlId;
  /** Fixed label (chapter 7), also the start of the tooltip. */
  label: string;
  /** Keys with "Mod" for Ctrl, or Cmd on macOS (keyboard map, chapter 7). */
  shortcut?: string;
}

/** REQ-076: the controls in toolbar order. */
export const CONTROLS: readonly Control[] = [
  { id: "open", label: "Open", shortcut: "Mod+O" },
  { id: "save", label: "Save", shortcut: "Mod+S" },
  { id: "undo", label: "Undo", shortcut: "Mod+Z" },
  { id: "redo", label: "Redo", shortcut: "Mod+Y" },
  { id: "style", label: "Style" },
  { id: "bold", label: "Bold", shortcut: "Mod+B" },
  { id: "italic", label: "Italic", shortcut: "Mod+I" },
  { id: "monospace", label: "Monospace", shortcut: "Mod+Shift+M" },
  { id: "link", label: "Link", shortcut: "Mod+K" },
  { id: "bulleted", label: "Bulleted list" },
  { id: "numbered", label: "Numbered list" },
  { id: "insert", label: "Insert" },
  { id: "box", label: "Box" },
];

/** The mark each formatting control sets (editor-view.ts schema). */
const MARKS: Partial<Record<ControlId, string>> = {
  bold: "strong",
  italic: "emphasis",
  monospace: "monospace",
};

/** REQ-076: "Bold (Ctrl+B)", or with Cmd on macOS. */
export function tooltip(control: Control, mac: boolean): string {
  if (control.shortcut === undefined) return control.label;
  return `${control.label} (${control.shortcut.replace("Mod", mac ? "Cmd" : "Ctrl")})`;
}

export interface ControlState {
  enabled: boolean;
  active: boolean;
}

/** Whether `mark` applies at the cursor, or to all text of the selection. */
function markActive(state: EditorState, mark: MarkType): boolean {
  const { empty, $from, from, to } = state.selection;
  if (empty) return mark.isInSet(state.storedMarks ?? $from.marks()) !== undefined;
  let all = true;
  let any = false;
  state.doc.nodesBetween(from, to, (node) => {
    if (!node.isInline) return true;
    any = true;
    if (mark.isInSet(node.marks) === undefined) all = false;
    return false;
  });
  return any && all;
}

/**
 * REQ-077: the formatting controls need editable text at the cursor that is no link text (BR-22),
 * Link needs a place for a link (REQ-059), Insert blocks a new box can hold, the box menu a box,
 * and every control but Save needs the text to be editable; Open follows the Session's `canOpen` (SM-02), Save the Session too (main.ts).
 */
export function toolbarState(
  state: EditorState,
  readOnly: boolean,
  canOpen = false,
): Record<ControlId, ControlState> {
  const format = !readOnly && formattable(state);
  const link = readOnly ? "none" : linkContext(state).kind;
  const result = {} as Record<ControlId, ControlState>;
  for (const { id } of CONTROLS) {
    const name = MARKS[id];
    const mark = name === undefined ? undefined : state.schema.marks[name];
    let enabled = !readOnly;
    let active = mark !== undefined && markActive(state, mark);
    if (mark !== undefined) enabled = format;
    if (id === "link") [enabled, active] = [link !== "none", link === "edit"];
    if (id === "style") enabled = !readOnly && styleMenuEnabled(state);
    if (id === "open") enabled = canOpen;
    if (id === "undo") enabled = !readOnly && undoDepth(state) > 0;
    if (id === "redo") enabled = !readOnly && redoDepth(state) > 0;
    // REQ-094 to REQ-096: Insert offers box kinds here; the box menu needs a box at the cursor.
    if (id === "insert") enabled = !readOnly && insertRange(state) !== null;
    if (id === "box") enabled = !readOnly && boxMenu(state) !== null;
    if (id === "bulleted" || id === "numbered") {
      [enabled, active] = [!readOnly && listEnabled(state), listActive(state, id)];
    }
    result[id] = { enabled, active };
  }
  return result;
}

const COMMANDS: Partial<Record<ControlId, Command>> = {
  undo,
  redo,
  bold: toggleFormat("strong"),
  italic: toggleFormat("emphasis"),
  monospace: toggleFormat("monospace"),
  bulleted: toggleList("bulleted"),
  numbered: toggleList("numbered"),
};

/** The command of a control that works on the editor; false if it has none or cannot run. */
export function runControl(
  id: ControlId,
  state: EditorState,
  dispatch: (tr: Transaction) => void,
): boolean {
  const command = COMMANDS[id];
  return command !== undefined && command(state, dispatch);
}
