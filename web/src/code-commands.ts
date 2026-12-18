/**
 * Code commands (UC-10 steps 3 to 6, 2c, #71): *Insert* > *Code* adds an empty listing block after
 * the cursor's block, the code menu sets the language of the block at the cursor or deletes the
 * block (REQ-115). Each command is one transaction, and so one undo step. Only these commands
 * add, change or remove code blocks (BR-31, BR-40): the transaction guard lets them pass with
 * `STRUCTURE_COMMAND` set.
 */
import type { Node as PMNode } from "prosemirror-model";
import { type Command, type EditorState, Selection, TextSelection } from "prosemirror-state";
import { GapCursor } from "prosemirror-gapcursor";
import { inCode, isCode, isText, STRUCTURE_COMMAND } from "./editor-nodes.ts";
import { NEW_CODE_DELIMITER } from "./model/code-writer.ts";

export interface CodeLanguage {
  /** As written in the style line. */
  value: string;
  /** As the menu shows it. */
  label: string;
}

/** VR-22: the languages the code menu offers. */
export const CODE_LANGUAGES: readonly CodeLanguage[] = [
  { value: "bash", label: "Bash" },
  { value: "java", label: "Java" },
  { value: "javascript", label: "JavaScript" },
  { value: "json", label: "JSON" },
  { value: "kotlin", label: "Kotlin" },
  { value: "groovy", label: "Groovy" },
  { value: "python", label: "Python" },
  { value: "powershell", label: "PowerShell" },
  { value: "shell", label: "Shell" },
  { value: "sql", label: "SQL" },
  { value: "typescript", label: "TypeScript" },
  { value: "xml", label: "XML" },
  { value: "yaml", label: "YAML" },
  { value: "asciidoc", label: "AsciiDoc" },
  { value: "plantuml", label: "PlantUML" },
];

/** The code block at the cursor with its position; null elsewhere. */
function codeAtCursor(state: EditorState): { node: PMNode; pos: number } | null {
  if (!inCode(state)) return null;
  const { $from } = state.selection;
  return { node: $from.parent, pos: $from.before() };
}

/**
 * REQ-115: where *Insert* > *Code* puts the new block: after the block that holds the end of the
 * selection, if that is text or code, or at a gap cursor; null elsewhere.
 */
export function codeInsertPos(state: EditorState): number | null {
  const sel = state.selection;
  if (sel instanceof GapCursor) return sel.from;
  if (!(sel instanceof TextSelection)) return null;
  const block = sel.$to.parent;
  return isText(block) || isCode(block) ? sel.$to.after() : null;
}

/** REQ-115: *Insert* > *Code*: an empty listing block without language, the cursor in it. */
export const insertCode: Command = (state, dispatch) => {
  const at = codeInsertPos(state);
  if (at === null) return false;
  if (dispatch) {
    const node = state.schema.nodes.code.create({ delimiter: NEW_CODE_DELIMITER });
    const tr = state.tr.insert(at, node);
    tr.setSelection(TextSelection.create(tr.doc, at + 1));
    dispatch(tr.setMeta(STRUCTURE_COMMAND, true).scrollIntoView());
  }
  return true;
};

export interface CodeMenu {
  /** The language of the block at the cursor; null for none. */
  current: string | null;
  /** The languages offered: none for a literal block (REQ-115). */
  languages: readonly CodeLanguage[];
}

/** REQ-115, VR-22: the code menu for the block at the cursor; null outside code. */
export function codeMenu(state: EditorState): CodeMenu | null {
  const code = codeAtCursor(state);
  if (code === null) return null;
  const { language, literal } = code.node.attrs;
  return { current: language, languages: literal ? [] : CODE_LANGUAGES };
}

/**
 * REQ-115, BR-40: the block at the cursor gets `language`, or none for null; a literal block takes
 * none. The writer rewrites only the style line.
 */
export function setCodeLanguage(language: string | null): Command {
  return (state, dispatch) => {
    const code = codeAtCursor(state);
    if (code === null || code.node.attrs.language === language) return false;
    if (code.node.attrs.literal && language !== null) return false;
    dispatch?.(
      state.tr.setNodeAttribute(code.pos, "language", language).setMeta(
        STRUCTURE_COMMAND,
        true,
      ),
    );
    return true;
  };
}

/** REQ-115, UC-10 2c: *Delete code block* removes the block at the cursor with its metadata. */
export const deleteCode: Command = (state, dispatch) => {
  const code = codeAtCursor(state);
  if (code === null) return false;
  if (dispatch) {
    const tr = state.tr.delete(code.pos, code.pos + code.node.nodeSize);
    const $at = tr.doc.resolve(Math.min(code.pos, tr.doc.content.size));
    tr.setSelection(Selection.near($at, -1));
    dispatch(tr.setMeta(STRUCTURE_COMMAND, true).scrollIntoView());
  }
  return true;
};
