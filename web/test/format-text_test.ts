// UC-04, BR-19 to BR-23, REQ-061, REQ-075: text edits around formatting and inline atoms, through
// the Session (fake store); the browser side is in e2e/format-text_test.ts.
import { assert, assertEquals } from "@std/assert";
import { TextSelection } from "prosemirror-state";
import type { MessageId } from "../src/messages.ts";
import type { Run } from "../src/model/inline.ts";
import { Session } from "../src/session.ts";
import { toolbarState } from "../src/toolbar.ts";
import type { ViewBlock } from "../src/view-model.ts";
import { openedInEditor } from "./editor-harness.ts";
import { FakeStore } from "./fake-store.ts";
import { htmlRuns } from "./html-runs.ts";
import { renderAlone } from "./oracle.ts";

const DOC = "Some *bold* words, see <<intro>> and\nhttps://example.com[the site].\n";

async function opened(source = DOC) {
  const store = new FakeStore();
  store.files.set("index.adoc", source);
  const session = new Session(store);
  const state = await session.start("tok", "index.adoc");
  assert(state.kind === "document");
  const paragraph = state.blocks.find((b) => b.type === "paragraph") as Extract<
    ViewBlock,
    { type: "paragraph" }
  >;
  return { store, session, paragraph };
}

/** The runs after replacing the text of the first run that has `from`. */
function replaced(runs: readonly Run[], from: string, to: string): Run[] {
  let done = false;
  return runs.map((r) => {
    if (done || !("text" in r) || !r.text.includes(from)) return r;
    done = true;
    return { text: r.text.replace(from, to), marks: r.marks };
  });
}

Deno.test("format-text.feature: Editing text next to formatting keeps the formatting's bytes (session)", async () => {
  const { store, session, paragraph } = await opened();
  const result = session.edit(
    new Map([[paragraph.id, replaced(paragraph.runs, "the site", "the site more")]]),
  );
  assertEquals(result, { accepted: true, dirty: true });
  await session.save();
  const [first, second] = store.saves[0].content.split("\n");
  assertEquals(first, "Some *bold* words, see <<intro>> and");
  assertEquals(second, "https://example.com[the site more].");
});

Deno.test("format-text.feature: Typed markup stays text (session)", async () => {
  const { store, session, paragraph } = await opened();
  const runs = [...paragraph.runs, { text: " *not bold*", marks: {} }];
  assertEquals(session.edit(new Map([[paragraph.id, runs]])).accepted, true);
  await session.save();
  const html = renderAlone(store.saves[0].content.trimEnd().split("\n"))!;
  const rendered = htmlRuns(html)!;
  assertEquals(rendered[rendered.length - 1], { text: ". *not bold*", marks: "" });
});

Deno.test("BR-23: deleting an inline atom deletes it whole", async () => {
  const { store, session, paragraph } = await opened();
  const runs = paragraph.runs.filter((r) => !("atom" in r));
  assertEquals(session.edit(new Map([[paragraph.id, runs]])).accepted, true);
  await session.save();
  assertEquals(store.saves[0].content.split("\n")[0], "Some *bold* words, see and");
});

Deno.test("BR-19: text typed inside a formatted span keeps the span's mark", async () => {
  const { store, session, paragraph } = await opened();
  const runs = replaced(paragraph.runs, "bold", "bolder");
  assertEquals(session.edit(new Map([[paragraph.id, runs]])).accepted, true);
  await session.save();
  assertEquals(store.saves[0].content.split("\n")[0], "Some *bolder* words, see <<intro>> and");
});

Deno.test("REQ-075: an edit that would not read back is refused and changes nothing", async () => {
  const { session, paragraph } = await opened("line one +\nline two\n");
  // Text glued to a hard line break: `+x` would no longer be a line break.
  const at = paragraph.runs.findIndex((r) => "atom" in r);
  const runs = [
    ...paragraph.runs.slice(0, at + 1),
    { text: "x", marks: {} },
    ...paragraph.runs.slice(at + 1),
  ];
  assertEquals(session.edit(new Map([[paragraph.id, runs]])), { accepted: false, dirty: false });
  assertEquals(session.openDocument!.plan.regions.flat(), []);
  assertEquals(session.openDocument!.written, "line one +\nline two\n");
});

Deno.test("REQ-075: the whole-document read-back refuses what each unit writes alone", async () => {
  const { session, paragraph } = await opened("line one +\nline two\n");
  // Every unit writes fine, but a word after `+` ends the hard line break: the paragraph would
  // read back as other text.
  const at = paragraph.runs.findIndex((r) => "atom" in r);
  const runs = [
    ...paragraph.runs.slice(0, at + 1),
    { text: " x", marks: {} },
    ...paragraph.runs.slice(at + 1),
  ];
  assertEquals(session.edit(new Map([[paragraph.id, runs]])), { accepted: false, dirty: false });
  assertEquals(session.openDocument!.written, "line one +\nline two\n");
});

Deno.test("REQ-075: a refused edit keeps the edits accepted before it", async () => {
  const { session, paragraph } = await opened("line one +\nline two\n");
  const first = replaced(paragraph.runs, "two", "three");
  assertEquals(session.edit(new Map([[paragraph.id, first]])).accepted, true);
  const at = first.findIndex((r) => "atom" in r);
  const glued = [...first.slice(0, at + 1), { text: "x", marks: {} }, ...first.slice(at + 1)];
  assertEquals(session.edit(new Map([[paragraph.id, glued]])), { accepted: false, dirty: true });
  assertEquals(session.openDocument!.written, "line one +\nline three\n");
});

Deno.test("REQ-081: a link is shown with its target, never as a navigable element (model)", async () => {
  const { paragraph } = await opened(
    "See link:javascript:alert(1)[this] and https://example.com[that].\n",
  );
  assertEquals(paragraph.runs.filter((r) => r.marks.link !== undefined), [
    { text: "this", marks: { link: "javascript:alert(1)" } },
    { text: "that", marks: { link: "https://example.com" } },
  ]);
});

// UC-04 through the editor's own state, plugins and link dialog (service level, no DOM).

/** The first line of a saved document. */
const lineOf = (content: string, n: number) => content.split("\n")[n];

async function inEditor() {
  const w = await openedInEditor(DOC);
  /** Selects `length` characters of `text`, starting `offset` characters into it. */
  const select = (text: string, offset = 0, length = text.length - offset) =>
    w.select(TextSelection.create(w.state.doc, w.pos(text, offset), w.pos(text, offset + length)));
  return { w, select };
}

Deno.test("format-text.feature: Making a word bold changes one line", async () => {
  const { w, select } = await inEditor();
  select("words");
  w.press("Ctrl+b");
  assertEquals(
    await w.save(),
    "Some *bold* *words*, see <<intro>> and\nhttps://example.com[the site].\n",
  );
});

Deno.test("format-text.feature: Bold inside a word uses the unconstrained form", async () => {
  const { w, select } = await inEditor();
  select("words,", 1, 3);
  w.press("Ctrl+b");
  assertEquals(lineOf(await w.save(), 0), "Some *bold* w**ord**s, see <<intro>> and");
});

Deno.test("format-text.feature: Removing formatting from a formatted word", async () => {
  const { w, select } = await inEditor();
  select("bold");
  w.press("Ctrl+b");
  assertEquals(lineOf(await w.save(), 0), "Some bold words, see <<intro>> and");
});

Deno.test("format-text.feature: Adding a link", async () => {
  const { w, select } = await inEditor();
  select("words");
  w.press("Ctrl+k");
  assertEquals(w.dialog?.kind, "new");
  assertEquals(w.confirmLink("https://docs.example.com/x"), null);
  assertEquals(w.dialog, null);
  assertEquals(
    lineOf(await w.save(), 0),
    "Some *bold* https://docs.example.com/x[words], see <<intro>> and",
  );
});

Deno.test("format-text.feature: Invalid link input keeps the dialog open", async (t) => {
  const examples: [string, string, MessageId][] = [
    ["ftp://example.com", "words", "M-15"],
    ["example.com", "words", "M-15"],
    ["https://example.com/{a}", "words", "M-15"],
    ["https://example.com/*x*/y", "words", "M-15"],
    ["https://example.com", "wo*rds", "M-16"],
  ];
  for (const [address, text, message] of examples) {
    await t.step(`${address} ${text}`, async () => {
      const { w } = await inEditor();
      const before = w.state.doc;
      w.at("and", 3);
      w.press("Ctrl+k");
      assertEquals(w.dialog, {
        kind: "new",
        from: w.pos("and", 3),
        to: w.pos("and", 3),
        text: null,
      });
      assertEquals(w.confirmLink(address, text), message);
      assert(w.dialog !== null, "the dialog stays open");
      assert(w.state.doc.eq(before));
      assertEquals(w.session.isDirty, false);
    });
  }
});

Deno.test("format-text.feature: Underscores in a new web address are percent-encoded", async () => {
  const { w, select } = await inEditor();
  select("words");
  w.press("Ctrl+k");
  assertEquals(w.confirmLink("https://example.com/_x_/y"), null);
  assertEquals(
    lineOf(await w.save(), 0),
    "Some *bold* https://example.com/%5Fx%5F/y[words], see <<intro>> and",
  );
});

Deno.test("format-text.feature: A link removes other formatting from its text", async () => {
  const { w } = await inEditor();
  w.select(TextSelection.create(w.state.doc, w.pos("bold"), w.pos("words", 5)));
  w.press("Ctrl+k");
  assertEquals(w.confirmLink("https://docs.example.com/x"), null);
  assertEquals(
    lineOf(await w.save(), 0),
    "Some https://docs.example.com/x[bold words], see <<intro>> and",
  );
});

Deno.test("format-text.feature: Link is disabled for a selection with an inline atom", async () => {
  const { w } = await inEditor();
  // "see ", then the atom, which counts one position.
  w.select(TextSelection.create(w.state.doc, w.pos("see"), w.pos("see", 5)));
  assertEquals(toolbarState(w.state, false).link.enabled, false);
  w.press("Ctrl+k");
  assertEquals(w.dialog, null);
});

Deno.test("format-text.feature: Formatting is disabled inside link text", async () => {
  const { w } = await inEditor();
  w.at("the site", 2);
  const controls = toolbarState(w.state, false);
  for (const id of ["bold", "italic", "monospace"] as const) {
    assertEquals(controls[id].enabled, false, id);
  }
  assertEquals(controls.link, { enabled: true, active: true });
  const before = w.state;
  w.press("Ctrl+b");
  assertEquals(w.state, before);
});

Deno.test("BR-22: a selection that reaches into link text cannot be formatted", async () => {
  const { w } = await inEditor();
  w.select(TextSelection.create(w.state.doc, w.pos("and"), w.pos("the site", 3)));
  assertEquals(toolbarState(w.state, false).bold.enabled, false);
  const before = w.state.doc;
  w.press("Ctrl+b");
  assert(w.state.doc.eq(before));
});

Deno.test("format-text.feature: Markup characters cannot be typed into link text", async () => {
  const { w } = await inEditor();
  const before = w.state.doc;
  w.at("the site", 3);
  w.type("*");
  assert(w.state.doc.eq(before));
  assertEquals(w.hints, ["M-16"]);
  // A space is no markup: link text may have several words.
  w.type(" ");
  assertEquals(w.texts()[0].endsWith("the  site."), true);
});

Deno.test("REQ-059: pasting markup into link text is refused with M-16", async () => {
  const { w } = await inEditor();
  const before = w.state.doc;
  w.at("the site", 3);
  w.paste("a_b");
  assert(w.state.doc.eq(before));
  assertEquals(w.hints, ["M-16"]);
});

Deno.test("format-text.feature: Removing a link keeps its text", async () => {
  const { w } = await inEditor();
  w.at("the site", 2);
  w.press("Ctrl+k");
  assertEquals(w.dialog?.kind, "edit");
  w.removeLink();
  assertEquals(lineOf(await w.save(), 1), "the site.");
});

Deno.test("REQ-059: the dialog of a link shows its address, and a new address replaces it", async () => {
  const { w } = await inEditor();
  w.at("the site", 0);
  w.press("Ctrl+k");
  assertEquals(w.dialog, {
    kind: "edit",
    from: w.pos("the site"),
    to: w.pos("the site", 8),
    target: "https://example.com",
    bare: false,
  });
  assertEquals(w.confirmLink("https://example.org/a~b"), null);
  assertEquals(lineOf(await w.save(), 1), "https://example.org/a%7Eb[the site].");
});

Deno.test("REQ-059: a link without a selection goes in at the cursor as a word of its own", async () => {
  const { w } = await inEditor();
  w.at("and", 3);
  w.press("Ctrl+k");
  assertEquals(w.confirmLink("https://example.com/n", "more"), null);
  assertEquals(w.texts()[0], "Some bold words, see  and more the site.");
  // The writer types on after the link, outside it.
  w.type("x");
  assertEquals(w.texts()[0], "Some bold words, see  and morex the site.");
  assertEquals(
    lineOf(await w.save(), 0),
    "Some *bold* words, see <<intro>> and https://example.com/n[more]{empty}x",
  );
});

Deno.test("format-text.feature: Bold around an inline atom", async () => {
  const { w } = await inEditor();
  w.select(TextSelection.create(w.state.doc, w.pos("see"), w.pos("see", 5)));
  w.press("Ctrl+b");
  assertEquals(lineOf(await w.save(), 0), "Some *bold* words, *see <<intro>>* and");
});

Deno.test("format-text.feature: A link starts at the start of a word", async () => {
  const { w, select } = await inEditor();
  select("words,", 1, 4);
  w.press("Ctrl+k");
  const { from, to } = w.state.selection;
  assertEquals(w.state.doc.textBetween(from, to), "words");
  assertEquals(w.dialog, { kind: "new", from, to, text: "words" });
});

Deno.test("REQ-059: a link without a selection before a word gets a space after it", async () => {
  const { w } = await inEditor();
  w.at("words", 0);
  w.press("Ctrl+k");
  assertEquals(w.confirmLink("https://example.com/n", "many"), null);
  assertEquals(w.texts()[0], "Some bold many words, see  and the site.");
  assertEquals(
    lineOf(await w.save(), 0),
    "Some *bold* https://example.com/n[many] words, see <<intro>> and",
  );
});

Deno.test("REQ-059: a selection that reaches past a link makes a new link from the start of its word", async () => {
  const { w } = await inEditor();
  w.select(TextSelection.create(w.state.doc, w.pos("the site", 4), w.pos("the site", 9)));
  w.press("Ctrl+k");
  assertEquals(w.dialog?.kind, "new");
  assertEquals(w.state.doc.textBetween(w.state.selection.from, w.state.selection.to), "site.");
});

Deno.test("REQ-059: a new address for a bare web address replaces its text too", async () => {
  const w = await openedInEditor("See https://example.com now.\n");
  w.at("example", 2);
  w.press("Ctrl+k");
  assertEquals(w.dialog?.kind === "edit" && w.dialog.bare, true);
  assertEquals(w.confirmLink("https://example.org/a"), null);
  // VR-15 rule 3: a link whose text is its target is written as `target[]`.
  assertEquals(await w.save(), "See https://example.org/a[] now.\n");
});

Deno.test("REQ-059: Link is disabled for a selection over several blocks", async () => {
  const w = await openedInEditor("First paragraph.\n\nSecond paragraph.\n");
  w.between("paragraph.", "Second");
  assertEquals(toolbarState(w.state, false).link.enabled, false);
  w.press("Ctrl+k");
  assertEquals(w.dialog, null);
});

Deno.test("BR-21: an existing link that is no web address keeps its target when the writer confirms it", async () => {
  const w = await openedInEditor("See link:other.adoc[the page] now.\n");
  w.at("the page", 2);
  w.press("Ctrl+k");
  assertEquals(w.dialog?.kind === "edit" && w.dialog.target, "other.adoc");
  assertEquals(w.confirmLink("other.adoc"), null);
  assertEquals(w.dialog, null);
  assertEquals(w.session.isDirty, false);
  // A new address must be a web address (VR-12).
  w.press("Ctrl+k");
  assertEquals(w.confirmLink("third.adoc"), "M-15");
});
