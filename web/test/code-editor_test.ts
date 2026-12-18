// UC-10, edit-code.feature (#71): a code block in the editor behind the Session, with the editor's
// own ProseMirror state and plugins (service level, no DOM).
import { assert, assertEquals, assertFalse } from "@std/assert";
import { TextSelection } from "prosemirror-state";
import { toolbarState } from "../src/toolbar.ts";
import { toViewBlocks } from "../src/view-model.ts";
import { fixedBlocksKept } from "../src/editing.ts";
import { classify } from "../src/model/classifier.ts";
import { openedInEditor } from "./editor-harness.ts";

const DOC = 'Intro.\n\n[source,bash]\n----\n./gradlew build\necho  "two  spaces"\n----\n\nOutro.\n';
const CODE = './gradlew build\necho  "two  spaces"';

/** The position of the code node and the node itself. */
function codeNode(w: Awaited<ReturnType<typeof openedInEditor>>) {
  let found: { pos: number; node: import("prosemirror-model").Node } | null = null;
  w.state.doc.forEach((node, pos) => {
    if (node.type.name === "code" && found === null) found = { pos, node };
  });
  assert(found !== null, "no code block");
  return found as { pos: number; node: import("prosemirror-model").Node };
}

Deno.test("edit-code.feature: A code block shows in monospace with its language", async () => {
  const view = toViewBlocks(DOC, classify(DOC));
  assertEquals(view[1], {
    type: "code",
    id: 1,
    language: "bash",
    literal: false,
    delimiter: "----",
    text: CODE,
  });
  const w = await openedInEditor(DOC);
  assertEquals(w.blocks(), ["paragraph:Intro.", `code:${CODE}`, "paragraph:Outro."]);
  assertEquals(codeNode(w).node.attrs.language, "bash");
});

Deno.test("REQ-051: a code block that touches the block before it is attached", () => {
  const source = "Intro.\n\n// note\n----\nx\n----\n";
  const view = toViewBlocks(source, classify(source));
  assertEquals(view.map((b) => b.type), ["paragraph", "hidden", "code"]);
  assertEquals(view[2].type === "code" && view[2].attached, true);
});

Deno.test("edit-code.feature: Code is written exactly as typed", async () => {
  const w = await openedInEditor(DOC);
  w.at("./gradlew build", "./gradlew build".length);
  w.type(" --info *.adoc");
  assertEquals(await w.save(), DOC.replace("./gradlew build", "./gradlew build --info *.adoc"));
});

Deno.test("edit-code.feature: Enter and Tab insert a line and spaces", async () => {
  const w = await openedInEditor(DOC);
  w.at("./gradlew build", "./gradlew build".length);
  w.press("Enter");
  w.press("Tab");
  w.type("--offline");
  assertEquals(
    await w.save(),
    DOC.replace("./gradlew build\n", "./gradlew build\n    --offline\n"),
  );
});

Deno.test("REQ-114: Shift+Enter and Ctrl+Enter also start a new line in code", async () => {
  const w = await openedInEditor(DOC);
  w.at("./gradlew build", 2);
  w.press("Shift+Enter");
  w.press("Ctrl+Enter");
  assertEquals(codeNode(w).node.textContent, `./\n\ngradlew build\necho  "two  spaces"`);
  assertEquals(w.hints, []);
});

Deno.test("UC-10 2b: Esc and then Tab leave the code to the browser, which moves the focus", async () => {
  const w = await openedInEditor(DOC);
  w.at("./gradlew build");
  w.press("Escape");
  w.press("Tab");
  assertEquals(codeNode(w).node.textContent, CODE);
  // The next Tab in code inserts spaces again.
  w.at("./gradlew build");
  w.press("Tab");
  assertEquals(codeNode(w).node.textContent, `    ${CODE}`);
});

Deno.test("edit-code.feature: Formatting is not offered in code", async () => {
  const w = await openedInEditor(DOC);
  w.at("./gradlew build", 3);
  const t = toolbarState(w.state, false);
  for (const id of ["bold", "italic", "monospace", "link", "bulleted", "numbered", "style"]) {
    assertFalse(t[id as keyof typeof t].enabled, id);
  }
  w.selectText("gradlew");
  w.press("Ctrl+b");
  w.press("Ctrl+k");
  assertEquals(w.dialog, null);
  assertEquals(codeNode(w).node.textContent, CODE);
  let marked = false;
  codeNode(w).node.forEach((n) => marked ||= n.marks.length > 0);
  assertFalse(marked);
});

Deno.test("edit-code.feature: A line that would end the block is refused", async () => {
  const w = await openedInEditor(DOC);
  w.at("./gradlew build", "./gradlew build".length);
  w.press("Enter");
  w.type("---");
  w.type("-");
  assertEquals(w.hints, ["M-23"]);
  assertEquals(codeNode(w).node.textContent, './gradlew build\n---\necho  "two  spaces"');
  // Trailing whitespace does not help, a space inside does.
  w.type("- ");
  assertEquals(w.hints, ["M-23", "M-23"]);
  w.type(" -");
  assertEquals(codeNode(w).node.textContent, './gradlew build\n--- -\necho  "two  spaces"');
});

Deno.test("REQ-116: a pasted line that would end the block is refused", async () => {
  const w = await openedInEditor(DOC);
  w.at("./gradlew build", "./gradlew build".length);
  w.paste("\n-----\n");
  assertEquals(w.hints, ["M-23"]);
  assertEquals(codeNode(w).node.textContent, CODE);
});

Deno.test("REQ-116: a literal block refuses its own delimiter, not that of a listing", async () => {
  const w = await openedInEditor("Intro.\n\n......\nplain\n......\n");
  w.at("plain", 5);
  w.paste("\n----\n.....");
  assertEquals(w.hints, []);
  w.paste("\n......");
  assertEquals(w.hints, ["M-23"]);
  assertEquals(codeNode(w).node.textContent, "plain\n----\n.....");
});

Deno.test("REQ-114: pasted text goes into code literally, with tabs and line breaks", async () => {
  const w = await openedInEditor(DOC);
  w.at("./gradlew build", "./gradlew build".length);
  w.paste("\r\n\tif x:\r\n\t\treturn  *y*\r\n");
  assertEquals(
    codeNode(w).node.textContent,
    './gradlew build\n\tif x:\n\t\treturn  *y*\n\necho  "two  spaces"',
  );
  assertEquals(w.blocks().length, 3);
  assertEquals(
    await w.save(),
    DOC.replace("./gradlew build\n", "./gradlew build\n\tif x:\n\t\treturn  *y*\n\n"),
  );
});

Deno.test("REQ-083: a paste over the limit is refused in code too", async () => {
  const w = await openedInEditor(DOC);
  w.at("./gradlew build");
  w.paste("x\n".repeat(5001));
  assertEquals(w.hints, ["M-21"]);
  assertEquals(codeNode(w).node.textContent, CODE);
});

Deno.test("UC-10: Backspace and Delete at the edges of code change nothing", async () => {
  const w = await openedInEditor(DOC);
  w.at("./gradlew build");
  w.press("Backspace");
  w.at('"two  spaces"', '"two  spaces"'.length);
  w.press("Delete");
  w.at("Outro.");
  w.press("Backspace");
  w.at("Intro.", 6);
  w.press("Delete");
  assertEquals(w.blocks(), ["paragraph:Intro.", `code:${CODE}`, "paragraph:Outro."]);
  assertEquals(w.hints, []);
  // Inside the code, they delete.
  w.at("./gradlew build", 1);
  w.press("Backspace");
  assertEquals(codeNode(w).node.textContent, CODE.slice(1));
});

Deno.test("BR-40: a selection from a paragraph into code is not deleted or typed over", async () => {
  const w = await openedInEditor(DOC);
  for (const [from, to] of [["tro.", "gradlew"], ["gradlew", "Outro"]]) {
    w.between(from, to);
    w.press("Backspace");
    w.type("x");
    assertEquals(w.blocks(), ["paragraph:Intro.", `code:${CODE}`, "paragraph:Outro."]);
  }
  assert(w.hints.length > 0 && w.hints.every((h) => h === "M-05"), w.hints.join());
});

Deno.test("BR-31: typing never removes a code block or changes its managed pieces", async () => {
  const w = await openedInEditor(DOC);
  const { pos, node } = codeNode(w);
  w.dispatch(w.state.tr.delete(pos, pos + node.nodeSize));
  w.dispatch(w.state.tr.setNodeAttribute(pos, "language", "java"));
  w.dispatch(w.state.tr.setNodeAttribute(pos, "delimiter", "-----"));
  // Paragraph text moved into the code block.
  w.dispatch(w.state.tr.delete(pos + node.nodeSize - 1, pos + node.nodeSize + 1));
  assertEquals(codeNode(w).node, node);
  assertEquals(w.blocks(), ["paragraph:Intro.", `code:${CODE}`, "paragraph:Outro."]);
});

Deno.test("UC-10 2c: deleted code leaves an empty code block, written with its delimiters", async () => {
  const w = await openedInEditor(DOC);
  w.select(
    TextSelection.create(
      w.state.doc,
      codeNode(w).pos + 1,
      codeNode(w).pos + codeNode(w).node.nodeSize - 1,
    ),
  );
  w.press("Delete");
  assertEquals(w.blocks(), ["paragraph:Intro.", "code:", "paragraph:Outro."]);
  assertEquals(await w.save(), DOC.replace(`${CODE}\n`, ""));
});

Deno.test("BR-28: undo and redo of code typing", async () => {
  const w = await openedInEditor(DOC);
  w.at("./gradlew build", "./gradlew build".length);
  w.type(" -q");
  w.undo();
  assertEquals(codeNode(w).node.textContent, CODE);
  w.redo();
  assertEquals(await w.save(), DOC.replace("./gradlew build", "./gradlew build -q"));
});

Deno.test("REQ-082: an unchanged code block keeps its sequence item", async () => {
  const w = await openedInEditor(DOC);
  const { editorSequence } = await import("../src/editor-view.ts");
  const first = editorSequence(w.state.doc)[1];
  w.at("Intro.", 6);
  w.type("!");
  assert(editorSequence(w.state.doc)[1] === first);
  assertEquals(first, { code: 1, language: "bash", literal: false, text: CODE });
});

Deno.test("REQ-094: Insert puts a code block into a new box", async () => {
  const w = await openedInEditor(DOC);
  w.at("./gradlew build");
  assert(w.insertOffered());
  w.insertBox("example");
  assertEquals(
    await w.save(),
    DOC.replace("[source,bash]", "====\n[source,bash]").replace(
      "----\n\nOutro",
      "----\n====\n\nOutro",
    ),
  );
});

Deno.test("BR-40: code keeps its key and managed pieces; its text may change", async () => {
  const w = await openedInEditor(DOC);
  const { pos, node } = codeNode(w);
  const before = w.state.doc;
  const typed = w.state.tr.insertText("x", pos + 1).doc;
  assert(fixedBlocksKept(before, typed));
  for (const [attr, value] of [["language", "java"], ["literal", true], ["delimiter", "-----"]]) {
    const changed = w.state.tr.setNodeAttribute(pos, attr as string, value).doc;
    assertFalse(fixedBlocksKept(before, changed), attr as string);
    assert(fixedBlocksKept(before, changed, true), attr as string);
  }
  assertFalse(fixedBlocksKept(before, w.state.tr.delete(pos, pos + node.nodeSize).doc));
});

Deno.test("REQ-051: a click before a code block that touches a hidden block puts the cursor into the code", async () => {
  const w = await openedInEditor("Intro.\n\n// note\n----\nx\n----\n");
  w.gap(0);
  assert(w.state.selection instanceof TextSelection);
  w.type("y");
  assertEquals(codeNode(w).node.textContent, "yx");
});
