// UC-01 steps 1-3, SUC-03, SUC-05, SM-01: open-document.feature behind the Session (service level).
import { assert, assertEquals } from "@std/assert";
import { Session, type ViewState } from "../src/session.ts";
import { shownBlocks, type ViewBlock } from "../src/view-model.ts";
import { FakeStore } from "./fake-store.ts";
import { para } from "./runs.ts";
import { runText } from "../src/model/inline.ts";

async function open(content: string, path = "index.adoc"): Promise<ViewState> {
  const store = new FakeStore();
  store.files.set(path, content);
  return await new Session(store).start("tok", path);
}

/** What the writer sees: the shown blocks. */
function blocks(state: ViewState): ViewBlock[] {
  assertEquals(state.kind, "document", JSON.stringify(state));
  return state.kind === "document" ? shownBlocks(state.blocks) : [];
}

const editable = (s: ViewState) =>
  blocks(s).filter((b) => b.type === "paragraph").map((b) =>
    b.type === "paragraph" ? runText(b.runs) : ""
  );
const readonly = (s: ViewState) =>
  blocks(s).filter((b) => b.type === "readonly").map((b) => b.type === "readonly" ? b.source : "");

Deno.test("open-document.feature: Title, headings and plain paragraphs are shown formatted", async () => {
  const s = await open(
    "= User Guide\n\n== Getting started\n\nInstall the tool first.\nThen start it.\n",
  );
  assertEquals(blocks(s), [
    { type: "title", id: 0, text: "User Guide", attached: true },
    {
      type: "heading",
      id: 1,
      level: 1,
      text: "Getting started",
      // REQ-057: an editable heading carries its runs and what the style menu may do.
      runs: [{ text: "Getting started", marks: {} }],
      style: "all",
    },
    para(2, "Install the tool first. Then start it."),
  ]);
});

Deno.test("open-document.feature: Unsupported blocks are shown read-only", async () => {
  const s = await open(
    'Intro text.\n\n* [x] first item\n* [ ] second item\n\n[source,java,subs="attributes+"]\n----\nclass A {}\n----\n',
  );
  assertEquals(editable(s), ["Intro text."]);
  assertEquals(readonly(s), [
    "* [x] first item\n* [ ] second item",
    '[source,java,subs="attributes+"]\n----\nclass A {}\n----',
  ]);
});

Deno.test("open-document.feature: Paragraphs with formatting the editor reads are editable", async (t) => {
  const cases: [string, string][] = [
    ["This is *important*.", "This is important."],
    ["Use the `run` command.", "Use the run command."],
    ["See https://example.org for more.", "See https://example.org for more."],
    ["The value is {version}.", "The value is {version}."],
    ["See <<intro>>.", "See <<intro>>."],
    ["A footnote.footnote:[Details]", "A footnote.footnote:[Details]"],
  ];
  for (const [p, shown] of cases) {
    await t.step(p, async () => {
      const s = await open(p);
      assertEquals(editable(s), [shown]);
      assertEquals(readonly(s), []);
    });
  }
});

Deno.test("open-document.feature: Paragraphs with other inline markup are read-only", async (t) => {
  for (const p of ["Mail me at writer@example.org.", "E = mc^2^ and #marked#", "A lone * star"]) {
    await t.step(p, async () => {
      const s = await open(p);
      assertEquals(readonly(s), [p]);
      assertEquals(editable(s), []);
    });
  }
});

Deno.test("open-document.feature: Two-line section titles are shown as headings", async () => {
  const s = await open("Getting started\n---------------\n\nInstall the tool first.\n");
  assertEquals(blocks(s)[0], { type: "heading", id: 0, level: 1, text: "Getting started" });
  assertEquals(editable(s), ["Install the tool first."]);
});

Deno.test("open-document.feature: A single-line conditional is read-only", async () => {
  assertEquals(editable(await open("ifdef::backend-html5[Only in HTML.]")), []);
});

Deno.test("open-document.feature: A man page is read-only as a whole", async () => {
  const s = await open("= tool(1)\n:doctype: manpage\n\n== NAME\n\ntool - does things\n");
  assertEquals(editable(s), []);
  assertEquals(readonly(s).length, 1);
});

Deno.test("open-document.feature: A document in compatibility mode is read-only as a whole", async () => {
  assertEquals(editable(await open("User Guide\n==========\n\nIt is 'fine' here.\n")), []);
});

Deno.test("open-document.feature: A paragraph next to a preprocessor directive is read-only", async () => {
  assertEquals(
    editable(await open("Shown always.\nifdef::backend-pdf[]\nOnly in PDF.\nendif::[]\n")),
    [],
  );
});

Deno.test("open-document.feature: Without a document in the URL the editor asks for a path", async () => {
  const store = new FakeStore();
  store.files.set("index.adoc", "Text.");
  const session = new Session(store);
  assertEquals(await session.start("tok", null), { kind: "ask-path", projectName: "docs" });
  const s = await session.open("index.adoc");
  assertEquals(s.kind === "document" && s.path, "index.adoc");
  assertEquals(editable(s), ["Text."]);
});

Deno.test("open-document.feature: An unknown path in the path field is reported", async () => {
  const session = new Session(new FakeStore());
  await session.start("tok", null);
  assertEquals(await session.open("missing.adoc"), {
    kind: "ask-path",
    projectName: "docs",
    message: "M-02",
  });
});

Deno.test("open-document.feature: Comments and attribute entries are hidden", async () => {
  const s = await open("// internal note\n:experimental:\n\nVisible text.\n");
  assertEquals(blocks(s), [para(2, "Visible text.")]);
});

// R1 narrows REQ-006 (_01-scope.adoc): every document body offers a place to type (REQ-051).
Deno.test("structure-text.feature: Only a document that shows nothing but its title shows the hint M-04", async () => {
  const hint = async (content: string) => {
    const s = await open(content);
    return s.kind === "document" ? s.hint : s.kind;
  };
  assertEquals(await hint("= Title\n"), "M-04");
  assertEquals(await hint("= Title\n:toc:\n"), "M-04");
  assertEquals(await hint("|===\n|a |b\n|===\n"), undefined);
  assertEquals(await hint("* one\n* two\n"), undefined);
  assertEquals(await hint("= Title\n\n== Part\n"), undefined);
  assertEquals(await hint("Text."), undefined);
});

Deno.test("open-document.feature: The backend stops while the editor is open", async () => {
  const store = new FakeStore();
  const session = new Session(store);
  await session.start("tok", null);
  store.failures.set("index.adoc", "unreachable");
  assertEquals(await session.open("index.adoc"), {
    kind: "ask-path",
    projectName: "docs",
    message: "M-01",
  });
});

Deno.test("open-document.feature: The document does not exist", async () => {
  const s = await new Session(new FakeStore()).start("tok", "missing.adoc");
  assertEquals(s, { kind: "ask-path", projectName: "docs", message: "M-02" });
});

Deno.test("open-document.feature: The access token is wrong", async () => {
  const store = new FakeStore();
  store.connection = { ok: false, reason: "rejected" };
  assertEquals(await new Session(store).start("wrong", "index.adoc"), {
    kind: "message",
    message: "M-03",
  });
  assertEquals(store.loads, []);
});

Deno.test("open-document.feature: A document that is not UTF-8 cannot be opened", async () => {
  const store = new FakeStore();
  store.failures.set("latin1.adoc", "unreadable");
  assertEquals(await new Session(store).start("tok", "latin1.adoc"), {
    kind: "ask-path",
    projectName: "docs",
    message: "M-11",
  });
});

Deno.test("SM-01: the session keeps the loaded source and revision for later saves", async () => {
  const store = new FakeStore();
  store.files.set("a.adoc", "Text.\n");
  const session = new Session(store);
  await session.start("tok", "a.adoc");
  const doc = session.openDocument;
  assert(doc !== null);
  assertEquals(doc.source, "Text.\n");
  assertEquals(doc.revision, "sha256:" + "0".repeat(64));
  assertEquals(doc.blocks.length, 1);
});
