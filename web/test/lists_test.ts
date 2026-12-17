// UC-05, REQ-063 to REQ-067, BR-18, BR-25: list items in the final sequence, written back through
// the Session (fake store). The editor's keys and toolbar are in edit-list_test.ts.
import { assert, assertEquals } from "@std/assert";
import type { ListKind, SequenceItem } from "../src/model/document.ts";
import type { Run } from "../src/model/inline.ts";
import { classify } from "../src/model/classifier.ts";
import { SourceWriter } from "../src/model/serializer.ts";
import { keyOf as sequenceKey } from "../src/model/sequence-kinds.ts";
import { Session } from "../src/session.ts";
import { FakeStore } from "./fake-store.ts";

const text = (t: string): Run[] => t === "" ? [] : [{ text: t, marks: {} }];

async function opened(source: string) {
  const store = new FakeStore();
  store.files.set("index.adoc", source);
  const session = new Session(store);
  const view = await session.start("tok", "index.adoc");
  assert(view.kind === "document");
  const shown = () => [...session.openDocument!.shown];
  /** The index of the first item whose text is `t`. */
  const at = (t: string) => {
    const i = shown().findIndex((i) =>
      "runs" in i && i.runs.map((r) => "text" in r ? r.text : "").join("") === t
    );
    assert(i >= 0, `no item "${t}"`);
    return i;
  };
  const edit = (change: (items: SequenceItem[]) => void) => {
    const items = shown();
    change(items);
    return session.edit(items).accepted;
  };
  const written = () => session.openDocument!.written;
  const save = async () => {
    const outcome = await session.save();
    assert(outcome?.ok === true, JSON.stringify(outcome));
    return store.saves[store.saves.length - 1].content;
  };
  return { session, shown, at, edit, written, save };
}

function keyOf(item: SequenceItem): number | null {
  assert(!("fixed" in item) && !("separator" in item));
  return sequenceKey(item);
}

/** The item as a list item of `list` at `level`, keeping its key and, unless given, its runs. */
function item(it: SequenceItem, list: ListKind, level: number, runs?: Run[]): SequenceItem {
  assert(!("fixed" in it) && !("separator" in it));
  return { item: keyOf(it), list, level, runs: runs ?? it.runs };
}

function paragraph(it: SequenceItem): SequenceItem {
  assert(!("fixed" in it) && !("separator" in it));
  return { paragraph: keyOf(it), runs: it.runs };
}

const SEPARATOR: SequenceItem = { separator: null };

Deno.test("SUC-07: simple list items are items of the final sequence", async () => {
  const d = await opened("Intro.\n\n- first\n- second\n** nested\n");
  assertEquals(d.shown().slice(1), [
    { item: 1, list: "bulleted", level: 1, runs: text("first") },
    { item: 2, list: "bulleted", level: 1, runs: text("second") },
    { item: 3, list: "bulleted", level: 2, runs: text("nested") },
  ]);
});

Deno.test("BR-25, BR-19: a changed item keeps its marker bytes and its unchanged words", async () => {
  const d = await opened("*  one *two* three\nfour five\n*  next\n");
  const i = d.at("one two three four five");
  assert(d.edit((items) => {
    const runs: Run[] = [
      { text: "one ", marks: {} },
      { text: "two", marks: { strong: true } },
      { text: " three four six", marks: {} },
    ];
    items[i] = item(items[i], "bulleted", 1, runs);
  }));
  assertEquals(await d.save(), "*  one *two* three\nfour six\n*  next\n");
});

Deno.test("BR-25, REQ-065: an item that changes its level gets the marker of its new level", async () => {
  const d = await opened("- a\n- b\n- c\n");
  const i = d.at("b");
  assert(d.edit((items) => items[i] = item(items[i], "bulleted", 2)));
  assertEquals(await d.save(), "- a\n** b\n- c\n");
  assert(d.edit((items) => items[i] = item(items[i], "bulleted", 1)));
  assertEquals(await d.save(), "- a\n- b\n- c\n");
});

Deno.test("BR-25, REQ-064: a new item takes the list's markers and spacing", async () => {
  const compact = await opened("- a\n- b\n\nAfter.\n");
  assert(
    compact.edit((items) =>
      items.splice(2, 0, { item: null, list: "bulleted", level: 1, runs: text("new") })
    ),
  );
  assertEquals(await compact.save(), "- a\n- b\n- new\n\nAfter.\n");
  const spaced = await opened(". a\n\n. b\n\nAfter.\n");
  assert(
    spaced.edit((items) =>
      items.splice(1, 0, { item: null, list: "numbered", level: 2, runs: text("new") })
    ),
  );
  assertEquals(await spaced.save(), ". a\n\n.. new\n\n. b\n\nAfter.\n");
});

Deno.test("BR-18: an emptied item is not written", async () => {
  const d = await opened("* a\n* b\n* c\n");
  const i = d.at("b");
  assert(d.edit((items) => items[i] = item(items[i], "bulleted", 1, [])));
  assertEquals(d.written(), "* a\n* c\n");
  const spaced = await opened("* a\n\n* b\n\n* c\n");
  assert(spaced.edit((items) => items.splice(spaced.at("b"), 1)));
  assertEquals(spaced.written(), "* a\n\n* c\n");
});

Deno.test("edit-list.feature: Numbered list on one item splits the list", async () => {
  const d = await opened("Intro.\n\n- first\n- second\n** nested\n");
  assert(d.edit((items) => {
    const second = d.at("second");
    items[second] = item(items[second], "numbered", 1);
    items[second + 1] = item(items[second + 1], "numbered", 2);
    items.splice(second, 0, SEPARATOR);
  }));
  assertEquals(await d.save(), "Intro.\n\n- first\n\n//-\n\n. second\n.. nested\n");
});

Deno.test("edit-list.feature: A paragraph becomes a numbered list, kept apart from the bulleted list", async () => {
  const d = await opened("Intro.\n\n- first\n- second\n** nested\n");
  assert(d.edit((items) => {
    items[0] = item(items[0], "numbered", 1);
    items.splice(1, 0, SEPARATOR);
  }));
  assertEquals(await d.save(), ". Intro.\n\n//-\n\n- first\n- second\n** nested\n");
});

Deno.test("edit-list.feature: Bulleted list on an item turns it into a paragraph", async () => {
  const d = await opened("Intro.\n\n- first\n- second\n** nested\n");
  assert(d.edit((items) => items[d.at("first")] = paragraph(items[d.at("first")])));
  assertEquals(await d.save(), "Intro.\n\nfirst\n\n- second\n** nested\n");
});

Deno.test("edit-list.feature: Lists that become the same kind are joined and lose their separator", async () => {
  const d = await opened("* a\n\n//-\n\n. b\n");
  assert(d.edit((items) => {
    const b = d.at("b");
    items[b] = item(items[b], "bulleted", 1);
    items.splice(b - 1, 1);
  }));
  assertEquals(await d.save(), "* a\n\n* b\n");
});

Deno.test("BR-17: only a list separator may be left out", async () => {
  const d = await opened("* a\n\n// note\n\n* b\n");
  assertEquals(d.edit((items) => items.splice(1, 1)), false);
});

Deno.test("REQ-066: lists of the same kind joined by deleting what lies between them", async () => {
  const d = await opened("* a\n\nBetween.\n\n* b\n");
  assert(d.edit((items) => items.splice(d.at("Between."), 1)));
  assertEquals(d.written(), "* a\n\n* b\n");
});

Deno.test("REQ-075: an item more than one level deeper than the one before it is refused", async () => {
  const d = await opened("* a\n* b\n");
  assertEquals(d.edit((items) => items[1] = item(items[1], "bulleted", 3)), false);
  // Without a separator, Asciidoctor would nest the numbered item in the bulleted list.
  assertEquals(d.edit((items) => items[1] = item(items[1], "numbered", 1)), false);
});

Deno.test("REQ-075: an item with a level-1 marker other than the list's is never written", async () => {
  const d = await opened("- a\n\nBetween.\n\n* b\n");
  assert(d.edit((items) => items.splice(d.at("Between."), 1)));
  // The joined list takes the first list's marker: Asciidoctor would nest "* b" under "- a".
  assertEquals(d.written(), "- a\n\n- b\n");
});

Deno.test("REQ-064: a paragraph between two items of a compact list splits it", async () => {
  const d = await opened("* a\n* b\n");
  assert(d.edit((items) => items.splice(1, 0, { paragraph: null, runs: text("Between.") })));
  assertEquals(d.written(), "* a\n\nBetween.\n\n* b\n");
});

Deno.test("VR-15: a new item's text is written canonically, with the line guard where needed", async () => {
  const d = await opened("* a\n");
  assert(d.edit((items) =>
    items.push({
      item: null,
      list: "bulleted",
      level: 1,
      runs: [{ text: "x ", marks: {} }, { text: "y", marks: { strong: true } }, {
        text: " 1+1",
        marks: {},
      }],
    })
  ));
  assertEquals(d.written(), "* a\n* x *y* 1{plus}1\n");
});

Deno.test("BR-28: after a save that added a separator, the next edits still write", async () => {
  const d = await opened("- first\n- second\n");
  assert(d.edit((items) => {
    items[1] = item(items[1], "numbered", 1);
    items.splice(1, 0, SEPARATOR);
  }));
  assertEquals(await d.save(), "- first\n\n//-\n\n. second\n");
  assert(d.edit((items) => items[d.at("first")] = item(items[0], "bulleted", 1, text("one"))));
  assertEquals(await d.save(), "- one\n\n//-\n\n. second\n");
});

Deno.test("REQ-064: a list with blank lines between any of its items stays spaced", async () => {
  const d = await opened("* a\n\n* b\n* c\n");
  assert(
    d.edit((items) => items.push({ item: null, list: "bulleted", level: 1, runs: text("new") })),
  );
  assertEquals(d.written(), "* a\n\n* b\n* c\n\n* new\n");
});

Deno.test("BR-25, BR-18: an empty item of another kind does not end a list", async () => {
  const d = await opened("- a\n");
  assert(d.edit((items) =>
    items.push(
      { item: null, list: "numbered", level: 1, runs: [] },
      { item: null, list: "bulleted", level: 1, runs: text("new") },
    )
  ));
  assertEquals(d.written(), "- a\n- new\n");
});

Deno.test("BR-25: a list is a run of items of one kind; the next kind starts its own markers", () => {
  const source = "- a\n";
  const writer = new SourceWriter(source, classify(source));
  const numbered = { item: null, list: "numbered" as const, level: 1, runs: text("n") };
  const bulleted = { item: null, list: "bulleted" as const, level: 1, runs: text("b") };
  const plan = writer.plan([
    { item: 0, list: "bulleted", level: 1, runs: text("a") },
    numbered,
    bulleted,
  ]);
  assertEquals(plan?.markers.get(numbered), ". ");
  assertEquals(plan?.markers.get(bulleted), "* ");
});

Deno.test("BR-25: an item whose marker changes again with the same text gets its new marker", async () => {
  const d = await opened("* a\n* b\n* c\n");
  assert(d.edit((items) => {
    items[1] = item(items[1], "numbered", 1);
    items.splice(2, 0, SEPARATOR);
    items.splice(1, 0, SEPARATOR);
  }));
  assertEquals(d.written(), "* a\n\n//-\n\n. b\n\n//-\n\n* c\n");
  assert(d.edit((items) => items[d.at("b")] = item(items[d.at("b")], "bulleted", 1)));
  // The runs are the same object as in the first edit; only the marker differs.
  assert(d.edit((items) => {
    const b = d.at("b");
    items[b] = item(items[b], "bulleted", 2);
    items.splice(b + 1, 1);
    items.splice(b - 1, 1);
  }));
  assertEquals(d.written(), "* a\n** b\n* c\n");
});

Deno.test("BR-17: no new item between two blocks that touch", () => {
  const source = "----\ncode\n----\nPara.\n";
  const blocks = classify(source);
  const writer = new SourceWriter(source, blocks);
  const para = {
    paragraph: 1,
    runs: blocks[1].kind === "paragraph" ? blocks[1].content!.runs : [],
  };
  const fresh = { item: null, list: "bulleted" as const, level: 1, runs: text("new") };
  assertEquals(writer.writeSequence([{ fixed: 0 }, fresh, para]), null);
});

Deno.test("BR-16: a new item at the end of a document keeps the blank lines before it once", async () => {
  const d = await opened("Para.\n\n");
  assert(
    d.edit((items) => items.push({ item: null, list: "bulleted", level: 1, runs: text("new") })),
  );
  assertEquals(d.written(), "Para.\n\n* new\n");
});

Deno.test("BR-16: a new item at the end of a list keeps the blank lines after the list", async () => {
  const d = await opened("* a\n\n\nAfter.\n");
  assert(
    d.edit((items) =>
      items.splice(1, 0, { item: null, list: "bulleted", level: 1, runs: text("new") })
    ),
  );
  assertEquals(d.written(), "* a\n* new\n\n\nAfter.\n");
});
