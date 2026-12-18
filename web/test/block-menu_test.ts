// REQ-139 (#98): the context menu of the block at the cursor, behind the Session with the editor's
// own ProseMirror state (service level, no DOM).
import { assert, assertEquals } from "@std/assert";
import { NodeSelection } from "prosemirror-state";
import { blockMenu, blockMenuCommand } from "../src/block-menu.ts";
import { openedInEditor } from "./editor-harness.ts";

type Writer = Awaited<ReturnType<typeof openedInEditor>>;

/** The menu as section names with item labels; a checked item gets a leading "✓ ". */
const shown = (w: Writer) =>
  blockMenu(w.state).map((s) => ({
    name: s.name,
    items: s.items.map((i) => (i.checked === true ? "✓ " : "") + i.label),
  }));

const run = (w: Writer, id: string) => {
  const command = blockMenuCommand(id);
  assert(command !== null, id);
  assert(command(w.state, w.dispatch), id);
};

const DOC = "= Guide\n\nIntro.\n\n* one\n* two\n\n[NOTE]\n====\nInside.\n====\n\n" +
  "[source,python]\n----\nprint(1)\n----\n\n|===\n|A |B\n\n|1 |2\n|===\n\n" +
  "image::logo.png[Logo]\n\n++++\nraw\n++++\n";

Deno.test("REQ-139: a paragraph's menu offers its styles, the current one checked", async () => {
  const w = await openedInEditor(DOC);
  w.at("Intro.");
  const [style, ...rest] = shown(w);
  assertEquals(rest, []);
  assertEquals(style.name, "Style");
  // After the document title only level 1 is allowed (BR-18): the menu leaves out the rest.
  assertEquals(style.items.slice(0, 3), ["✓ Normal text", "Heading 1", "Note"]);
  assert(style.items.includes("Warning"), style.items.join());
  run(w, "style:1");
  assertEquals(shown(w)[0].items.slice(0, 2), ["Normal text", "✓ Heading 1"]);
});

Deno.test("REQ-139: a list item's menu offers the list kinds, indent and outdent", async () => {
  const w = await openedInEditor(DOC);
  w.at("two");
  assertEquals(shown(w).map((s) => s.name), ["List"]);
  assertEquals(shown(w)[0].items, ["✓ Bulleted list", "Numbered list", "Indent", "Outdent"]);
  // The first item cannot go deeper than the item before it.
  w.at("one");
  assertEquals(shown(w)[0].items, ["✓ Bulleted list", "Numbered list", "Outdent"]);
  w.at("two");
  run(w, "indent");
  assertEquals(await w.save(), DOC.replace("* two", "** two"));
});

Deno.test("REQ-139: inside a box, the box section follows the block's own", async () => {
  const w = await openedInEditor(DOC);
  w.at("Inside.");
  const sections = shown(w);
  assertEquals(sections.map((s) => s.name), ["Style", "Box"]);
  assertEquals(sections[1].items, [
    "Sidebar",
    "Example",
    "✓ Note",
    "Tip",
    "Important",
    "Caution",
    "Warning",
    "Remove box",
  ]);
  run(w, "box:TIP");
  assertEquals(await w.save(), DOC.replace("[NOTE]\n====", "[TIP]\n===="));
});

Deno.test("REQ-139: a code block's menu offers its languages and deleting it", async () => {
  const w = await openedInEditor(DOC);
  w.at("print(1)");
  const [code, ...rest] = shown(w);
  assertEquals(rest, []);
  assertEquals(code.name, "Code");
  assertEquals(code.items.filter((i) => i.startsWith("✓ ")), ["✓ Python"]);
  assertEquals(code.items.slice(-2), ["No language", "Delete code block"]);
  run(w, "nolang");
  assertEquals(await w.save(), DOC.replace("[source,python]\n", "[source]\n"));
});

Deno.test("REQ-139: a table cell's menu offers what the Table menu offers there", async () => {
  const w = await openedInEditor(DOC);
  w.at("A");
  assertEquals(shown(w), [{
    name: "Table",
    items: [
      "Insert row below",
      "Insert column left",
      "Insert column right",
      "Delete column",
      "Delete table",
    ],
  }]);
  w.at("2");
  run(w, "rowBelow");
  assertEquals(await w.save(), DOC.replace("|1 |2\n", "|1 |2\n| |\n"));
});

Deno.test("REQ-139: a selected picture's menu offers editing and removing it", async () => {
  const w = await openedInEditor(DOC);
  let at = -1;
  w.state.doc.descendants((node, pos) => {
    if (node.type.name === "image") at = pos;
  });
  w.select(NodeSelection.create(w.state.doc, at));
  assertEquals(shown(w), [{ name: "Picture", items: ["Edit picture…", "Remove picture"] }]);
  assertEquals(blockMenuCommand("editPicture"), null, "the dialog is the page's to open");
  run(w, "removePicture");
  // Without a selected picture, Remove picture leaves the text alone.
  w.selectText("Intro.");
  assertEquals(blockMenuCommand("removePicture")!(w.state, w.dispatch), false);
  assertEquals(await w.save(), DOC.replace("image::logo.png[Logo]\n\n", ""));
});

Deno.test("REQ-139: a read-only block gets no menu", async () => {
  const w = await openedInEditor(DOC);
  let at = -1;
  w.state.doc.descendants((node, pos) => {
    if (node.type.name === "readonly") at = pos;
  });
  w.select(NodeSelection.create(w.state.doc, at));
  assertEquals(blockMenu(w.state), []);
});

Deno.test("REQ-139: an unknown item runs nothing", () => {
  assertEquals(blockMenuCommand("style:7"), null);
  assertEquals(blockMenuCommand("box:nothing"), null);
  assertEquals(blockMenuCommand("nonsense"), null);
});
