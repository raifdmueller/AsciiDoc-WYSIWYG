/**
 * Fails when a Gherkin scenario has no test, or a test names a scenario that does not exist.
 * A test covers a scenario when its name contains "<feature file>: <scenario name>",
 * optionally followed by a suffix in parentheses.
 * Scenarios that need a later story are listed in PENDING with that story's issue.
 * Scenarios that a later release replaces are listed in REPLACED with the replacing scenario,
 * which must be tested instead.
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
  "r2/features/": [
    "edit-box.feature",
    "edit-table.feature",
    "add-image.feature",
    "edit-code.feature",
    "choose-version.feature",
    "fixes-r2.feature",
    "round-trip-r2.feature",
  ],
};
const FEATURES = Object.values(FEATURE_DIRS).flat();
const TEST_DIRS = ["../backend/", "../web/", "../e2e/"].map((d) => new URL(d, import.meta.url));

/** Scenarios that wait for a later story, with that story's issue. */
const PENDING: Record<string, string> = {
  "add-image.feature: Images show as pictures": "#76",
  "add-image.feature: Changing the description keeps the other attributes": "#76",
  "add-image.feature: Changing the title rewrites only the title line": "#76",
  "add-image.feature: An empty description gives a hint but is accepted": "#76",
  "add-image.feature: Insert an image of the project": "#77",
  "add-image.feature: Upload a new image and save it with the document in one commit": "#77",
  "add-image.feature: An existing name gets a number, nothing is overwritten": "#77",
  "add-image.feature: A new picture goes where the document's pictures are": "#77",
  "add-image.feature: A name taken meanwhile is renamed by the editor, not the backend": "#77",
  "add-image.feature: A photo with a location gives a hint": "#77",
  "add-image.feature: Files that are not pictures are refused": "#77",
  "add-image.feature: Files over the limit are refused": "#77",
  "add-image.feature: Scripts in an SVG file never run": "#76",
  "add-image.feature: Images that cannot be shown get a placeholder": "#76",
  "add-image.feature: Projects with Git LFS refuse uploads": "#77",
  "add-image.feature: An uploaded image survives a closed tab": "#77",
  "add-image.feature: An image added and removed again is not saved": "#77",
  "add-image.feature: A failed save leaves no image behind": "#77",
  "add-image.feature: A save whose working copy cannot take it over still counts as saved": "#77",
  "add-image.feature: Git attributes that would change a picture refuse the upload": "#77",
  "add-image.feature: New file names are made safe": "#77",
  "add-image.feature: The backend refuses unsafe new paths": "#77",
  "add-image.feature: Saves without a declared length are refused": "#74",
  "add-image.feature: No request carries the token in its address": "#76",
  "add-image.feature: A picture with too many pixels is refused": "#77",
  "add-image.feature: The upload asks the backend whether the name is free": "#77",
  "choose-version.feature: Both versions of an overlapping block show side by side": "#78",
  "choose-version.feature: The chosen versions are merged and shown before saving": "#78",
  "choose-version.feature: Keep mine for all": "#78",
  "choose-version.feature: The writer can keep a copy before choosing theirs": "#78",
  "choose-version.feature: A conflict inside a box covers the whole box": "#78",
  "choose-version.feature: Cancel returns to the conflict message": "#78",
  "choose-version.feature: Too many conflicts fall back to the conflict message": "#78",
  "choose-version.feature: An overlapping table shows as a table on both sides": "#78",
  "edit-box.feature: Boxes show their kind, title and content": "#69",
  "edit-box.feature: Editing a paragraph in a box changes only its line": "#69",
  "edit-box.feature: Lists inside a box behave as outside": "#69",
  "edit-box.feature: Backspace at the start of a box does not remove its border": "#69",
  "edit-box.feature: An edit across a box's border is refused": "#69",
  "edit-box.feature: Enter in an empty last paragraph leaves the box": "#69",
  "edit-box.feature: Insert a note around a paragraph": "#70",
  "edit-box.feature: The insert menu offers no box for a selection that reaches into a box": "#70",
  "edit-box.feature: The insert menu offers no third box level": "#70",
  "edit-box.feature: Changing a box's kind rewrites only its style line": "#70",
  "edit-box.feature: Removing a box keeps its content": "#70",
  "edit-box.feature: Removing a box with a title asks first": "#70",
  "edit-box.feature: An emptied box is not saved": "#69",
  "edit-box.feature: A section title inside a box stays read-only": "#69",
  "edit-box.feature: A box inserted around a box gets its own delimiter length": "#70",
  "edit-box.feature: An emptied box with a title keeps title and fences": "#69",
  "edit-box.feature: Undo of an inserted box is one step": "#70",
  "edit-code.feature: A code block shows in monospace with its language": "#71",
  "edit-code.feature: Code is written exactly as typed": "#71",
  "edit-code.feature: Enter and Tab insert a line and spaces": "#71",
  "edit-code.feature: Formatting is not offered in code": "#71",
  "edit-code.feature: Changing the language rewrites only the style line": "#71",
  "edit-code.feature: Insert a code block": "#71",
  "edit-code.feature: A line that would end the block is refused": "#71",
  "edit-code.feature: Code that Asciidoctor would change stays read-only": "#71",
  "edit-code.feature: A literal block offers no language": "#71",
  "edit-table.feature: A simple table shows as a table": "#72",
  "edit-table.feature: Editing a cell changes only its line": "#72",
  "edit-table.feature: A typed bar stays text": "#72",
  "edit-table.feature: Cell text can be bold": "#72",
  "edit-table.feature: Enter in a cell changes nothing": "#72",
  "edit-table.feature: Tab moves to the next cell and adds a row at the end": "#73",
  "edit-table.feature: Inserting a row keeps the table's layout": "#73",
  "edit-table.feature: A row in one-cell-per-line layout gets one line per cell": "#73",
  "edit-table.feature: Inserting a column updates every row and the cols attribute": "#73",
  "edit-table.feature: Deleting a column updates every row and the cols attribute": "#73",
  "edit-table.feature: Deleting the first body row keeps the implicit header": "#73",
  "edit-table.feature: The menu protects the last row and the header row": "#73",
  "edit-table.feature: Insert a new table": "#73",
  "edit-table.feature: Delete a table with its title": "#73",
  "edit-table.feature: Tables outside the simple subset stay read-only": "#72",
  "edit-table.feature: A cell the editor cannot read is locked, its neighbours are not": "#72",
  "edit-table.feature: A word that looks like a cell specifier gets a space before the bar": "#72",
  "edit-table.feature: A cell over several lines keeps its line breaks": "#72",
  "edit-table.feature: A table at its limit does not grow": "#73",
  "edit-table.feature: Pasting into a cell never adds rows or cells": "#72",
  "edit-table.feature: Undo restores a deleted column": "#73",
  "fixes-r2.feature: A plus sign between words keeps a list editable": "#57",
  "fixes-r2.feature: Input while saving does not reach the screen": "#41",
  "fixes-r2.feature: A refused Back keeps the browser history": "#42",
  "fixes-r2.feature: A draft that cannot be stored after a merge gives a warning": "#43",
  "fixes-r2.feature: A link with an unusual target is marked": "#46",
  "fixes-r2.feature: No paragraph can be typed between blocks of one list": "#60",
  "fixes-r2.feature: A Markdown-style quote stays read-only": "#61",
  "round-trip-r2.feature: Every corpus document reads and writes back unchanged with the R2 subset":
    "#79",
  "round-trip-r2.feature: The reader agrees with Asciidoctor on boxes and tables": "#72",
  "round-trip-r2.feature: Random edits inside boxes stay local and correct": "#69",
  "round-trip-r2.feature: Random table edits stay local and correct": "#73",
  "round-trip-r2.feature: Random code edits are written byte for byte": "#71",
  "round-trip-r2.feature: Random description edits keep the other image attributes": "#76",
  "round-trip-r2.feature: Random command sequences keep the document readable": "#79",
};

/** Scenarios that a later release replaces, with the scenario that replaces them. */
const REPLACED: Record<string, string> = {
  // R1 01-scope.adoc narrows REQ-006: every document body offers a place to type (REQ-051).
  "open-document.feature: A document without plain paragraphs is read-only":
    "structure-text.feature: Only a document that shows nothing but its title shows the hint M-04",
};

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
for (const [old, replacement] of Object.entries(REPLACED)) {
  if (!scenarios.includes(old)) problems.push(`replaced entry names an unknown scenario: ${old}`);
  if (!scenarios.includes(replacement)) {
    problems.push(`replacement names an unknown scenario: ${replacement}`);
  }
  if (cited.has(old)) problems.push(`replaced scenario still has a test: ${old}`);
}
for (const s of scenarios) {
  if (s in REPLACED) continue;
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
  `${scenarios.length - pending.length - Object.keys(REPLACED).length} scenarios tested, ` +
    `${Object.keys(REPLACED).length} replaced, ${pending.length} pending: ` +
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
