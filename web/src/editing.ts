/**
 * Editing rules of R0 (ADR-004): one transaction guard enforces what the writer may change,
 * whatever the input path (keyboard, paste, drop, IME). Only the text inside paragraphs may change.
 */
import { baseKeymap, chainCommands } from "prosemirror-commands";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import type { Node as PMNode } from "prosemirror-model";
import { type Command, type EditorState, Plugin, TextSelection } from "prosemirror-state";
import type { MessageId } from "./messages.ts";

export type HintSink = (hint: MessageId) => void;

export function editingPlugins(opts: { onHint: HintSink }): Plugin[] {
  const enter = refuseEnter(opts.onHint);
  const backward = chainCommands(deleteAtom("backward"), guardBoundaryKey("backward"));
  const forward = chainCommands(deleteAtom("forward"), guardBoundaryKey("forward"));
  const nothing: Command = () => true;
  return [
    history(),
    keymap({
      "Enter": enter,
      "Shift-Enter": enter,
      "Mod-Enter": enter,
      "Backspace": backward,
      "Mod-Backspace": backward,
      "Shift-Backspace": backward,
      "Delete": forward,
      "Mod-Delete": forward,
      // The browser's own formatting would bypass the model; formatting comes with #31.
      "Mod-b": nothing,
      "Mod-i": nothing,
      "Mod-u": nothing,
      "Mod-z": undo,
      "Mod-y": redo,
      "Shift-Mod-z": redo,
    }),
    keymap(baseKeymap),
    transactionGuard(opts.onHint),
    inputOutsideParagraph(opts.onHint),
    plainTextInput(),
  ];
}

/**
 * REQ-004: stops typing and deleting before the browser changes the DOM when the selection is
 * not inside one paragraph. Browsers apply typed text to the DOM first; a transaction rejected
 * afterwards would leave the typed text on screen.
 */
export function inputOutsideParagraph(onHint: HintSink): Plugin {
  const refuse = () => {
    onHint("M-05");
    return true;
  };
  return new Plugin({
    props: {
      handleKeyPress: (view) => !selectionInOneParagraph(view.state) && refuse(),
      handleDOMEvents: {
        beforeinput: (view, event) => {
          const type = (event as InputEvent).inputType;
          if (selectionInOneParagraph(view.state) || !/^(insert|delete)/.test(type)) return false;
          event.preventDefault();
          return refuse();
        },
      },
    },
  });
}

export function selectionInOneParagraph(state: EditorState): boolean {
  const sel = state.selection;
  return sel instanceof TextSelection && sel.$from.sameParent(sel.$to) &&
    sel.$from.parent.type.name === "paragraph";
}

/** REQ-004, BR-03: rejects every transaction that changes anything but paragraph text. */
export function transactionGuard(onHint: HintSink): Plugin {
  return new Plugin({
    filterTransaction(tr, state) {
      if (!tr.docChanged || onlyParagraphTextChanged(state.doc, tr.doc)) return true;
      onHint("M-05");
      return false;
    },
  });
}

function onlyParagraphTextChanged(before: PMNode, after: PMNode): boolean {
  if (before.childCount !== after.childCount) return false;
  for (let i = 0; i < before.childCount; i++) {
    const a = before.child(i);
    const b = after.child(i);
    if (a.type !== b.type || a.attrs.blockId !== b.attrs.blockId) return false;
    if (a.type.name !== "paragraph" && !a.eq(b)) return false;
  }
  return true;
}

/** REQ-005: Enter never splits a paragraph. */
export function refuseEnter(onHint: HintSink): Command {
  return () => {
    onHint("M-06");
    return true;
  };
}

/** REQ-061: Backspace directly after an inline atom and Delete directly before it remove it whole. */
export function deleteAtom(direction: "backward" | "forward"): Command {
  return (state, dispatch) => {
    const { empty, $from } = state.selection;
    if (!empty || $from.parent.type.name !== "paragraph") return false;
    const node = direction === "backward" ? $from.nodeBefore : $from.nodeAfter;
    if (node?.type.name !== "atom") return false;
    const from = direction === "backward" ? $from.pos - node.nodeSize : $from.pos;
    dispatch?.(state.tr.delete(from, from + node.nodeSize).scrollIntoView());
    return true;
  };
}

/** REQ-044: Backspace at the start and Delete at the end of a paragraph do nothing. */
export function guardBoundaryKey(direction: "backward" | "forward"): Command {
  return (state: EditorState) => {
    const { empty, $from } = state.selection;
    if (!empty || $from.parent.type.name !== "paragraph") return false;
    return direction === "backward"
      ? $from.parentOffset === 0
      : $from.parentOffset === $from.parent.content.size;
  };
}

/**
 * REQ-008, REQ-009: paste inserts plain text with line breaks as spaces; drops are ignored.
 * Handled at the DOM event, before ProseMirror would parse clipboard HTML (which may carry inline
 * styles that the CSP blocks).
 */
/**
 * REQ-008: pasted text as one line. Line and page breaks of any kind become a space; other control
 * characters are dropped, because a lone carriage return would change the line ending (BR-13).
 */
export function pastedText(raw: string): string {
  return raw
    .replace(/\s*[\r\n\v\f\u0085\u2028\u2029]+\s*/g, " ")
    // deno-lint-ignore no-control-regex
    .replace(/[\u0000-\u0008\u000e-\u001f\u007f]/g, "");
}

function plainTextInput(): Plugin {
  return new Plugin({
    props: {
      handleDOMEvents: {
        paste: (view, event) => {
          event.preventDefault();
          const text = pastedText(event.clipboardData?.getData("text/plain") ?? "");
          if (text !== "") view.dispatch(view.state.tr.insertText(text));
          return true;
        },
        drop: (_view, event) => {
          event.preventDefault();
          return true;
        },
      },
    },
  });
}
