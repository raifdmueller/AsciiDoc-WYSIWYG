// REQ-135, ADR-010: after every transaction the fences of the boxes pair up in order, have the same
// kind and nest at most two levels. The property test runs random commands through the editor's
// plugins only, so that the transaction guard alone keeps the property.
import { assert, assertEquals } from "@std/assert";
import { GapCursor } from "prosemirror-gapcursor";
import { TextSelection } from "prosemirror-state";
import { fencesPair } from "../src/boxes.ts";
import { STRUCTURE_COMMAND } from "../src/editor-nodes.ts";
import { toProseMirror } from "../src/editor-view.ts";
import type { ViewBlock } from "../src/view-model.ts";
import { openedInEditor } from "./editor-harness.ts";
import { textRuns } from "./runs.ts";

let next = 0;
const fence = (side: "open" | "close", box: "sidebar" | "example" | "admonition" = "sidebar") =>
  ({
    type: "fence",
    id: next++,
    side,
    box,
    label: box === "admonition" ? "NOTE" : null,
    title: null,
    named: false,
  }) as ViewBlock;
const text = (): ViewBlock => ({ type: "paragraph", id: next++, runs: textRuns("x") });
const pair = (blocks: ViewBlock[]) => fencesPair(toProseMirror(blocks));

Deno.test("REQ-135: fences pair up in order and nest at most two levels", () => {
  assertEquals(pair([text(), fence("open"), text(), fence("close")]), true);
  assertEquals(
    pair([
      fence("open", "example"),
      fence("open"),
      text(),
      fence("close"),
      fence("close", "example"),
    ]),
    true,
  );
  assertEquals(pair([fence("open"), text()]), false);
  assertEquals(pair([text(), fence("close")]), false);
  assertEquals(pair([fence("close"), fence("open")]), false);
  assertEquals(pair([fence("open", "example"), text(), fence("close")]), false);
  assertEquals(pair([fence("open", "admonition"), text(), fence("close", "example")]), false);
  assertEquals(
    pair([
      fence("open", "example"),
      fence("open"),
      fence("open", "admonition"),
      text(),
      fence("close", "admonition"),
      fence("close"),
      fence("close", "example"),
    ]),
    false,
  );
});

Deno.test("REQ-135: fences of the same kind with another label do not pair", () => {
  const warning = { ...fence("close", "admonition"), label: "WARNING" } as ViewBlock;
  assertEquals(pair([fence("open", "admonition"), text(), warning]), false);
});

const DOCS = [
  "Intro.\n\n[WARNING]\n.Careful\n====\nBack up first.\n\n* one\n* two\n====\n\n" +
  "****\nSide note.\n\nMore.\n****\n\nNOTE: Short note.\n",
  "Intro.\n\n=====\nA.\n\n****\nB.\n\nC.\n****\n\nD.\n=====\n\nEnd.\n",
];

function random(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
}

Deno.test("REQ-135: random commands keep the fences paired", async () => {
  const rnd = random(135);
  const pick = <T>(list: readonly T[]) => list[Math.floor(rnd() * list.length)];
  let steps = 0;
  for (const source of DOCS) {
    const w = await openedInEditor(source);
    // The guard alone decides: the Session takes every change over.
    w.session.edit = () => ({ accepted: true, dirty: true });
    const texts = () => {
      const at: number[] = [];
      w.state.doc.descendants((n, p) => {
        if (n.isTextblock) at.push(p + 1, p + 1 + n.content.size);
      });
      return at;
    };
    for (let i = 0; i < 400; i++) {
      const command = pick([
        "type",
        "Enter",
        "Backspace",
        "Delete",
        "range",
        "style",
        "list",
        "gap",
        "undo",
        "redo",
      ]);
      const places = texts();
      if (places.length === 0) break;
      if (command === "range") {
        const [a, b] = [pick(places), pick(places)].sort((x, y) => x - y);
        w.select(TextSelection.create(w.state.doc, a, b));
        w.press(pick(["Delete", "Backspace"]));
      } else if (command === "gap") {
        const index = Math.floor(rnd() * (w.state.doc.childCount + 1));
        if (w.gapAt(index)) {
          let p = 0;
          for (let k = 0; k < index; k++) p += w.state.doc.child(k).nodeSize;
          w.select(new GapCursor(w.state.doc.resolve(p)));
          w.type("g");
        }
      } else {
        w.select(TextSelection.create(w.state.doc, pick(places)));
        if (command === "type") w.type(pick(["a", "b c", "== x", "* y"]));
        else if (command === "style") {
          const options = w.menu().options.filter((o) => o.enabled);
          if (options.length > 0) w.chooseStyle(pick(options).value);
        } else if (command === "list") w.control(pick(["bulleted", "numbered"]));
        else if (command === "undo") w.undo();
        else if (command === "redo") w.redo();
        else w.press(command);
      }
      steps++;
      assert(fencesPair(w.state.doc), `step ${i}: ${command}\n${w.blocks().join("\n")}`);
    }
  }
  assert(steps > 700, `${steps}`);
});

Deno.test("REQ-135: a structure command that leaves a fence alone is refused", async () => {
  const w = await openedInEditor("Intro.\n\n====\nInner.\n====\n\nAfter.\n");
  w.session.edit = () => ({ accepted: true, dirty: true });
  const before = w.state.doc;
  let open = -1;
  before.forEach((node, pos) => {
    if (node.type.name === "fence" && open < 0) open = pos;
  });
  // As a faulty command would do it: the opening fence goes, the closing one stays.
  const node = before.nodeAt(open)!;
  w.dispatch(w.state.tr.delete(open, open + node.nodeSize).setMeta(STRUCTURE_COMMAND, true));
  assert(w.state.doc === before, w.blocks().join(" | "));
});
