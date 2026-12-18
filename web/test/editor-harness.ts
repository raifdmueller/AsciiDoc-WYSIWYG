// Service-level harness (no DOM): a Session behind the editor's own ProseMirror state and plugins.
// Keys, typing, paste and the gap cursor run as the browser would trigger them.
import { assert, assertEquals } from "@std/assert";
import { GapCursor } from "prosemirror-gapcursor";
import { redo, undo } from "prosemirror-history";
import { EditorState, type Selection, TextSelection, type Transaction } from "prosemirror-state";
import { editingPlugins, gapAllowed } from "../src/editing.ts";
import { headingStyles, settleChange, toProseMirror } from "../src/editor-view.ts";
import { applyLink, type LinkContext, removeLink, startLink } from "../src/link.ts";
import { applyPicture, type PictureFields, pictureFields } from "../src/picture-dialog.ts";
import type { MessageId } from "../src/messages.ts";
import { applyStyle, type StyleChoice, styleMenu } from "../src/styles.ts";
import { Session } from "../src/session.ts";
import { type ControlId, runControl } from "../src/toolbar.ts";
import { FakeStore } from "./fake-store.ts";
import { boxName } from "../src/messages.ts";
import {
  type BoxChoice,
  boxMenu,
  changeBoxKind,
  insertBox,
  insertRange,
  removeBox,
} from "../src/box-commands.ts";
import type { ViewBlock } from "../src/view-model.ts";
import { codeMenu, deleteCode, insertCode, setCodeLanguage } from "../src/code-commands.ts";
import { insertTable, type TableAction, tableAction, tableMenu } from "../src/table-commands.ts";

/** A writer at the editor: what the browser would do, through the editor's plugins. */
export async function openedInEditor(source: string) {
  const store = new FakeStore();
  store.files.set("index.adoc", source);
  const session = new Session(store);
  const view = await session.start("tok", "index.adoc");
  assert(view.kind === "document");
  const hints: MessageId[] = [];
  /** The link dialog, while it is open (REQ-059). */
  let dialog: LinkContext | null = null;
  /** The picture dialog, while it is open (REQ-104). */
  let picture: PictureFields | null = null;
  // As mountEditor: a new editor for these blocks.
  const created = (blocks: ViewBlock[]) =>
    EditorState.create({
      doc: toProseMirror(blocks),
      plugins: editingPlugins({
        onHint: (h) => hints.push(h),
        nextKey: blocks.length,
        // As main.ts: Ctrl+K and the Link control open the dialog.
        onLink: () => {
          dialog = startLink(state, dispatch);
        },
        // As editor-app.ts: Enter or a double-click on a picture opens the picture dialog.
        onPicture: () => {
          picture = pictureFields(state);
        },
      }),
    });
  let state = created(view.blocks);
  // As mountEditor: the Session takes the change over or refuses it (M-19); read-only text drops it.
  const dispatch = (tr: Transaction) => {
    const settled = settleChange(
      state,
      state.apply(tr),
      () => !session.isReadOnly,
      (sequence) => session.edit(sequence).accepted,
    );
    if (settled.hint !== null) hints.push(settled.hint);
    state = settled.state;
  };
  const fakeView = () =>
    ({
      state,
      dispatch,
      editable: true,
      // As a browser: up and down by line, every other direction by character.
      endOfTextblock: (dir: string) => {
        const { $from, empty } = state.selection;
        const text = $from.parent.textBetween(0, $from.parent.content.size, "\n", "x");
        if (dir === "up") return empty && !text.slice(0, $from.parentOffset).includes("\n");
        if (dir === "down") return empty && !text.slice($from.parentOffset).includes("\n");
        return empty &&
          (dir === "backward" || dir === "left"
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
    /** A transaction as the browser would dispatch it, through the guard and the Session. */
    dispatch,
    select: (selection: Selection) => dispatch(state.tr.setSelection(selection)),
    at: (text: string, offset = 0) => w.select(TextSelection.create(state.doc, pos(text, offset))),
    between: (from: string, to: string) =>
      w.select(TextSelection.create(state.doc, pos(from), pos(to))),
    /** Selects from the start of the text `from` to the end of the text `to`. */
    selectText: (from: string, to = from) =>
      w.select(TextSelection.create(state.doc, pos(from), pos(to, to.length))),
    /** A key: the editor's own handling, else what the browser does natively (one character). */
    /** A key such as "Enter" or "Ctrl+b". */
    press: (keys: string) => {
      if (w.handles(keys)) return;
      const parts = keys.split("+");
      const key = parts[parts.length - 1];
      const { from, empty } = state.selection;
      if ((key === "Backspace" || key === "Delete") && !empty) {
        dispatch(state.tr.deleteSelection());
      } else if (key === "Backspace") dispatch(state.tr.delete(from - 1, from));
      else if (key === "Delete") dispatch(state.tr.delete(from, from + 1));
      // The browser moves the focus or does nothing; the document stays.
      else if (key === "Tab" || key === "Escape" || parts.includes("Ctrl")) return;
      else throw new Error(`no native action for ${key}`);
    },
    /** Whether the editor's own handling takes the key, as `press` would run it. */
    handles: (keys: string) => {
      const parts = keys.split("+");
      const event = {
        key: parts[parts.length - 1],
        keyCode: 0,
        shiftKey: parts.includes("Shift"),
        altKey: false,
        ctrlKey: parts.includes("Ctrl"),
        metaKey: false,
      };
      const run = (f: (v: never, e: KeyboardEvent) => boolean) =>
        f(fakeView(), event as KeyboardEvent);
      return prop("handleKeyDown", run);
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
    get dialog() {
      return dialog;
    },
    /** The writer confirms the link dialog: the message it shows, or null when it closes. */
    confirmLink: (address: string, text?: string) => {
      assert(dialog !== null, "the link dialog is not open");
      const outcome = applyLink(state, address, text);
      if ("error" in outcome) return outcome.error;
      dispatch(outcome.tr);
      dialog = null;
      return null;
    },
    get picture() {
      return picture;
    },
    /** A double-click on the selected picture (REQ-104). */
    openPicture: () => {
      picture = pictureFields(state);
    },
    /** The writer confirms the picture dialog: the message that keeps it open, or null. */
    confirmPicture: (description: string, title: string | null) => {
      assert(picture !== null, "the picture dialog is not open");
      const outcome = applyPicture(state, description, title);
      if ("error" in outcome) return outcome.error;
      dispatch(outcome.tr);
      if (outcome.hint !== undefined) hints.push(outcome.hint);
      picture = null;
      return null;
    },
    removeLink: () => {
      assert(dialog?.kind === "edit", "no link to remove");
      dispatch(removeLink(state));
      dialog = null;
    },
    /** A toolbar control, as main.ts runs it. */
    control: (id: ControlId) => runControl(id, state, dispatch),
    /** The style menu (REQ-055): what it offers, and the writer's choice. */
    menu: () => styleMenu(state),
    chooseStyle: (choice: StyleChoice) => {
      const tr = applyStyle(state, choice);
      assert(tr !== null, `style ${choice} is not offered`);
      dispatch(tr);
    },
    /** REQ-094: whether the Insert menu offers box kinds here. */
    insertOffered: () => insertRange(state) !== null,
    /** REQ-094: Insert > a box kind. */
    insertBox: (choice: BoxChoice) => assert(insertBox(choice)(state, dispatch), "not offered"),
    /** REQ-095, REQ-096: the box menu of the box at the cursor. */
    boxMenu: () => boxMenu(state),
    chooseBox: (choice: BoxChoice) => assert(changeBoxKind(choice)(state, dispatch), "not offered"),
    /** REQ-096: Remove box, after the confirmation main.ts asks for (M-35). */
    removeBox: () => assert(removeBox(state, dispatch), "no box here"),
    /** REQ-115: Insert > Code. */
    insertCode: () => assert(insertCode(state, dispatch), "Code is not offered"),
    /** REQ-115: the code menu of the block at the cursor. */
    codeMenu: () => codeMenu(state),
    chooseLanguage: (language: string | null) =>
      assert(setCodeLanguage(language)(state, dispatch), `${language} is not offered`),
    deleteCode: () => assert(deleteCode(state, dispatch), "no code block here"),
    /** REQ-100: the Table menu at the cursor, and the writer's choice. */
    tableMenu: () => tableMenu(state),
    tableAction: (action: TableAction) =>
      assert(tableAction(action)(state, dispatch), `${action} is not offered`),
    /** REQ-101: Insert > Table. */
    insertTable: () => assert(insertTable(state, dispatch), "Table is not offered"),
    /** The top-level blocks as kind and text, hidden ones left out. */
    blocks: () => {
      const out: string[] = [];
      state.doc.forEach((n) => {
        if (n.type.name === "hidden") return;
        if (n.type.name === "fence") {
          const title = n.attrs.side === "open" && n.attrs.title !== null
            ? `:${n.attrs.title}`
            : "";
          out.push(`fence:${n.attrs.side}:${boxName(n.attrs.box, n.attrs.label)}${title}`);
          return;
        }
        const level = n.attrs.level === undefined ? "" : n.attrs.level;
        out.push(
          `${n.type.name}${level}:${
            n.isAtom ? n.attrs.text ?? n.attrs.source ?? n.attrs.target : n.textContent
          }`,
        );
      });
      return out;
    },
    undo: () => undo(state, dispatch),
    redo: () => redo(state, dispatch),
    texts: () => {
      const t: string[] = [];
      state.doc.forEach((n) => n.type.name === "paragraph" && t.push(n.textContent));
      return t;
    },
    /**
     * Saves; BR-28: the editor keeps its blocks, unless `editor` is "redrawn": the saved blocks
     * were read anew, as main.ts shows them in a new editor.
     */
    async save(editor: "kept" | "redrawn" = "kept") {
      const outcome = await session.save();
      assert(outcome?.ok === true, JSON.stringify(outcome));
      assertEquals(outcome.kept === true, editor === "kept");
      if (outcome.kept === true) {
        // As main.ts: the headings take the styles of the saved blocks.
        const styles = headingStyles(state, outcome.blocks);
        if (styles !== null) dispatch(styles);
      } else state = created(outcome.blocks);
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
