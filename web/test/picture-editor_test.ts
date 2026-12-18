// UC-09, add-image.feature (#76): pictures in the editor behind the Session, with the editor's own
// ProseMirror state and plugins (service level, no DOM). The browser tests show the pictures.
import { assert, assertEquals } from "@std/assert";
import { NodeSelection } from "prosemirror-state";
import { toViewBlocks } from "../src/view-model.ts";
import { classify } from "../src/model/classifier.ts";
import { openedInEditor } from "./editor-harness.ts";

const DOC = "= Guide\n\nIntro.\n\n.Our logo\nimage::logo.png[Logo,200]\n\n" +
  "Text with image:logo.png[small logo] inside.\n";

type Writer = Awaited<ReturnType<typeof openedInEditor>>;

/** Selects the block image `n` (counted among block images) as a whole. */
function selectPicture(w: Writer, n = 0) {
  const found: number[] = [];
  w.state.doc.forEach((node, pos) => {
    if (node.type.name === "image") found.push(pos);
  });
  assert(found[n] !== undefined, `no picture ${n}`);
  w.select(NodeSelection.create(w.state.doc, found[n]));
}

/** Selects the inline image atom `n`. */
function selectInline(w: Writer, n = 0) {
  const found: number[] = [];
  w.state.doc.descendants((node, pos) => {
    if (node.type.name === "atom" && node.attrs.source.startsWith("image:")) found.push(pos);
  });
  assert(found[n] !== undefined, `no inline picture ${n}`);
  w.select(NodeSelection.create(w.state.doc, found[n]));
}

Deno.test("C-13, REQ-103: a block image is one picture block with its target, description and title", async () => {
  const view = toViewBlocks(DOC, classify(DOC));
  assertEquals(view[2], {
    type: "image",
    id: 2,
    target: "logo.png",
    description: "Logo",
    title: "Our logo",
  });
  const w = await openedInEditor(DOC);
  assertEquals(w.blocks(), [
    "title:Guide",
    "paragraph:Intro.",
    "image:logo.png",
    "paragraph:Text with  inside.",
  ]);
});

Deno.test("add-image.feature: Changing the description keeps the other attributes", async () => {
  const w = await openedInEditor(DOC);
  selectPicture(w);
  w.press("Enter");
  assertEquals(w.picture, { kind: "block", description: "Logo", title: "Our logo" });
  assertEquals(w.confirmPicture("Company logo, blue", "Our logo"), null);
  assertEquals(w.picture, null);
  assertEquals(
    await w.save(),
    DOC.replace("image::logo.png[Logo,200]", 'image::logo.png["Company logo, blue",200]'),
  );
});

Deno.test("add-image.feature: Changing the title rewrites only the title line", async () => {
  const w = await openedInEditor(DOC);
  selectPicture(w);
  w.openPicture();
  assertEquals(w.confirmPicture("Logo", "The logo"), null);
  assertEquals(await w.save(), DOC.replace(".Our logo\n", ".The logo\n"));
});

Deno.test("add-image.feature: An empty description gives a hint but is accepted", async () => {
  const w = await openedInEditor(DOC);
  selectPicture(w);
  w.openPicture();
  assertEquals(w.confirmPicture("", "Our logo"), null);
  assertEquals(w.hints, ["M-26"]);
  assertEquals(await w.save(), DOC.replace("[Logo,200]", "[,200]"));
});

Deno.test("M-33: a description or title that cannot be written keeps the dialog open", async () => {
  const w = await openedInEditor(DOC);
  selectPicture(w);
  w.openPicture();
  assertEquals(w.confirmPicture("a {b}", "Our logo"), "M-33");
  assertEquals(w.confirmPicture("Logo", "two\nlines"), "M-33");
  assertEquals(w.confirmPicture("Logo", ".dot"), "M-33");
  assertEquals(w.confirmPicture("Logo", "*bold*"), "M-33");
  assert(w.picture !== null);
  assertEquals(w.session.isDirty, false);
});

Deno.test("REQ-104: an inline picture's dialog asks for the description only", async () => {
  const w = await openedInEditor(DOC);
  selectInline(w);
  w.press("Enter");
  assertEquals(w.picture, { kind: "inline", description: "small logo", title: null });
  assertEquals(w.confirmPicture("tiny logo, round", null), null);
  assertEquals(
    await w.save(),
    DOC.replace("image:logo.png[small logo]", 'image:logo.png["tiny logo, round"]'),
  );
});

Deno.test("M-33: an inline description with ] is refused", async () => {
  const w = await openedInEditor(DOC);
  selectInline(w);
  w.openPicture();
  assertEquals(w.confirmPicture("a]b", null), "M-33");
});

Deno.test("REQ-107: a selected picture is deleted as a whole", async () => {
  const w = await openedInEditor(DOC);
  selectPicture(w);
  w.press("Backspace");
  assertEquals(w.hints, []);
  assertEquals(w.blocks().filter((b) => b.startsWith("image")), []);
  assertEquals(
    await w.save(),
    "= Guide\n\nIntro.\n\nText with image:logo.png[small logo] inside.\n",
  );
});

Deno.test("REQ-107, BR-31: typing and plain transactions never change a picture", async () => {
  const w = await openedInEditor(DOC);
  selectPicture(w);
  w.type("x");
  let pos = -1;
  w.state.doc.forEach((node, p) => {
    if (node.type.name === "image") pos = p;
  });
  w.dispatch(w.state.tr.setNodeAttribute(pos, "description", "Changed"));
  assertEquals(w.state.doc.nodeAt(pos)!.attrs.description, "Logo");
  assertEquals(w.session.isDirty, false);
  assertEquals(w.blocks()[2], "image:logo.png");
});

Deno.test("REQ-104: Enter elsewhere opens no picture dialog", async () => {
  const w = await openedInEditor(DOC);
  w.at("Intro.", 6);
  w.openPicture();
  assertEquals(w.picture, null);
});
