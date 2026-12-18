// UC-07, edit-box.feature (C-15): admonition paragraphs behind the Session with the editor's own
// ProseMirror state, plugins and style menu (service level, no DOM).
import { assertEquals } from "@std/assert";
import { openedInEditor } from "./editor-harness.ts";

const DOC = "Intro.\n\n== Section\n\nNOTE: Short note.\n";

Deno.test("edit-box.feature: An admonition paragraph shows as a box and its text is editable", async () => {
  const w = await openedInEditor(DOC);
  assertEquals(w.blocks().includes("admonition:Short note."), true);
  w.at("Short note.", 10);
  w.type(" here");
  assertEquals(await w.save(), "Intro.\n\n== Section\n\nNOTE: Short note here.\n");
});

Deno.test("edit-box.feature: An admonition paragraph changes its label", async () => {
  const w = await openedInEditor(DOC);
  w.at("Short note.", 3);
  assertEquals(w.menu().current, "NOTE");
  w.chooseStyle("IMPORTANT");
  assertEquals(await w.save(), "Intro.\n\n== Section\n\nIMPORTANT: Short note.\n");
});

Deno.test("edit-box.feature: A paragraph becomes a note and back", async () => {
  const w = await openedInEditor(DOC);
  w.at("Intro.", 2);
  w.chooseStyle("NOTE");
  assertEquals(w.blocks()[0], "admonition:Intro.");
  assertEquals(w.session.isDirty, true);
  w.chooseStyle("normal");
  assertEquals(w.session.isDirty, false);
});

Deno.test("REQ-095: the style menu offers the five kinds for paragraphs and notes only", async () => {
  const w = await openedInEditor(DOC);
  const kinds = () =>
    w.menu().options.filter((o) => o.enabled && typeof o.value === "string").map((o) => o.value);
  w.at("Intro.", 1);
  assertEquals(kinds(), ["NOTE", "TIP", "IMPORTANT", "CAUTION", "WARNING"]);
  w.at("Short note.", 1);
  assertEquals(kinds(), ["normal", "TIP", "IMPORTANT", "CAUTION", "WARNING"]);
  w.at("Section", 1);
  assertEquals(kinds(), ["normal"]);
});

Deno.test("REQ-095: a kind change is one undo step", async () => {
  const w = await openedInEditor(DOC);
  w.at("Short note.", 3);
  w.chooseStyle("WARNING");
  w.undo();
  assertEquals(w.session.isDirty, false);
  assertEquals(w.menu().current, "NOTE");
});

Deno.test("REQ-095: Enter in a note keeps the first part a note and writes the rest as a paragraph", async () => {
  const w = await openedInEditor(DOC);
  w.at("Short note.", 5);
  w.press("Enter");
  assertEquals(await w.save(), "Intro.\n\n== Section\n\nNOTE: Short\n\nnote.\n");
});
