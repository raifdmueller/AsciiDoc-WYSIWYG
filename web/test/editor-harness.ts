// Service-level harness (no DOM): a Session behind the editor's own ProseMirror state and plugins.
// Keys, typing, paste and the gap cursor run as the browser would trigger them.
import { assert } from "@std/assert";
import { GapCursor } from "prosemirror-gapcursor";
import { redo, undo } from "prosemirror-history";
import { EditorState, type Selection, TextSelection, type Transaction } from "prosemirror-state";
import { editingPlugins, gapAllowed } from "../src/editing.ts";
import { editorSequence, toProseMirror } from "../src/editor-view.ts";
import type { MessageId } from "../src/messages.ts";
import { Session } from "../src/session.ts";
import { FakeStore } from "./fake-store.ts";

/** A writer at the editor: what the browser would do, through the editor's plugins. */
export async function openedInEditor(source: string) {
  const store = new FakeStore();
  store.files.set("index.adoc", source);
  const session = new Session(store);
  const view = await session.start("tok", "index.adoc");
  assert(view.kind === "document");
  const hints: MessageId[] = [];
  let state = EditorState.create({
    doc: toProseMirror(view.blocks),
    plugins: editingPlugins({ onHint: (h) => hints.push(h), nextKey: view.blocks.length }),
  });
  // As mountEditor: the Session takes the change over or refuses it (M-19).
  const dispatch = (tr: Transaction) => {
    const next = state.apply(tr);
    if (next.doc !== state.doc && !session.edit(editorSequence(next.doc)).accepted) {
      hints.push("M-19");
      return;
    }
    state = next;
  };
  const fakeView = () =>
    ({
      state,
      dispatch,
      editable: true,
      endOfTextblock: (dir: string) => {
        const { $from, empty } = state.selection;
        return empty &&
          (dir === "backward"
            ? $from.parentOffset === 0
            : $from.parentOffset === $from.parent.content.size);
      },
    }) as never;
  const pos = (text: string, offset = 0) => {
    let found = -1;
    state.doc.descendants((n, p) => {
      if (n.isText && found < 0 && n.text!.includes(text)) {
        found = p + n.text!.indexOf(text) + offset;
      }
    });
    assert(found >= 0, text);
    return found;
  };
  const prop = <T>(name: string, call: (f: T) => unknown) => {
    for (const plugin of state.plugins) {
      const f = (plugin.props as Record<string, unknown>)[name] as T | undefined;
      if (f !== undefined && call(f)) return true;
    }
    return false;
  };
  const w = {
    store,
    session,
    hints,
    get state() {
      return state;
    },
    pos,
    select: (selection: Selection) => dispatch(state.tr.setSelection(selection)),
    at: (text: string, offset = 0) => w.select(TextSelection.create(state.doc, pos(text, offset))),
    between: (from: string, to: string) =>
      w.select(TextSelection.create(state.doc, pos(from), pos(to))),
    /** A key: the editor's own handling, else what the browser does natively (one character). */
    press: (key: string) => {
      const event = {
        key,
        keyCode: 0,
        shiftKey: false,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
      };
      const run = (f: (v: never, e: KeyboardEvent) => boolean) =>
        f(fakeView(), event as KeyboardEvent);
      if (prop("handleKeyDown", run)) return;
      const { from, empty } = state.selection;
      if (key === "Backspace" && empty) dispatch(state.tr.delete(from - 1, from));
      else if (key === "Delete" && empty) dispatch(state.tr.delete(from, from + 1));
      else throw new Error(`no native action for ${key}`);
    },
    /** Typing: the browser's key press, then ProseMirror's text input. */
    type: (text: string) => {
      const press = { charCode: text.charCodeAt(0), preventDefault() {} } as KeyboardEvent;
      if (
        prop<(v: never, e: KeyboardEvent) => boolean>("handleKeyPress", (f) => f(fakeView(), press))
      ) {
        return;
      }
      const { from, to } = state.selection;
      const input = (f: (v: never, a: number, b: number, t: string) => boolean) =>
        f(fakeView(), from, to, text);
      if (!prop("handleTextInput", input)) dispatch(state.tr.insertText(text));
    },
    paste: (text: string) => {
      const event = { preventDefault() {}, clipboardData: { getData: () => text } };
      const handled = state.plugins.some((p) =>
        p.props.handleDOMEvents?.paste?.call(p, fakeView(), event as never)
      );
      assert(handled);
    },
    undo: () => undo(state, dispatch),
    redo: () => redo(state, dispatch),
    texts: () => {
      const t: string[] = [];
      state.doc.forEach((n) => n.type.name === "paragraph" && t.push(n.textContent));
      return t;
    },
    async save() {
      const outcome = await session.save();
      assert(outcome?.ok === true, JSON.stringify(outcome));
      assert(outcome.kept === true);
      return store.saves[store.saves.length - 1].content;
    },
    /** Where the writer clicks between blocks `before` and `before + 1` (top-level indices). */
    gap: (before: number) => {
      let p = 0;
      for (let i = 0; i <= before; i++) p += state.doc.child(i).nodeSize;
      w.select(new GapCursor(state.doc.resolve(p)));
    },
    gapAt: (index: number) => {
      let p = 0;
      for (let i = 0; i < index; i++) p += state.doc.child(i).nodeSize;
      return gapAllowed(state.doc, p);
    },
  };
  return w;
}
