// round-trip-r2.feature (#79): every corpus document through the editor with the R2 subset, and
// random command sequences on every corpus document. Behind the Session with the editor's own
// ProseMirror state and plugins (service level, no DOM).
import { assert, assertEquals } from "@std/assert";
import { type Command, type EditorState, TextSelection, type Transaction } from "prosemirror-state";
import { BOX_CHOICES, changeBoxKind, insertBox, removeBox } from "../src/box-commands.ts";
import { fencesPair } from "../src/boxes.ts";
import { CODE_LANGUAGES, deleteCode, insertCode, setCodeLanguage } from "../src/code-commands.ts";
import { editorSequence } from "../src/editor-view.ts";
import { classifier } from "../src/model/classifier.ts";
import { readsBackWhole } from "../src/model/self-check.ts";
import { inBlockIds } from "../src/model/sequence-kinds.ts";
import { insertPicture } from "../src/picture-commands.ts";
import { insertTable, type TableAction, tableAction } from "../src/table-commands.ts";
import { corpusFiles, corpusRoots } from "./corpus.ts";
import { openedInEditor } from "./editor-harness.ts";
import { disagreements } from "./oracle.ts";

const { roots } = await corpusRoots();

Deno.test("round-trip-r2.feature: Every corpus document reads and writes back unchanged with the R2 subset", async () => {
  const failures: string[] = [];
  let files = 0;
  for await (const { name, source } of corpusFiles(roots)) {
    files++;
    const w = await openedInEditor(source);
    const doc = w.session.openDocument!;
    // What the editor shows, written back in full: every block through the editor's own nodes.
    const sequence = inBlockIds(editorSequence(w.state.doc), doc.origins, doc.tables);
    const plan = doc.writer.plan(sequence);
    const written = plan === null ? null : doc.writer.writePlan(plan);
    if (written === null) failures.push(`${name}: not written`);
    else if (written !== source) {
      const a = source.split("\n");
      const b = written.split("\n");
      const line = a.findIndex((l, i) => l !== b[i]);
      failures.push(
        `${name}:${line + 1} ${JSON.stringify(a[line])} became ${JSON.stringify(b[line])}`,
      );
    }
  }
  assert(files > 0);
  assertEquals(failures.slice(0, 10), []);
});

function random(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
}

const TABLE_ACTIONS: TableAction[] = [
  "rowAbove",
  "rowBelow",
  "deleteRow",
  "columnLeft",
  "columnRight",
  "deleteColumn",
  "deleteTable",
];

/** As the toolbar runs it: a command, or a transaction builder. */
const asCommand =
  (build: (state: EditorState) => Transaction | null): Command => (state, dispatch) => {
    const tr = build(state);
    if (tr === null) return false;
    dispatch?.(tr);
    return true;
  };

Deno.test("round-trip-r2.feature: Random command sequences keep the document readable", async () => {
  const rnd = random(79);
  const pick = <T>(list: readonly T[]) => list[Math.floor(rnd() * list.length)];
  const failures: string[] = [];
  const counts = { documents: 0, steps: 0, accepted: 0, oracle: 0 };
  for await (const { name, source } of corpusFiles(roots)) {
    const w = await openedInEditor(source);
    if (w.session.isReadOnly) continue;
    counts.documents++;
    const places = () => {
      const at: number[] = [];
      w.state.doc.descendants((n, p) => {
        if (n.isTextblock) at.push(p + 1, p + 1 + n.content.size);
      });
      return at;
    };
    for (let i = 0; i < 6; i++) {
      const at = places();
      if (at.length === 0) break;
      w.select(TextSelection.create(w.state.doc, pick(at)));
      const command = pick([
        "type",
        "Enter",
        "Backspace",
        "range",
        "range",
        "box",
        "kind",
        "unbox",
        "table",
        "row",
        "code",
        "language",
        "uncode",
        "picture",
        "undo",
        "redo",
      ]);
      const before = w.state.doc;
      const run: Record<string, () => unknown> = {
        type: () => w.type(pick(["a", "b c", "|x", "----", "* y"])),
        Enter: () => w.press("Enter"),
        Backspace: () => w.press("Backspace"),
        // A selection across blocks, boxes and tables, deleted as a whole.
        range: () => {
          const [a, b] = [pick(at), pick(at)].sort((x, y) => x - y);
          w.select(TextSelection.create(w.state.doc, a, b));
          w.press(pick(["Delete", "Backspace"]));
        },
        box: () => insertBox(pick(BOX_CHOICES))(w.state, w.dispatch),
        kind: () => changeBoxKind(pick(BOX_CHOICES))(w.state, w.dispatch),
        unbox: () => removeBox(w.state, w.dispatch),
        table: () => insertTable(w.state, w.dispatch),
        row: () => tableAction(pick(TABLE_ACTIONS))(w.state, w.dispatch),
        code: () => insertCode(w.state, w.dispatch),
        language: () =>
          setCodeLanguage(pick([null, ...CODE_LANGUAGES.map((l) => l.value)]))(w.state, w.dispatch),
        uncode: () => deleteCode(w.state, w.dispatch),
        picture: () => asCommand((s) => insertPicture(s, "new.png"))(w.state, w.dispatch),
        undo: () => w.undo(),
        redo: () => w.redo(),
      };
      run[command]();
      counts.steps++;
      if (w.state.doc !== before) counts.accepted++;
      const where = `${name} step ${i}: ${command}`;
      if (!fencesPair(w.state.doc)) failures.push(`${where}: fences do not pair`);
      // SUC-07: the whole written document reads back as the editor shows it.
      const doc = w.session.openDocument!;
      if (!readsBackWhole(classifier, doc.base, doc.blocks, doc.writer, doc.plan)) {
        failures.push(`${where}: does not read back as shown`);
      }
    }
    // Asciidoctor finds what the reader finds, where it did so before the edits.
    const written = w.session.openDocument!.written;
    if (written !== source && counts.oracle < 150 && disagreements(source).length === 0) {
      counts.oracle++;
      for (const d of disagreements(written)) {
        failures.push(`${name}: Asciidoctor disagrees at ${d.line}: ${d.why}`);
      }
    }
  }
  assertEquals(failures.slice(0, 10), []);
  assert(counts.documents > 100, JSON.stringify(counts));
  assert(counts.accepted > counts.steps / 3, JSON.stringify(counts));
});
