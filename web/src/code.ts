/**
 * Code blocks in the editor (UC-10, REQ-114): inside a code block the keys work as in a plain
 * text field. Enter starts a new line and Tab inserts four spaces; Esc and then Tab leave the
 * editor (UC-10 2b). Backspace and Delete at the edges change nothing, so text never moves between
 * code and the blocks around it. The transaction guard (editing.ts) enforces the rest (BR-40).
 */
import { keymap } from "prosemirror-keymap";
import { type Command, Plugin, PluginKey } from "prosemirror-state";
import { inCode } from "./editor-nodes.ts";

/** REQ-114: what Tab inserts in code. */
export const CODE_TAB = "    ";

/** REQ-114: `text` at the cursor, in place of the selection. */
const insert = (text: string): Command => (state, dispatch) => {
  if (!inCode(state)) return false;
  dispatch?.(state.tr.insertText(text).scrollIntoView());
  return true;
};

/** Backspace at the start or Delete at the end of a code block: nothing happens. */
const atEdge = (direction: "backward" | "forward"): Command => (state) => {
  const { empty, $from } = state.selection;
  if (!empty || !inCode(state)) return false;
  return $from.parentOffset === (direction === "backward" ? 0 : $from.parent.content.size);
};

/** UC-10 2b: whether Esc came last, so that Tab leaves the editor. */
const escape = new PluginKey<boolean>("codeEscape");

/** REQ-114, UC-10 2b: the keys in code. Goes before the editor's other key bindings. */
export function codeKeys(): Plugin[] {
  const newline = insert("\n");
  const backward = atEdge("backward");
  const forward = atEdge("forward");
  return [
    new Plugin({
      key: escape,
      state: { init: () => false, apply: (tr, escaped) => tr.getMeta(escape) ?? escaped },
      props: {
        handleKeyDown(view, event) {
          const escaped = escape.getState(view.state)!;
          const now = event.key === "Escape";
          if (now !== escaped) view.dispatch(view.state.tr.setMeta(escape, now));
          if (event.key !== "Tab" || event.shiftKey || event.ctrlKey || event.altKey) return false;
          if (escaped) return false;
          return insert(CODE_TAB)(view.state, view.dispatch);
        },
      },
    }),
    keymap({
      "Enter": newline,
      "Shift-Enter": newline,
      "Mod-Enter": newline,
      "Backspace": backward,
      "Mod-Backspace": backward,
      "Shift-Backspace": backward,
      "Delete": forward,
      "Mod-Delete": forward,
    }),
  ];
}
