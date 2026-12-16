// UC-04, BR-19 to BR-23, REQ-061, REQ-075: text edits around formatting and inline atoms, through
// the Session (fake store); the browser side is in e2e/format-text_test.ts.
import { assert, assertEquals } from "@std/assert";
import type { Run } from "../src/model/inline.ts";
import { Session } from "../src/session.ts";
import type { ViewBlock } from "../src/view-model.ts";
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
