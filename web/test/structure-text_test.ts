// UC-03, structure-text.feature behind the Session with the editor's own ProseMirror state and
// plugins (service level, no DOM): keys, paste and the gap cursor as the browser would trigger them.
import { assert, assertEquals } from "@std/assert";
import { GapCursor } from "prosemirror-gapcursor";
import { redo, undo } from "prosemirror-history";
import { EditorState, type Selection, TextSelection, type Transaction } from "prosemirror-state";
import type { DecorationSet } from "prosemirror-view";
import { editingPlugins, EMPTY_PLACEHOLDER, gapAllowed } from "../src/editing.ts";
import { editorSequence, toProseMirror } from "../src/editor-view.ts";
import type { MessageId } from "../src/messages.ts";
import { Session } from "../src/session.ts";
import { FakeStore } from "./fake-store.ts";

const INDEX =
  "= Title\n\nFirst paragraph\ngoes on here.\n\n----\ncode\n----\n\nSecond paragraph.\n";

/** A writer at the editor: what the browser would do, through the editor's plugins. */
async function opened(source = INDEX) {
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

Deno.test("structure-text.feature: Enter splits a paragraph and the diff stays local", async () => {
  const w = await opened();
  w.at("First paragraph", 15);
  w.press("Enter");
  assertEquals(
    await w.save(),
    "= Title\n\nFirst paragraph\n\ngoes on here.\n\n----\ncode\n----\n\nSecond paragraph.\n",
  );
});

Deno.test("structure-text.feature: Enter at the end of a paragraph creates an empty paragraph", async () => {
  const w = await opened();
  w.at("Second paragraph.", 17);
  w.press("Enter");
  assertEquals(w.texts(), ["First paragraph goes on here.", "Second paragraph.", ""]);
  const decorations = w.state.plugins
    .map((p) => p.props.decorations?.call(p, w.state) as DecorationSet | null | undefined)
    .flatMap((set) => set?.find() ?? []);
  const empty = decorations.find((d) => d.from === w.state.selection.$from.before());
  assertEquals(
    (empty as unknown as { type: { attrs: Record<string, string> } }).type
      .attrs["data-placeholder"],
    EMPTY_PLACEHOLDER,
  );
});

Deno.test("structure-text.feature: Backspace at the start of a paragraph joins it to the one before", async () => {
  const w = await opened();
  w.at("First paragraph", 15);
  w.press("Enter");
  assert(w.session.isDirty);
  w.at("goes on here.");
  w.press("Backspace");
  assertEquals(w.session.openDocument!.written, INDEX);
  assertEquals(w.session.isDirty, false);
});

Deno.test("structure-text.feature: Backspace after a read-only block changes nothing", async () => {
  const w = await opened();
  const before = w.state.doc;
  w.at("Second paragraph.");
  w.press("Backspace");
  assert(w.state.doc.eq(before));
  assertEquals(w.session.isDirty, false);
});

Deno.test("structure-text.feature: Edits that touch a read-only block are refused", async (t) => {
  const actions: [string, (w: Awaited<ReturnType<typeof opened>>) => void][] = [
    ['types "x"', (w) => w.type("x")],
    ["presses Delete", (w) => w.press("Delete")],
    ["presses Enter", (w) => w.press("Enter")],
    ['pastes "x"', (w) => w.paste("x")],
  ];
  for (const [name, act] of actions) {
    await t.step(name, async () => {
      const w = await opened();
      const before = w.state.doc;
      w.between("First", "Second");
      act(w);
      assert(w.state.doc.eq(before));
      assertEquals(w.hints, ["M-05"]);
      assertEquals(w.session.isDirty, false);
    });
  }
});

Deno.test("structure-text.feature: Typing between two read-only blocks creates a paragraph", async () => {
  const w = await opened("----\none\n----\n\n----\ntwo\n----\n");
  w.gap(0);
  w.type("Between.");
  assertEquals(await w.save(), "----\none\n----\n\nBetween.\n\n----\ntwo\n----\n");
});

Deno.test("structure-text.feature: A paragraph typed after a hidden block goes before the next shown block", async () => {
  const w = await opened("----\none\n----\n\n:product: Editor\n");
  // After the last block: the gap cursor at the end of the document.
  w.select(new GapCursor(w.state.doc.resolve(w.state.doc.content.size)));
  w.type("End.");
  assertEquals(await w.save(), "----\none\n----\n\n:product: Editor\n\nEnd.\n");
  // Between the code block and the hidden one, no gap cursor stands: it moves on.
  w.gap(0);
  assert(!(w.state.selection instanceof GapCursor));
});

Deno.test("structure-text.feature: No new paragraph between blocks that touch", async () => {
  const w = await opened(
    ". Add this line:\n+\n[source,asciidoc]\n----\ninclude::attributes.adoc[]\n----\n",
  );
  assertEquals(w.state.doc.childCount, 2);
  assertEquals(w.gapAt(1), false);
  assertEquals(w.gapAt(2), true);
});

Deno.test("structure-text.feature: Pasted lines become paragraphs and stay literal", async () => {
  const w = await opened();
  w.at("Second paragraph.", 17);
  w.paste("\n*one*\n\n== two");
  assert((await w.save()).endsWith("Second paragraph.\n\n++*one*++\n\n{empty}== two\n"));
});

Deno.test("structure-text.feature: Pasting lines in the middle of a paragraph", async () => {
  const w = await opened();
  w.at("Second", 6);
  w.paste(" one\ntwo");
  assertEquals(w.texts().slice(1), ["Second one", "two paragraph."]);
});

Deno.test("structure-text.feature: Pasting more than 5,000 lines is refused", async () => {
  const w = await opened();
  const before = w.state.doc;
  w.at("Second", 6);
  w.paste(Array.from({ length: 5001 }, (_, i) => `line ${i}`).join("\n"));
  assert(w.state.doc.eq(before));
  assertEquals(w.hints, ["M-21"]);
});

Deno.test("structure-text.feature: An empty paragraph is not saved", async () => {
  const w = await opened();
  w.at("Second paragraph.", 17);
  w.press("Enter");
  w.type("x");
  assert(w.session.isDirty);
  w.press("Backspace");
  assertEquals(w.texts().length, 3);
  assertEquals(w.session.isDirty, false);
});

Deno.test("structure-text.feature: Enter at the start of a paragraph inserts an empty paragraph before it", async () => {
  const w = await opened();
  w.at("Second paragraph.");
  w.press("Enter");
  assertEquals(w.texts(), ["First paragraph goes on here.", "", "Second paragraph."]);
  assertEquals(w.state.selection.$from.parent.type.name, "paragraph");
  assertEquals(w.state.selection.$from.parent.textContent, "Second paragraph.");
  assertEquals(w.session.isDirty, false);
});

Deno.test("structure-text.feature: Blocks separated by a hidden comment are not joined", async () => {
  const w = await opened("One.\n\n// a note for developers\n\nTwo.\n");
  const before = w.state.doc;
  w.at("Two.");
  w.press("Backspace");
  assert(w.state.doc.eq(before));
  w.between("One", "Two");
  w.type("x");
  assert(w.state.doc.eq(before));
  assertEquals(w.hints, ["M-05"]);
});

Deno.test("structure-text.feature: Undo and redo cover structure edits, also after a save", async () => {
  const w = await opened();
  w.at("First paragraph", 15);
  w.press("Enter");
  await w.save();
  assert(w.undo());
  assertEquals(w.texts(), ["First paragraph goes on here.", "Second paragraph."]);
  assertEquals(w.session.isDirty, true);
  assert(w.redo());
  assertEquals(w.session.isDirty, false);
});

Deno.test("structure-text.feature: Undo after a save changes only the lines the undo touches", async () => {
  const w = await opened();
  w.at("Second paragraph", 16);
  w.type(" changed");
  const changed = await w.save();
  assertEquals(changed, INDEX.replace("Second paragraph.", "Second paragraph changed."));
  assert(w.undo());
  assertEquals(await w.save(), INDEX);
});

Deno.test("BR-28: after a save, a split paragraph and a deleted one keep their places in the base", async () => {
  const w = await opened();
  w.at("First paragraph", 15);
  w.press("Enter");
  w.at("Second paragraph.", 17);
  w.press("Enter");
  w.type("Third.");
  await w.save();
  // The second save starts from the first: only the changed paragraph's line changes.
  w.at("Third.", 6);
  w.type(" More.");
  assertEquals(
    await w.save(),
    "= Title\n\nFirst paragraph\n\ngoes on here.\n\n----\ncode\n----\n\nSecond paragraph.\n\nThird. More.\n",
  );
  assertEquals(w.store.saves.length, 2);
});

Deno.test("BR-28: an empty paragraph is no block of the saved source", async () => {
  const w = await opened();
  w.at("Second paragraph.");
  w.press("Enter");
  w.at("First paragraph", 15);
  w.type(" one");
  await w.save();
  // Every written block is an anchor again: only the empty paragraph is left between anchors.
  assertEquals(w.session.openDocument!.plan.regions.flat().map((i) => i.runs), [[]]);
  w.at("Second paragraph.", 17);
  w.type(" Two");
  assertEquals(
    await w.save(),
    INDEX.replace("First paragraph\n", "First paragraph one\n").replace(
      "Second paragraph.",
      "Second paragraph. Two",
    ),
  );
});
