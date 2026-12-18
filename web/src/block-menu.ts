/**
 * REQ-139: the context menu of the block at the cursor, built from the menus the toolbar already
 * has, innermost block first. No DOM: editor-app.ts draws the sections and runs the items.
 */
import type { Command, EditorState } from "prosemirror-state";
import { BOX_CHOICES, type BoxChoice, boxMenu, changeBoxKind, removeBox } from "./box-commands.ts";
import { CODE_LANGUAGES, codeMenu, deleteCode, setCodeLanguage } from "./code-commands.ts";
import { deletePicture } from "./editing.ts";
import { indentItem, isItem, listActive, outdentItem, toggleList } from "./lists.ts";
import { boxName } from "./messages.ts";
import { pictureFields } from "./picture-dialog.ts";
import { applyStyle, type StyleChoice, styleMenu } from "./styles.ts";
import { type TableAction, tableAction, tableMenu } from "./table-commands.ts";
import { cellAt } from "./tables.ts";

export interface BlockMenuItem {
  /** What blockMenuCommand runs, and the item's `data-action` on the page. */
  readonly id: string;
  /** Fixed label (chapter 7). */
  readonly label: string;
  /** For a kind, style or language: whether it is the current one; null for a plain command. */
  readonly checked: boolean | null;
}

export interface BlockMenuSection {
  readonly name: "Table" | "Code" | "Picture" | "List" | "Style" | "Box";
  readonly items: readonly BlockMenuItem[];
}

const TABLE_LABELS: Record<TableAction, string> = {
  rowAbove: "Insert row above",
  rowBelow: "Insert row below",
  deleteRow: "Delete row",
  columnLeft: "Insert column left",
  columnRight: "Insert column right",
  deleteColumn: "Delete column",
  deleteTable: "Delete table",
};
const TABLE_ACTIONS = Object.keys(TABLE_LABELS) as TableAction[];
const STYLE_CHOICES = new Set(["normal", "1", "2", "3", "4", "5", "NOTE", "TIP", "IMPORTANT"])
  .add("CAUTION").add("WARNING");

/** REQ-139: the sections for the cursor; none where the browser keeps its own menu. */
export function blockMenu(state: EditorState): BlockMenuSection[] {
  const sections: BlockMenuSection[] = [];
  const add = (name: BlockMenuSection["name"], items: BlockMenuItem[]) => {
    if (items.length > 0) sections.push({ name, items });
  };
  const command = (id: string, label: string): BlockMenuItem => ({ id, label, checked: null });

  const table = cellAt(state) === null ? null : tableMenu(state);
  if (table !== null) {
    add("Table", TABLE_ACTIONS.filter((a) => table[a]).map((a) => command(a, TABLE_LABELS[a])));
  }
  const code = codeMenu(state);
  if (code !== null) {
    add("Code", [
      ...code.languages.map((l) => ({
        id: `lang:${l.value}`,
        label: l.label,
        checked: l.value === code.current,
      })),
      command("nolang", "No language"),
      command("deleteCode", "Delete code block"),
    ]);
  }
  if (pictureFields(state) !== null) {
    add("Picture", [
      command("editPicture", "Edit picture…"),
      command("removePicture", "Remove picture"),
    ]);
  }
  if (isItem(state.selection.$from.parent) && state.selection.$from.depth === 1) {
    add("List", [
      { id: "bulleted", label: "Bulleted list", checked: listActive(state, "bulleted") },
      { id: "numbered", label: "Numbered list", checked: listActive(state, "numbered") },
      ...(changes(state, indentItem) ? [command("indent", "Indent")] : []),
      command("outdent", "Outdent"),
    ]);
  } else {
    // Locked in a table cell and in code (REQ-057).
    const style = styleMenu(state);
    if (style.enabled) {
      add(
        "Style",
        style.options.filter((o) => o.shown && (o.enabled || o.value === style.current)).map((
          o,
        ) => ({
          id: `style:${o.value}`,
          label: o.label,
          checked: o.value === style.current,
        })),
      );
    }
  }
  const box = boxMenu(state);
  if (box !== null) {
    add("Box", [
      ...BOX_CHOICES.map((choice) => ({
        id: `box:${choice}`,
        label: choiceName(choice),
        checked: choice === box.current,
      })),
      command("removeBox", "Remove box"),
    ]);
  }
  return sections;
}

/**
 * REQ-139: the command behind an item; null for an unknown item and for *Edit picture…*, whose
 * dialog the page opens. *Remove box* asks first on the page when the box has a name (M-35).
 */
export function blockMenuCommand(id: string): Command | null {
  if ((TABLE_ACTIONS as string[]).includes(id)) return tableAction(id as TableAction);
  if (id.startsWith("lang:")) {
    const language = id.slice(5);
    return CODE_LANGUAGES.some((l) => l.value === language) ? setCodeLanguage(language) : null;
  }
  if (id.startsWith("style:")) {
    const value = id.slice(6);
    if (!STYLE_CHOICES.has(value)) return null;
    const choice = (/^\d$/.test(value) ? Number(value) : value) as StyleChoice;
    return (state, dispatch) => {
      const tr = applyStyle(state, choice);
      if (tr === null) return false;
      dispatch?.(tr);
      return true;
    };
  }
  if (id.startsWith("box:")) {
    const choice = id.slice(4) as BoxChoice;
    return BOX_CHOICES.includes(choice) ? changeBoxKind(choice) : null;
  }
  switch (id) {
    case "nolang":
      return setCodeLanguage(null);
    case "deleteCode":
      return deleteCode;
    case "removePicture":
      return removePicture;
    case "bulleted":
    case "numbered":
      return toggleList(id);
    case "indent":
      return indentItem;
    case "outdent":
      return outdentItem;
    case "removeBox":
      return removeBox;
    default:
      return null;
  }
}

/** A block image goes as a whole (REQ-107); an inline one like any other atom. */
const removePicture: Command = (state, dispatch) => {
  if (pictureFields(state) === null) return false;
  if (deletePicture(state, dispatch)) return true;
  dispatch?.(state.tr.deleteSelection().scrollIntoView());
  return true;
};

const choiceName = (choice: BoxChoice) =>
  choice === "sidebar" || choice === "example"
    ? boxName(choice, null)
    : boxName("admonition", choice);

/** Whether a command that swallows its key also changes the document. */
function changes(state: EditorState, command: Command): boolean {
  let changed = false;
  command(state, () => changed = true);
  return changed;
}
