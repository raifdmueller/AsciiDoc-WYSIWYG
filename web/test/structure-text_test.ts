// UC-03, structure-text.feature behind the Session with the editor's own ProseMirror state and
// plugins (service level, no DOM): keys, paste and the gap cursor as the browser would trigger them.
import Asciidoctor from "@asciidoctor/core";
import { assert, assertEquals } from "@std/assert";
import { GapCursor } from "prosemirror-gapcursor";
import { NodeSelection, TextSelection } from "prosemirror-state";
import type { DecorationSet } from "prosemirror-view";
import {
  breaksSectionSequence,
  EMPTY_PLACEHOLDER,
  headingsWithMetadataKept,
} from "../src/editing.ts";
import { headingInBox } from "../src/boxes.ts";
import { applyStyle } from "../src/styles.ts";
import { toolbarState } from "../src/toolbar.ts";
import { REDRAWN } from "../src/editor-view.ts";
import { corpusFiles, corpusRoots } from "./corpus.ts";
import { openedInEditor } from "./editor-harness.ts";

const INDEX =
  "= Title\n\nFirst paragraph\ngoes on here.\n\n----\ncode\n----\n\nSecond paragraph.\n";

const opened = (source = INDEX) => openedInEditor(source);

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
  assertEquals(
    w.session.openDocument!.plan.regions.flat().map((i) => "runs" in i ? i.runs : null),
    [[]],
  );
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

// #32: headings through the editor's style menu, keys and guard.

/** Enabled options of the style menu, by value. */
// The heading choices only; the admonition kinds of R2 (C-15) are tested in edit-admonition_test.ts.
const headingChoice = (o: { value: unknown }) =>
  o.value === "normal" || typeof o.value === "number";
const offered = (w: Awaited<ReturnType<typeof openedInEditor>>) =>
  w.menu().options.filter((o) => o.enabled && headingChoice(o)).map((o) => o.value);

Deno.test("structure-text.feature: A paragraph becomes a heading", async () => {
  const w = await opened();
  w.at("Second paragraph.", 3);
  assertEquals(offered(w), [1]);
  w.chooseStyle(1);
  assertEquals((await w.save()).endsWith("\n\n== Second paragraph.\n"), true);
});

Deno.test("structure-text.feature: A heading becomes a paragraph again", async () => {
  const w = await opened();
  w.at("Second paragraph.", 3);
  w.chooseStyle(1);
  assertEquals(w.menu().current, 1);
  w.chooseStyle("normal");
  assertEquals(w.session.isDirty, false);
});

const SECTIONS = "= Title\n\n== Getting started\n\nSee <<_getting_started>>.\n";

/** Replaces the whole text of the block holding `text` with `typed`, as typing would. */
function retype(w: Awaited<ReturnType<typeof openedInEditor>>, text: string, typed: string) {
  const from = w.pos(text);
  w.select(TextSelection.create(w.state.doc, from, from + text.length));
  w.type(typed);
}

Deno.test("structure-text.feature: Changing a heading's text keeps its old ID", async () => {
  const w = await opened(SECTIONS);
  retype(w, "Getting started", "First steps");
  const saved = await w.save();
  assertEquals(
    saved,
    "= Title\n\n[[_getting_started]]\n== First steps\n\nSee <<_getting_started>>.\n",
  );
  const html = Asciidoctor().convert(saved, { safe: "safe" }) as string;
  assert(html.includes('<a href="#_getting_started">First steps</a>'), html);
});

Deno.test("structure-text.feature: A heading with an explicit ID gets no anchor line", async () => {
  const w = await opened("[[start]]\n== Getting started\n");
  retype(w, "Getting started", "First steps");
  assertEquals(await w.save(), "[[start]]\n== First steps\n");
});

Deno.test("structure-text.feature: The document title stays read-only", async () => {
  const w = await opened();
  w.select(NodeSelection.create(w.state.doc, 0));
  assertEquals(w.menu().enabled, false);
  assertEquals(toolbarState(w.state, false).style.enabled, false);
  w.type("x");
  assertEquals(w.hints, ["M-05"]);
});

Deno.test("structure-text.feature: Enter at the start of a heading keeps the heading", async () => {
  const w = await opened();
  w.at("Second paragraph.", 3);
  w.chooseStyle(1);
  w.at("Second paragraph.", 0);
  w.press("Enter");
  assertEquals(w.blocks().slice(-2), ["paragraph:", "heading1:Second paragraph."]);
});

Deno.test("REQ-048: Enter in a heading makes the text after the cursor a paragraph", async () => {
  const w = await opened(SECTIONS);
  w.at("Getting started", 7);
  w.press("Enter");
  assertEquals(w.blocks().slice(1, 3), ["heading1:Getting", "paragraph:started"]);
});

Deno.test("structure-text.feature: A paragraph of two lines becomes a heading of one line", async () => {
  const w = await opened();
  w.at("First paragraph", 2);
  w.chooseStyle(1);
  assert((await w.save()).includes("\n== First paragraph goes on here.\n"));
});

const LEVELS = "= Title\n\n== One\n\n=== Two\n";

Deno.test("structure-text.feature: Normal text is not offered when the next heading would skip a level", async () => {
  const w = await opened(LEVELS);
  w.at("One", 1);
  assertEquals(w.menu().current, 1);
  // Heading 2 would skip a level itself; Normal text would leave "Two" skipping one.
  assertEquals(offered(w), []);
  const normal = w.menu().options.find((o) => o.value === "normal")!;
  assertEquals(normal.enabled, false);
});

Deno.test("structure-text.feature: A join that would make the next heading skip a level is refused", async () => {
  const w = await opened("= Title\n\nIntro.\n\n== One\n\n=== Two\n");
  const before = w.state.doc;
  w.at("One", 0);
  w.press("Backspace");
  assert(w.state.doc.eq(before));
  assertEquals(w.hints, ["M-05"]);
});

Deno.test("structure-text.feature: Heading metadata stays with its heading", async () => {
  const w = await opened("Intro.\n\n[.lead]\n// keep this\n== Getting started\n");
  retype(w, "Getting started", "First steps");
  assertEquals(
    await w.save(),
    "Intro.\n\n[.lead]\n// keep this\n[[_getting_started]]\n== First steps\n",
  );
  w.at("First steps", 0);
  w.press("Backspace");
  assertEquals(w.hints, ["M-05"]);
  const from = w.pos("First steps");
  w.select(TextSelection.create(w.state.doc, from, from + "First steps".length));
  w.press("Delete");
  assertEquals(w.hints, ["M-05", "M-05"]);
  assertEquals(w.blocks().at(-1), "heading1:First steps");
});

Deno.test("structure-text.feature: An emptied heading is not saved", async () => {
  const w = await opened();
  w.at("Second paragraph.", 3);
  w.chooseStyle(1);
  await w.save();
  const from = w.pos("Second paragraph.");
  w.select(TextSelection.create(w.state.doc, from, from + "Second paragraph.".length));
  w.press("Delete");
  assert(!(await w.save()).includes("== "));
});

Deno.test("BR-24, Fagan C-02: emptying a heading that a deeper heading follows is refused", async () => {
  const w = await opened("= T\n\n== Head\n\n=== Sub\n\ntext\n");
  const from = w.pos("Head");
  w.select(TextSelection.create(w.state.doc, from, from + "Head".length));
  w.press("Delete");
  assertEquals(w.hints, ["M-05"]);
  assertEquals(w.blocks().slice(1, 3), ["heading1:Head", "heading2:Sub"]);
});

Deno.test("structure-text.feature: A heading with closing markers stays read-only", async () => {
  const w = await opened("= Title\n\n== Closed ==\n");
  assertEquals(w.blocks(), ["title:Title", "fixedHeading1:Closed =="]);
  w.select(NodeSelection.create(w.state.doc, w.state.doc.child(0).nodeSize));
  w.type("x");
  assertEquals(w.hints, ["M-05"]);
});

Deno.test("structure-text.feature: A heading with an anchor line can change level but not become text", async () => {
  const w = await opened("= Title\n\n== One\n\n[[_old]]\n== Two\n");
  w.at("Two", 1);
  assertEquals(offered(w), [2]);
  w.chooseStyle(2);
  assertEquals(await w.save(), "= Title\n\n== One\n\n[[_old]]\n=== Two\n");
});

Deno.test("structure-text.feature: A heading whose ID cannot be derived is read-only", async () => {
  const w = await opened("= Title\n:v: 1.0\n\n== Release {v}\n");
  assertEquals(w.blocks().at(-1), "fixedHeading1:Release {v}");
  w.select(NodeSelection.create(w.state.doc, w.state.doc.child(0).nodeSize));
  w.type("x");
  assertEquals(w.hints, ["M-05"]);
});

Deno.test("BR-24: no level offered that skips one, for the heading or the one after it", async () => {
  const w = await opened("= Title\n\nIntro.\n\n== One\n\nText.\n\n=== Two\n");
  w.at("Intro.", 1);
  assertEquals(offered(w), [1]);
  w.at("Text.", 1);
  assertEquals(offered(w), [1, 2]);
  w.at("Two", 1);
  assertEquals(offered(w), ["normal", 1]);
});

Deno.test("REQ-052: lines pasted into a heading are joined with spaces", async () => {
  const w = await opened("= Title\n\n== Getting started\n\nText.\n");
  w.at("Getting started", 7);
  w.paste("now\nand\n\nthen ");
  assertEquals(w.blocks(), [
    "title:Title",
    "heading1:Gettingnow and  then  started",
    "paragraph:Text.",
  ]);
});

Deno.test("BR-29: after a save, a heading with a new anchor line can no longer become text", async () => {
  const w = await opened("= Title\n\n== Getting started\n\nText.\n");
  w.select(
    TextSelection.create(w.state.doc, w.pos("Getting started"), w.pos("Getting started", 15)),
  );
  w.type("First steps");
  w.at("First steps", 1);
  assert(offered(w).includes("normal"));
  assertEquals(await w.save(), "= Title\n\n[[_getting_started]]\n== First steps\n\nText.\n");
  w.at("First steps", 1);
  assertEquals(offered(w), []);
  assertEquals(w.blocks(), ["title:Title", "heading1:First steps", "paragraph:Text."]);
});

const shownLevels = (w: Awaited<ReturnType<typeof openedInEditor>>) =>
  w.menu().options.filter((o) => o.shown && headingChoice(o)).map((o) => o.value);

Deno.test("REQ-055: Heading 4 and 5 are shown only as the current style", async () => {
  const w = await opened("= T\n\n== A\n\n=== B\n\n==== C\n\n===== D\n\nText.\n");
  w.at("Text.", 1);
  assertEquals(shownLevels(w), ["normal", 1, 2, 3]);
  w.at("D", 1);
  assertEquals(shownLevels(w), ["normal", 1, 2, 3, 4]);
  assertEquals(w.menu().current, 4);
});

Deno.test("REQ-057: the style menu is disabled for a heading with other metadata and across blocks", async () => {
  const w = await opened("= T\n\n[.role]\n== Role\n\nOne.\n\nTwo.\n");
  w.at("Role", 1);
  assertEquals(w.menu().enabled, false);
  assertEquals(offered(w), []);
  w.select(TextSelection.create(w.state.doc, w.pos("One."), w.pos("Two.", 2)));
  assertEquals(w.menu().enabled, false);
  assertEquals(offered(w), []);
});

Deno.test("BR-29: a heading with an anchor line keeps its style when its level changes", async () => {
  const w = await opened("= T\n\n== One\n\n[[x]]\n== Two\n");
  w.at("Two", 1);
  assertEquals(offered(w), [2]);
  w.chooseStyle(2);
  assertEquals(offered(w), [1]);
});

Deno.test("REQ-055: the style menu offers no level outside 1 to 5", async () => {
  const w = await opened();
  w.at("Second paragraph.", 1);
  assertEquals(applyStyle(w.state, 0), null);
  assertEquals(applyStyle(w.state, 6), null);
});

Deno.test("BR-24: a level that skipped before the edit does not block other edits", async () => {
  const w = await opened("= T\n\nIntro.\n\n== A\n\n==== Deep\n");
  w.at("Intro.", 1);
  assertEquals(offered(w), [1]);
  w.chooseStyle(1);
  assertEquals(w.blocks(), ["title:T", "heading1:Intro.", "heading1:A", "heading3:Deep"]);
});

Deno.test("REQ-057: no transaction changes the level of a heading with other metadata", async () => {
  const w = await opened("= T\n\n== One\n\n[.role]\n== Role\n");
  const pos = w.pos("Role") - 1;
  const node = w.state.doc.resolve(pos + 1).parent;
  const tr = w.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, level: 2 });
  assertEquals(headingsWithMetadataKept(w.state.doc, tr.doc), false);
});

Deno.test("REQ-082, QS-16: a text block drawn after the first rendering is always laid out", async () => {
  const w = await opened();
  w.at("Second paragraph.", 3);
  w.chooseStyle(1);
  const heading = w.state.selection.$from.parent;
  const [, attrs] = heading.type.spec.toDOM!(heading) as [string, Record<string, string>];
  assertEquals(attrs.class.split(" "), ["editable", REDRAWN]);
});

Deno.test("BR-29: after a save with an empty paragraph, the heading after it gets its new style", async () => {
  const w = await opened("= Title\n\nText.\n\n== Getting started\n");
  w.at("Text.", 5);
  w.press("Enter");
  w.select(
    TextSelection.create(w.state.doc, w.pos("Getting started"), w.pos("Getting started", 15)),
  );
  w.type("First steps");
  await w.save();
  w.at("First steps", 1);
  assertEquals(offered(w), []);
});

Deno.test("BR-18, BR-24, BR-32: the style menu offers exactly what the transaction guard lets through", async () => {
  const { roots } = await corpusRoots();
  let checked = 0;
  const differ: string[] = [];
  for await (const { name, source } of corpusFiles(roots)) {
    if (!/^={2,6} /m.test(source)) continue;
    const w = await opened(source);
    w.state.doc.forEach((node, pos) => {
      if (node.type.name !== "paragraph" && node.type.name !== "heading") return;
      if (node.attrs.style === "none") return;
      w.select(TextSelection.create(w.state.doc, pos + 1));
      for (const choice of ["normal", 1, 2, 3, 4, 5] as const) {
        const { nodes } = w.state.schema;
        const tr = choice === "normal"
          ? w.state.tr.setNodeMarkup(pos, nodes.paragraph, { blockId: node.attrs.blockId })
          : w.state.tr.setNodeMarkup(pos, nodes.heading, { ...node.attrs, level: choice });
        const guard = headingsWithMetadataKept(w.state.doc, tr.doc) &&
          !breaksSectionSequence(w.state.doc, tr.doc) &&
          !headingInBox(tr.doc, 0, tr.doc.childCount);
        checked++;
        if ((applyStyle(w.state, choice) !== null) !== guard) {
          differ.push(`${name} ${node.textContent.slice(0, 30)} -> ${choice}: guard ${guard}`);
        }
      }
    });
  }
  assertEquals(differ.slice(0, 10), []);
  assert(checked > 10000, `${checked}`);
});

Deno.test("structure-text.feature: A later heading of the same title keeps its ID", async () => {
  const w = await opened("= T\n\n== Output\n\nOne.\n\n== Output\n\nSee <<_output_2>>.\n");
  w.at("Output", 1);
  w.chooseStyle("normal");
  const written = await w.save();
  assertEquals(
    written,
    "= T\n\nOutput\n\nOne.\n\n[[_output_2]]\n== Output\n\nSee <<_output_2>>.\n",
  );
  const html = Asciidoctor().convert(written) as string;
  assert(html.includes('<a href="#_output_2">Output</a>'), html);
});

Deno.test("structure-text.feature: A new heading that would take a later heading's ID is refused", async () => {
  const w = await opened("= T\n\nOutput\n\n== Output\n");
  w.at("Output", 1);
  w.chooseStyle(1);
  assertEquals(w.hints.at(-1), "M-19");
  assertEquals(w.blocks(), ["title:T", "paragraph:Output", "heading1:Output"]);
});
