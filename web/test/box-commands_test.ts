// UC-07, BR-33, BR-34, REQ-094 to REQ-096: new boxes, kind changes and removed boxes in the final
// sequence. Every result passes the self-check of SUC-07 and Asciidoctor's reading.
import { assertEquals } from "@std/assert";
import { classifier, classify } from "../src/model/classifier.ts";
import type {
  AdmonitionLabel,
  BoxKind,
  FinalSequence,
  SequenceItem,
} from "../src/model/document.ts";
import { readsBackWhole } from "../src/model/self-check.ts";
import { SourceWriter } from "../src/model/serializer.ts";
import { disagreements } from "./oracle.ts";
import { textRuns } from "./runs.ts";
import { editorSequence } from "../src/editor-view.ts";
import { openedInEditor } from "./editor-harness.ts";

function base(source: string): SequenceItem[] {
  return new SourceWriter(source, classify(source)).sequenceFor(new Map());
}

function write(source: string, sequence: FinalSequence): string | null {
  const blocks = classify(source);
  const writer = new SourceWriter(source, blocks);
  const plan = writer.plan(sequence);
  if (plan === null) return null;
  const written = writer.writePlan(plan);
  if (written === null) return null;
  if (!readsBackWhole(classifier, source, blocks, writer, plan)) return null;
  assertEquals(disagreements(written), []);
  return written;
}

type Fence = Extract<SequenceItem, { fence: number | null }>;
const isFence = (it: SequenceItem): it is Fence => "fence" in it;

/** The base sequence with the box whose opening fence is the `n`th fence item made `box`/`label`. */
function changed(source: string, n: number, box: BoxKind, label: AdmonitionLabel | null) {
  const s = base(source);
  const fences = s.flatMap((it, i) => isFence(it) ? [i] : []);
  const open = fences.filter((i) => (s[i] as Fence).side === "open")[n];
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    const it = s[i];
    if (!isFence(it)) continue;
    depth += it.side === "open" ? 1 : -1;
    s[i] = { ...it, box, label };
    if (depth === 0) break;
  }
  return s;
}

Deno.test("BR-31: the base sequence holds the fences with their kind", () => {
  const s = base("[NOTE]\n====\nX.\n====\n");
  assertEquals(s[0], { fence: 0, side: "open", box: "admonition", label: "NOTE" });
  assertEquals(s[2], { fence: 2, side: "close", box: "admonition", label: "NOTE" });
});

Deno.test("edit-box.feature: Changing a box's kind rewrites only its style line", () => {
  const source = "Intro.\n\n[WARNING]\n.Careful\n====\nBack up first.\n====\n";
  assertEquals(
    write(source, changed(source, 0, "admonition", "CAUTION")),
    source.replace("[WARNING]", "[CAUTION]"),
  );
});

Deno.test("BR-34: a kind change keeps the style line's other attributes", () => {
  const source = "[NOTE#n.role]\n====\nX.\n====\n";
  assertEquals(
    write(source, changed(source, 0, "admonition", "TIP")),
    "[TIP#n.role]\n====\nX.\n====\n",
  );
  const named = "[NOTE,role=r]\n====\nX.\n====\n";
  assertEquals(write(named, changed(named, 0, "example", null)), "[role=r]\n====\nX.\n====\n");
});

Deno.test("BR-34: an admonition becomes an example by losing its style", () => {
  const source = "Intro.\n\n.T\n[NOTE]\n====\nX.\n====\n";
  assertEquals(
    write(source, changed(source, 0, "example", null)),
    "Intro.\n\n.T\n====\nX.\n====\n",
  );
  const short = "[NOTE.role]\n====\nX.\n====\n";
  assertEquals(write(short, changed(short, 0, "example", null)), "[.role]\n====\nX.\n====\n");
});

Deno.test("BR-34: between families both delimiters change", () => {
  const source = "Intro.\n\n[NOTE]\n====\nX.\n====\n";
  assertEquals(write(source, changed(source, 0, "sidebar", null)), "Intro.\n\n****\nX.\n****\n");
  const side = "Intro.\n\n.T\n****\nX.\n****\n";
  assertEquals(
    write(side, changed(side, 0, "admonition", "TIP")),
    "Intro.\n\n.T\n[TIP]\n====\nX.\n====\n",
  );
  const example = "Intro.\n\n[example]\n====\nX.\n====\n";
  assertEquals(write(example, changed(example, 0, "sidebar", null)), "Intro.\n\n****\nX.\n****\n");
});

Deno.test("BR-33: a changed delimiter differs from the box around it and the boxes inside it", () => {
  const source = "****\nA.\n\n====\nB.\n====\n****\n";
  assertEquals(
    write(source, changed(source, 0, "example", null)),
    "=====\nA.\n\n====\nB.\n====\n=====\n",
  );
  const inner = "====\nA.\n\n****\nB.\n****\n====\n";
  assertEquals(
    write(inner, changed(inner, 1, "admonition", "NOTE")),
    "====\nA.\n\n[NOTE]\n=====\nB.\n=====\n====\n",
  );
});

Deno.test("REQ-135: fences that do not pair are refused", () => {
  const source = "Intro.\n\n====\nX.\n====\n";
  const s = base(source);
  const close = s.findIndex((it) => isFence(it) && it.side === "close");
  s[close] = { ...(s[close] as Fence), box: "sidebar" };
  assertEquals(write(source, s), null);
});

Deno.test("REQ-082, BR-34: the Session takes a kind change over while typing", async () => {
  const w = await openedInEditor("Intro.\n\n[NOTE]\n====\nX.\n====\n");
  const shown = editorSequence(w.state.doc).map((it) =>
    "fence" in it ? { ...it, label: "TIP" as const } : it
  );
  assertEquals(w.session.edit(shown).accepted, true);
  assertEquals(w.session.isDirty, true);
  assertEquals(await w.save(), "Intro.\n\n[TIP]\n====\nX.\n====\n");
});

Deno.test("REQ-096: two neighbouring boxes do not merge by losing the fences between them", () => {
  const source = "====\nA.\n====\n\n====\nB.\n====\n";
  const s = base(source);
  const fences = s.flatMap((it, i) => isFence(it) ? [i] : []);
  assertEquals(write(source, s.filter((_, i) => i !== fences[1] && i !== fences[2])), null);
});

const fence = (side: "open" | "close", box: BoxKind, label: AdmonitionLabel | null = null) =>
  ({ fence: null, side, box, label }) as SequenceItem;

/** The base sequence with a new box of `box` around the items from `from` to `to` (indices). */
function wrapped(
  source: string,
  from: number,
  to: number,
  box: BoxKind,
  label: AdmonitionLabel | null = null,
) {
  const s = base(source);
  s.splice(to + 1, 0, fence("close", box, label));
  s.splice(from, 0, fence("open", box, label));
  return s;
}

/** The base sequence without the `n`th box's fences. */
function unwrapped(source: string, n: number) {
  const s = base(source);
  const open = s.flatMap((it, i) => isFence(it) && it.side === "open" ? [i] : [])[n];
  let depth = 0;
  let close = open;
  for (let i = open; i < s.length; i++) {
    const it = s[i];
    if (!isFence(it)) continue;
    depth += it.side === "open" ? 1 : -1;
    if (depth === 0) {
      close = i;
      break;
    }
  }
  return s.filter((_, i) => i !== open && i !== close);
}

Deno.test("edit-box.feature: Insert a note around a paragraph", () => {
  const source = "Intro.\n\nMore.\n";
  assertEquals(
    write(source, wrapped(source, 0, 0, "admonition", "TIP")),
    "[TIP]\n====\nIntro.\n====\n\nMore.\n",
  );
  assertEquals(write(source, wrapped(source, 1, 1, "sidebar")), "Intro.\n\n****\nMore.\n****\n");
});

Deno.test("REQ-094: a new box holds several neighbouring blocks, edited ones included", () => {
  const source = "Intro.\n\nOne.\n\n* a\n* b\n\nEnd.\n";
  const s = wrapped(source, 1, 3, "example");
  s[2] = { paragraph: 1, runs: textRuns("One more.") };
  assertEquals(write(source, s), "Intro.\n\n====\nOne more.\n\n* a\n* b\n====\n\nEnd.\n");
});

Deno.test("edit-box.feature: A box inserted around a box gets its own delimiter length", () => {
  const source = "Intro.\n\n====\nInner.\n====\n";
  assertEquals(
    write(source, wrapped(source, 0, 3, "example")),
    "=====\nIntro.\n\n====\nInner.\n====\n=====\n",
  );
});

Deno.test("BR-33: a new box inside a box gets a delimiter the box around it does not use", () => {
  const source = "====\nA.\n\nB.\n====\n";
  assertEquals(
    write(source, wrapped(source, 2, 2, "admonition", "NOTE")),
    "====\nA.\n\n[NOTE]\n=====\nB.\n=====\n====\n",
  );
});

Deno.test("BR-33: a new box that stays empty is not written", () => {
  const source = "Intro.\n";
  const s = base(source);
  s.push(fence("open", "sidebar"), { paragraph: null, runs: [] }, fence("close", "sidebar"));
  assertEquals(write(source, s), source);
  s[2] = { paragraph: null, runs: textRuns("New.") };
  assertEquals(write(source, s), "Intro.\n\n****\nNew.\n****\n");
});

Deno.test("edit-box.feature: Removing a box keeps its content", () => {
  const source = "Intro.\n\n****\nSide note.\n****\n\nEnd.\n";
  assertEquals(write(source, unwrapped(source, 0)), "Intro.\n\nSide note.\n\nEnd.\n");
  const titled = "Intro.\n\n[WARNING]\n.Careful\n====\nBack up first.\n\n* one\n====\n";
  assertEquals(write(titled, unwrapped(titled, 0)), "Intro.\n\nBack up first.\n\n* one\n");
  const first = "****\nSide note.\n****\n\nEnd.\n";
  assertEquals(write(first, unwrapped(first, 0)), "Side note.\n\nEnd.\n");
});

Deno.test("REQ-096: removing a box inside a box keeps the outer box", () => {
  const source = "====\nA.\n\n****\nB.\n****\n====\n";
  assertEquals(write(source, unwrapped(source, 1)), "====\nA.\n\nB.\n====\n");
  assertEquals(write(source, unwrapped(source, 0)), "A.\n\n****\nB.\n****\n");
});
