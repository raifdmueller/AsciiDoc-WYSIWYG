// UC-10 steps 3 to 6 and 2c, edit-code.feature (#71): Insert > Code and the code menu behind the
// Session, with the editor's own ProseMirror state and plugins (service level, no DOM).
import { assert, assertEquals, assertFalse } from "@std/assert";
import { CODE_LANGUAGES } from "../src/code-commands.ts";
import { toolbarState } from "../src/toolbar.ts";
import { openedInEditor } from "./editor-harness.ts";

const DOC = 'Intro.\n\n[source,bash]\n----\n./gradlew build\necho  "two  spaces"\n----\n\nOutro.\n';

Deno.test("edit-code.feature: Changing the language rewrites only the style line", async () => {
  const w = await openedInEditor(DOC);
  w.at("./gradlew build");
  assertEquals(w.codeMenu(), { current: "bash", languages: CODE_LANGUAGES });
  w.chooseLanguage("powershell");
  assertEquals(w.codeMenu()?.current, "powershell");
  assertEquals(await w.save(), DOC.replace("[source,bash]", "[source,powershell]"));
});

Deno.test("VR-22: the code menu offers the fixed list of languages", () => {
  assertEquals(CODE_LANGUAGES.map((l) => l.value), [
    "bash",
    "java",
    "javascript",
    "json",
    "kotlin",
    "groovy",
    "python",
    "powershell",
    "shell",
    "sql",
    "typescript",
    "xml",
    "yaml",
    "asciidoc",
    "plantuml",
  ]);
  assertEquals(CODE_LANGUAGES.find((l) => l.value === "powershell")?.label, "PowerShell");
});

Deno.test("VR-22: a kept language that is not on the list is the current one", async () => {
  const w = await openedInEditor("[source,rust]\n----\nfn main() {}\n----\n");
  w.at("fn main");
  assertEquals(w.codeMenu()?.current, "rust");
  w.chooseLanguage("java");
  assertEquals(await w.save(), "[source,java]\n----\nfn main() {}\n----\n");
});

Deno.test("REQ-115: No language keeps the style and drops only the language", async () => {
  const w = await openedInEditor(DOC);
  w.at("./gradlew build");
  w.chooseLanguage(null);
  assertEquals(w.codeMenu()?.current, null);
  assertEquals(await w.save(), DOC.replace("[source,bash]", "[source]"));
});

Deno.test("BR-40: a language on a listing block makes it a source block", async () => {
  const doc = "[listing]\n----\nx = 1\n----\n";
  const w = await openedInEditor(doc);
  w.at("x = 1");
  w.chooseLanguage("python");
  assertEquals(await w.save(), "[source,python]\n----\nx = 1\n----\n");
});

Deno.test("edit-code.feature: A literal block offers no language", async () => {
  const w = await openedInEditor("....\nplain text\n....\n");
  w.at("plain text");
  assertEquals(w.codeMenu(), { current: null, languages: [] });
  const { setCodeLanguage } = await import("../src/code-commands.ts");
  assertFalse(setCodeLanguage("bash")(w.state));
  assert(setCodeLanguage(null)(w.state) === false, "no language is already current");
});

Deno.test("REQ-115: choosing the current language changes nothing", async () => {
  const w = await openedInEditor(DOC);
  w.at("./gradlew build");
  const { setCodeLanguage } = await import("../src/code-commands.ts");
  assertFalse(setCodeLanguage("bash")(w.state));
});

Deno.test("REQ-115: Insert > Code at a gap cursor puts the block there", async () => {
  const w = await openedInEditor("Intro.\n\n----\nx\n----\n");
  w.gap(1);
  w.insertCode();
  w.type("y");
  assertEquals(w.blocks(), ["paragraph:Intro.", "code:x", "code:y"]);
});

Deno.test("edit-code.feature: Insert a code block", async () => {
  const w = await openedInEditor(DOC);
  w.at("Intro.");
  w.insertCode();
  w.type("make");
  assertEquals(w.blocks().slice(0, 2), ["paragraph:Intro.", "code:make"]);
  const saved = await w.save();
  assert(saved.startsWith("Intro.\n\n----\nmake\n----\n"), saved);
  assertEquals(saved, DOC.replace("Intro.\n", "Intro.\n\n----\nmake\n----\n"));
});

Deno.test("BR-28: a saved new code block is a kept block at the next save", async () => {
  const w = await openedInEditor(DOC);
  w.at("Intro.");
  w.insertCode();
  w.type("make");
  const keys: unknown[] = [];
  w.state.doc.forEach((n) => keys.push(n.attrs.blockId));
  assertEquals(new Set(keys).size, keys.length);
  assertFalse(keys.includes(null));
  const first = await w.save();
  w.chooseLanguage("bash");
  w.press("Enter");
  w.type("make test");
  assertEquals(
    await w.save(),
    first.replace("----\nmake\n", "[source,bash]\n----\nmake\nmake test\n"),
  );
});

Deno.test("REQ-115: Insert > Code goes after a heading, an item, code, and in a box", async () => {
  const doc = "== Setup\n\n* one\n* two\n\n----\nx\n----\n\n====\nInside.\n====\n";
  const w = await openedInEditor(doc);
  for (const at of ["Setup", "one", "x", "Inside."]) {
    w.at(at);
    w.insertCode();
    w.type(`after ${at}`);
  }
  assertEquals(w.blocks(), [
    "heading1:Setup",
    "code:after Setup",
    "item1:one",
    "code:after one",
    "item1:two",
    "code:x",
    "code:after x",
    "fence:open:Example",
    "paragraph:Inside.",
    "code:after Inside.",
    "fence:close:Example",
  ]);
});

Deno.test("REQ-115: an empty inserted code block is written with its delimiters", async () => {
  const w = await openedInEditor(DOC);
  w.at("Outro.");
  w.insertCode();
  assertEquals(await w.save(), `${DOC}\n----\n----\n`);
});

Deno.test("REQ-115, UC-10 2c: Delete code block removes the block with its metadata", async () => {
  const w = await openedInEditor(DOC);
  w.at("./gradlew build");
  w.deleteCode();
  assertEquals(w.blocks(), ["paragraph:Intro.", "paragraph:Outro."]);
  assertEquals(w.codeMenu(), null);
  w.type("x");
  assertEquals(await w.save(), "Intro.x\n\nOutro.\n");
});

Deno.test("REQ-135: each code command is one undo step", async () => {
  const w = await openedInEditor(DOC);
  w.at("./gradlew build");
  w.chooseLanguage("java");
  w.undo();
  assertEquals(w.codeMenu()?.current, "bash");
  w.deleteCode();
  w.undo();
  assertEquals(w.blocks().length, 3);
  w.at("Intro.");
  w.insertCode();
  w.undo();
  assertEquals(w.blocks().length, 3);
  assertEquals(w.blocks(), [
    "paragraph:Intro.",
    './gradlew build\necho  "two  spaces"'.replace(/^/, "code:"),
    "paragraph:Outro.",
  ]);
});

Deno.test("REQ-077: the code menu needs code at the cursor; Insert offers code after text", async () => {
  const w = await openedInEditor("= Title\n\n== Setup\n\n----\nx\n----\n");
  w.at("Setup");
  let t = toolbarState(w.state, false);
  assert(t.insert.enabled);
  assertFalse(t.code.enabled);
  w.at("x");
  t = toolbarState(w.state, false);
  assert(t.code.enabled && t.insert.enabled);
  assertFalse(toolbarState(w.state, true).code.enabled);
  assertFalse(toolbarState(w.state, true).insert.enabled);
});
