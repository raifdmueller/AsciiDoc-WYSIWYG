/**
 * Fails when a Gherkin scenario has no test, or a test names a scenario that does not exist.
 * A test covers a scenario when its name contains "<feature file>: <scenario name>",
 * optionally followed by a suffix in parentheses.
 * Scenarios that need a later story are listed in PENDING with that story's issue.
 */

const SPEC = new URL("../src/docs/spec/", import.meta.url);
const FEATURE_DIRS: Record<string, string[]> = {
  "r0/features/": [
    "start-backend.feature",
    "api-security.feature",
    "open-document.feature",
    "edit-paragraph.feature",
    "round-trip.feature",
    "save-wiki-mode.feature",
  ],
  "r1/features/": [
    "structure-text.feature",
    "format-text.feature",
    "edit-list.feature",
    "open-from-tree.feature",
    "auto-merge.feature",
    "round-trip-r1.feature",
  ],
};
const FEATURES = Object.values(FEATURE_DIRS).flat();
const TEST_DIRS = ["../backend/", "../web/", "../e2e/"].map((d) => new URL(d, import.meta.url));

/** R1 scenarios wait for the stories of epic #26. */
const PENDING: Record<string, string> = Object.fromEntries([
  ...waitFor("#27", "auto-merge.feature", [
    "The conflict answer carries the latest version",
    "No latest version while the working copy has other changes",
  ]),
  ...waitFor("#27", "open-from-tree.feature", [
    "The list holds tracked documents only",
    "Paths that are not valid UTF-8 are not listed",
    "The document list needs the access token",
  ]),
  ...waitFor("#28", "format-text.feature", [
    "Editing text next to formatting keeps the formatting's bytes",
    "A link target is never navigable",
    "An inline atom is shown read-only and deleted as a whole",
    "Typing inside an inline atom is refused",
    "Typed markup stays text",
    "Writer fuzz set",
  ]),
  ...waitFor("#28", "round-trip-r1.feature", [
    "Every corpus document reads and writes back unchanged",
    "The inline reader agrees with Asciidoctor",
    "The canonical writer survives fuzzing",
    "Text-only edits are byte-identical to R0",
    "The inline reader runs in linear time",
  ]),
  ...waitFor("#28", "structure-text.feature", [
    "An edit that would not read back is refused",
    "A paragraph larger than 64 KiB is read-only",
  ]),
  ...waitFor("#20", "round-trip-r1.feature", [
    "Keystrokes stay fast in a large document",
  ]),
  ...waitFor("#29", "round-trip-r1.feature", [
    "Random structural edits stay local and correct",
    "Changed lines stay within the budget",
  ]),
  ...waitFor("#29", "structure-text.feature", [
    "Enter splits a paragraph and the diff stays local",
    "Enter at the end of a paragraph creates an empty paragraph",
    "Backspace at the start of a paragraph joins it to the one before",
    "Backspace after a read-only block changes nothing",
    "Edits that touch a read-only block are refused",
    "Typing between two read-only blocks creates a paragraph",
    "Pasted lines become paragraphs and stay literal",
    "An empty paragraph is not saved",
    "Undo and redo cover structure edits, also after a save",
    "Two blocks with the same origin id are written as kept and new",
    "Enter at the start of a paragraph inserts an empty paragraph before it",
    "Blocks separated by a hidden comment are not joined",
    "A paragraph typed after a hidden block goes before the next shown block",
    "Pasting lines in the middle of a paragraph",
    "Pasting more than 5,000 lines is refused",
    "Undo after a save changes only the lines the undo touches",
    "Undo keeps the last 200 edits",
  ]),
  ...waitFor("#30", "format-text.feature", [
    "The toolbar names every control with its shortcut",
    "Controls are disabled in read-only parts",
    "Shortcuts do not trigger the browser's own action",
  ]),
  ...waitFor("#31", "format-text.feature", [
    "Making a word bold changes one line",
    "Bold inside a word uses the unconstrained form",
    "Removing formatting from a formatted word",
    "Adding a link",
    "Invalid link input keeps the dialog open",
    "Underscores in a new web address are percent-encoded",
    "A link removes other formatting from its text",
    "Link is disabled for a selection with an inline atom",
    "Formatting is disabled inside link text",
    "Markup characters cannot be typed into link text",
    "Removing a link keeps its text",
    "Bold around an inline atom",
    "A link starts at the start of a word",
  ]),
  ...waitFor("#31", "round-trip-r1.feature", [
    "Random formatting edits render as shown",
  ]),
  ...waitFor("#32", "round-trip-r1.feature", [
    "Random heading, list kind and hidden-block edits stay local and correct",
  ]),
  ...waitFor("#32", "structure-text.feature", [
    "A paragraph becomes a heading",
    "A heading becomes a paragraph again",
    "Changing a heading's text keeps its old ID",
    "A heading with an explicit ID gets no anchor line",
    "The document title stays read-only",
    "Enter at the start of a heading keeps the heading",
    "A paragraph of two lines becomes a heading of one line",
    "Normal text is not offered when the next heading would skip a level",
    "A join that would make the next heading skip a level is refused",
    "Heading metadata stays with its heading",
    "An emptied heading is not saved",
    "A heading with closing markers stays read-only",
    "A heading with an anchor line can change level but not become text",
    "A heading whose ID cannot be derived is read-only",
    "Derived section IDs agree with Asciidoctor",
  ]),
  ...waitFor("#33", "edit-list.feature", [
    "Enter adds an item and keeps the list's markers",
    "Tab indents an item by one level",
    "Tab cannot skip a level",
    "Enter in an empty top-level item ends the list",
    "A paragraph becomes a numbered list, kept apart from the bulleted list",
    "Bulleted list on an item turns it into a paragraph",
    "Backspace at the start of a nested item outdents it",
    "Neighbouring lists of the same kind are joined",
    "Shift+Tab at level 1 moves the nested items into a list after the paragraph",
    "Numbered list on one item splits the list",
    "Lists that become the same kind are joined and lose their separator",
    "Lists separated by a comment stay apart",
    "Delete at the end of the last item joins the next paragraph into it",
    "Lists outside the simple subset stay read-only",
  ]),
  ...waitFor("#34", "open-from-tree.feature", [
    "The tree opens with folders collapsed",
    "Filtering by name opens the matching folders",
    "Switching documents keeps unsaved text as a draft",
    "The editor stays when the draft cannot be stored",
    "A document that cannot be loaded keeps the current one open",
    "A save that ends in a conflict keeps the writer on the document",
    "Documents with drafts are marked",
    "Large projects list the first 10,000 documents",
    "Paths are encoded in the address",
    "File names are shown as text",
  ]),
  ...waitFor("#18", "auto-merge.feature", [
    "Changes in different blocks are merged and shown before saving",
    "The text is read-only while the editor merges",
    "A merge starts an empty undo history",
    "Changes to the same block are a conflict",
    "Identical changes are taken once",
    "An insertion next to a changed block is a conflict",
    "Deleting a block next to a changed block is a conflict",
    "Deleting a block away from the other change is merged",
    "A deleted document cannot be merged",
    "Large documents are not merged",
    "A latest version whose revision does not match is not merged",
    "Identical paragraphs are merged into the right place",
    "A merge that would lose or duplicate a block fails",
    "Merge invariant on the corpus",
  ]),
]);

function waitFor(issue: string, feature: string, names: string[]): [string, string][] {
  return names.map((name) => [`${feature}: ${name}`, issue]);
}

const scenarios: string[] = [];
for (const [dir, features] of Object.entries(FEATURE_DIRS)) {
  for (const feature of features) {
    const text = await Deno.readTextFile(new URL(dir + feature, SPEC));
    for (const m of text.matchAll(/^\s*Scenario(?: Outline)?:\s*(.+?)\s*$/gm)) {
      scenarios.push(`${feature}: ${m[1]}`);
    }
  }
}

let tests = "";
for (const dir of TEST_DIRS) tests += await readTests(dir);

const cited = new Set(
  // A suffix in parentheses, e.g. " (browser)", marks a second test of the same scenario.
  [...tests.matchAll(/["`]((?:[\w-]+)\.feature: [^"`]+)["`]/g)].map((m) =>
    m[1].replace(/ \([^)]*\)$/, "")
  ),
);
const problems: string[] = [];
for (const key of Object.keys(PENDING)) {
  if (!scenarios.includes(key)) problems.push(`pending entry names an unknown scenario: ${key}`);
}
for (const s of scenarios) {
  const covered = cited.has(s);
  if (!covered && !(s in PENDING)) problems.push(`no test: ${s}`);
  if (covered && s in PENDING) {
    problems.push(`tested but still pending (remove from PENDING): ${s}`);
  }
}
for (const c of cited) {
  if (FEATURES.some((f) => c.startsWith(f)) && !scenarios.includes(c)) {
    problems.push(`test names an unknown scenario: ${c}`);
  }
}

const pending = scenarios.filter((s) => s in PENDING);
console.log(
  `${scenarios.length - pending.length} scenarios tested, ${pending.length} pending: ` +
    pending.map((s) => `${s} (${PENDING[s]})`).join("; "),
);
if (problems.length > 0) {
  console.error(problems.join("\n"));
  Deno.exit(1);
}

async function readTests(dir: URL): Promise<string> {
  let text = "";
  for await (const entry of Deno.readDir(dir)) {
    const url = new URL(entry.name + (entry.isDirectory ? "/" : ""), dir);
    if (entry.isDirectory && entry.name !== "dist") text += await readTests(url);
    else if (entry.name.endsWith("_test.ts")) text += await Deno.readTextFile(url);
  }
  return text;
}
