// REQ-055, REQ-057, REQ-080, BR-18, BR-29: headings in the final sequence, written back through the
// Session (fake store). The editor's style menu and keys are in structure-text_test.ts.
import Asciidoctor from "@asciidoctor/core";
import { assert, assertEquals } from "@std/assert";
import { classifier } from "../src/model/classifier.ts";
import type { SequenceItem } from "../src/model/document.ts";
import { editableHeadings } from "../src/model/headings.ts";
import type { Run } from "../src/model/inline.ts";
import { Session } from "../src/session.ts";
import { FakeStore } from "./fake-store.ts";

const text = (t: string): Run[] => [{ text: t, marks: {} }];

async function opened(source: string) {
  const store = new FakeStore();
  store.files.set("index.adoc", source);
  const session = new Session(store);
  const view = await session.start("tok", "index.adoc");
  assert(view.kind === "document");
  const shown = () => [...session.openDocument!.shown];
  /** The index of the first item whose text is `t`. */
  const at = (t: string) =>
    shown().findIndex((i) =>
      "runs" in i && i.runs.map((r) => "text" in r ? r.text : "").join("") === t
    );
  const edit = (change: (items: SequenceItem[]) => void) => {
    const items = shown();
    change(items);
    return session.edit(items).accepted;
  };
  const save = async () => {
    const outcome = await session.save();
    assert(outcome?.ok === true, JSON.stringify(outcome));
    return store.saves[store.saves.length - 1].content;
  };
  return { session, shown, at, edit, save };
}

/** The item at `i` as a heading with `level` and `runs`, keeping its key. */
function heading(item: SequenceItem, level: number, runs?: Run[]): SequenceItem {
  assert("paragraph" in item || "heading" in item);
  const key = "paragraph" in item ? item.paragraph : item.heading;
  return { heading: key, level, runs: runs ?? item.runs };
}

function paragraph(item: SequenceItem, runs?: Run[]): SequenceItem {
  assert("paragraph" in item || "heading" in item);
  const key = "paragraph" in item ? item.paragraph : item.heading;
  return { paragraph: key, runs: runs ?? item.runs };
}

const INDEX =
  "= Title\n\nFirst paragraph\ngoes on here.\n\n----\ncode\n----\n\nSecond paragraph.\n";

Deno.test("REQ-055: a paragraph written as a heading, and back again", async () => {
  const d = await opened(INDEX);
  const i = d.at("Second paragraph.");
  assert(d.edit((items) => items[i] = heading(items[i], 1)));
  assertEquals(d.session.openDocument!.written.endsWith("\n\n== Second paragraph.\n"), true);
  assert(d.edit((items) => items[i] = paragraph(items[i])));
  assertEquals(d.session.isDirty, false);
});

Deno.test("REQ-055, BR-16: a paragraph of two lines becomes a heading of one line", async () => {
  const d = await opened(INDEX);
  const i = d.at("First paragraph goes on here.");
  assert(d.edit((items) => items[i] = heading(items[i], 2)));
  assertEquals(
    await d.save(),
    "= Title\n\n=== First paragraph goes on here.\n\n----\ncode\n----\n\nSecond paragraph.\n",
  );
});

const SECTIONS = "= Title\n\n== Getting started\n\nSee <<_getting_started>>.\n";

Deno.test("REQ-080, BR-29: a changed heading keeps its old ID through an anchor line", async () => {
  const d = await opened(SECTIONS);
  const i = d.at("Getting started");
  assertEquals("heading" in d.shown()[i], true);
  assert(d.edit((items) => items[i] = heading(items[i], 1, text("First steps"))));
  const saved = await d.save();
  assertEquals(
    saved,
    "= Title\n\n[[_getting_started]]\n== First steps\n\nSee <<_getting_started>>.\n",
  );
  const html = Asciidoctor().convert(saved, { safe: "safe" }) as string;
  assert(html.includes('<h2 id="_getting_started">First steps</h2>'), html);
  assert(html.includes('<a href="#_getting_started">First steps</a>'), html);
});

Deno.test("BR-29: a heading whose text returns to the loaded text gets no anchor line", async () => {
  const d = await opened(SECTIONS);
  const i = d.at("Getting started");
  assert(d.edit((items) => items[i] = heading(items[i], 1, text("First steps"))));
  assert(d.edit((items) => items[i] = heading(items[i], 1, text("Getting started"))));
  assertEquals(d.session.isDirty, false);
});

Deno.test("BR-29: a heading with an explicit ID gets no anchor line", async () => {
  const d = await opened("[[start]]\n== Getting started\n");
  const i = d.at("Getting started");
  assert(d.edit((items) => items[i] = heading(items[i], 1, text("First steps"))));
  assertEquals(await d.save(), "[[start]]\n== First steps\n");
});

Deno.test("REQ-055, BR-19: a new level keeps the title's bytes", async () => {
  const d = await opened("= Title\n\n== One\n\n== Two  *bold*\n");
  const last = d.shown().length - 1;
  assert(d.edit((items) => items[last] = heading(items[last], 2)));
  assertEquals(await d.save(), "= Title\n\n== One\n\n=== Two  *bold*\n");
});

Deno.test("BR-18, BR-29: heading metadata stays with its heading", async () => {
  const d = await opened("Intro.\n\n[.lead]\n// keep this\n== Getting started\n");
  const i = d.at("Getting started");
  assert(d.edit((items) => items[i] = heading(items[i], 1, text("First steps"))));
  assertEquals(
    await d.save(),
    "Intro.\n\n[.lead]\n// keep this\n[[_getting_started]]\n== First steps\n",
  );
});

Deno.test("BR-18: a heading with metadata is never removed or made text", async (t) => {
  const source = "Intro.\n\n[.lead]\n== Getting started\n";
  await t.step("emptied", async () => {
    const d = await opened(source);
    const i = d.at("Getting started");
    assertEquals(d.edit((items) => items[i] = heading(items[i], 1, [])), false);
  });
  await t.step("deleted", async () => {
    const d = await opened(source);
    const i = d.at("Getting started");
    assertEquals(d.edit((items) => items.splice(i, 1)), false);
  });
  await t.step("made text", async () => {
    const d = await opened(source);
    const i = d.at("Getting started");
    assertEquals(d.edit((items) => items[i] = paragraph(items[i])), false);
  });
});

Deno.test("BR-18: an emptied heading without metadata is not saved", async () => {
  const d = await opened("= Title\n\n== Gone\n\nText.\n");
  const i = d.at("Gone");
  assert(d.edit((items) => items[i] = heading(items[i], 1, [])));
  assertEquals(await d.save(), "= Title\n\nText.\n");
});

Deno.test("REQ-075: a title that would end like a closing marker is refused", async () => {
  const d = await opened(SECTIONS);
  const i = d.at("Getting started");
  assertEquals(d.edit((items) => items[i] = heading(items[i], 1, text("Getting =="))), false);
  assertEquals(d.session.isDirty, false);
});

Deno.test("REQ-057: the title, two-line titles, closed and uncertain headings stay fixed", async () => {
  const d = await opened(
    "= Title\n:v: 1\n\n== Closed ==\n\nSetext\n~~~~~~\n\n== Release {v}\n\n== Open\n",
  );
  const kinds = d.shown().map((i) => "fixed" in i ? "fixed" : "heading" in i ? "heading" : "text");
  // Title, closed, setext and the heading with an attribute are fixed; only "Open" is editable.
  assertEquals(kinds, ["fixed", "fixed", "fixed", "fixed", "heading"]);
});

Deno.test("REQ-057: a fixed item for an editable heading breaks BR-17", async () => {
  const d = await opened(SECTIONS);
  const i = d.at("Getting started");
  const item = d.shown()[i];
  assert("heading" in item);
  assertEquals(d.edit((items) => items[i] = { fixed: item.heading! }), false);
});

Deno.test("REQ-057: two-line titles that start like a marker, Markdown and level-0 headings stay fixed", async () => {
  const d = await opened(
    "= Book\n:doctype: book\n:sectids!:\n\n= Part\n\n==x\n---\n\n## Markdown\n\n== Chapter\n",
  );
  const kinds = d.shown().map((i) => "fixed" in i ? "fixed" : "heading" in i ? "heading" : "text");
  assertEquals(kinds, ["fixed", "fixed", "fixed", "fixed", "heading"]);
});

Deno.test("REQ-057, BR-29: only an anchor line alone lets a heading with metadata change its level", () => {
  const source = "= T\n\n[[a]]\n== Anchor\n\n[#b]\n== Short\n\n[.role]\n== Role\n\n== Plain\n";
  const styles = [...editableHeadings(source, classifier.read(source)).values()].map((h) =>
    h.style
  );
  assertEquals(styles, ["levels", "levels", "none", "all"]);
});

Deno.test("REQ-075: a new heading that would end like a closing marker is refused", async () => {
  const d = await opened("= Title\n\nTail ==\n");
  const i = d.at("Tail ==");
  assertEquals(d.edit((items) => items[i] = heading(items[i], 1)), false);
});

Deno.test("BR-19: a changed title keeps the bytes of its unchanged words", async () => {
  const d = await opened("= Title\n\n== Some __b__ text\n");
  const i = d.at("Some b text");
  const runs: Run[] = [{ text: "Other ", marks: {} }, { text: "b", marks: { emphasis: true } }, {
    text: " text",
    marks: {},
  }];
  assert(d.edit((items) => items[i] = heading(items[i], 1, runs)));
  assertEquals(await d.save(), "= Title\n\n[[_some_b_text]]\n== Other __b__ text\n");
});

const OUTPUTS = "= T\n\n== Output\n\nOne.\n\n== Output\n\nTwo.\n\nSee <<_output_2>>.\n";

Deno.test("BR-29: a later heading of the same title keeps its ID when an earlier one becomes text", async () => {
  const d = await opened(OUTPUTS);
  const i = d.at("Output");
  assert(d.edit((items) => items[i] = paragraph(items[i])));
  const written = await d.save();
  assertEquals(
    written,
    "= T\n\nOutput\n\nOne.\n\n[[_output_2]]\n== Output\n\nTwo.\n\nSee <<_output_2>>.\n",
  );
  const html = Asciidoctor().convert(written) as string;
  assert(html.includes('<h2 id="_output_2">Output</h2>'), html);
});

Deno.test("BR-29: the anchor line for a kept ID goes when the ID would stay anyway", async () => {
  const d = await opened(OUTPUTS);
  const i = d.at("Output");
  assert(d.edit((items) => items[i] = paragraph(items[i])));
  assert(d.edit((items) => items[i] = heading(items[i], 1)));
  assertEquals(d.session.isDirty, false);
});

Deno.test("BR-29: a new heading that would take the ID of a later heading is refused", async () => {
  const d = await opened("= T\n\nOutput\n\n== Output\n\nSee <<_output>>.\n");
  const i = d.at("Output");
  assert(!("heading" in d.shown()[i]));
  assertEquals(d.edit((items) => items[i] = heading(items[i], 1)), false);
});

Deno.test("BR-29: an edit that would renumber a read-only heading is refused", async () => {
  const d = await opened("= T\n\n== Output\n\nText.\n\n== Output ==\n");
  const i = d.at("Output");
  assertEquals(d.edit((items) => items[i] = paragraph(items[i])), false);
});

Deno.test("BR-29: a kept ID that a new heading would take first is refused", async () => {
  const d = await opened("= T\n\nIntro\n\n== Intro\n\nText.\n");
  const h = d.shown().findIndex((i) => "heading" in i);
  assert(d.edit((items) => items[h] = heading(items[h], 1, text("Start"))));
  const p = d.at("Intro");
  assertEquals(d.edit((items) => items[p] = heading(items[p], 1)), false);
});

Deno.test("BR-29: a kept ID counts for the numbering of later headings", async () => {
  // "Output 2" has the base ID `_output_2`, which the second "Output" took: it is `_output_2_2`.
  const d = await opened("= T\n\n== Output\n\n== Output\n\n== Output 2\n");
  const i = d.at("Output");
  assert(d.edit((items) => items[i] = paragraph(items[i])));
  assertEquals(await d.save(), "= T\n\nOutput\n\n[[_output_2]]\n== Output\n\n== Output 2\n");
});

Deno.test("BR-29: IDs that the loaded version already repeats do not block edits", async () => {
  const d = await opened("= T\n\n[[x]]\n== A\n\nText.\n\n[[x]]\n== B\n");
  const i = d.at("Text.");
  assert(d.edit((items) => items[i] = paragraph(items[i], text("More text."))));
});

Deno.test("BR-29: a new heading moved before a read-only heading of the same title is refused", async () => {
  const d = await opened("= T\n\nOne.\n\n== Output ==\n\nTwo.\n");
  const runs = text("Output");
  const shown = d.shown();
  const fixed = shown.findIndex((i) => "fixed" in i && i !== shown[0]);
  const after = [...shown];
  after.splice(fixed + 1, 0, { heading: null, level: 1, runs });
  assert(d.session.edit(after).accepted);
  const before = [...shown];
  before.splice(fixed, 0, { heading: null, level: 1, runs });
  assertEquals(d.session.edit(before).accepted, false);
});

Deno.test("BR-29: a new heading that would take an explicit ID first is refused", async () => {
  const d = await opened("= T\n\nStart\n\n[[_start]]\n== Begin\n\nSee <<_start>>.\n");
  const i = d.at("Start");
  assertEquals(d.edit((items) => items[i] = heading(items[i], 1)), false);
});
