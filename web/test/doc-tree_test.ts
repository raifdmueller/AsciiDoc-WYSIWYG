// UC-06, REQ-068, REQ-087: the folder tree of the listed documents, as a model without the DOM.
import { assertEquals } from "@std/assert";
import { DocTree, foldersTo, type TreeKey, treeKey, type TreeRow } from "../src/doc-tree.ts";

const PATHS = ["README.adoc", "docs/guide.adoc", "docs/api/index.adoc", "Zeta.adoc", "a/b.adoc"];
const tree = DocTree.from(PATHS);

/** Rows as indented names, folders with "+" (closed) or "-" (open), drafts with "*". */
const shown = (rows: TreeRow[]) =>
  rows.map((r) =>
    "  ".repeat(r.depth) + (r.kind === "folder" ? (r.open ? "- " : "+ ") : "") + r.name +
    (r.draft ? " *" : "")
  );

const view = (over: Partial<Parameters<DocTree["rows"]>[0]> = {}) => ({
  expanded: new Set<string>(),
  filter: "",
  drafts: new Set<string>(),
  ...over,
});

Deno.test("open-from-tree.feature: The tree opens with folders collapsed", () => {
  assertEquals(shown(tree.rows(view())), ["+ a", "+ docs", "README.adoc", "Zeta.adoc"]);
  assertEquals(shown(tree.rows(view({ expanded: new Set(["docs"]) }))), [
    "+ a",
    "- docs",
    "  + api",
    "  guide.adoc",
    "README.adoc",
    "Zeta.adoc",
  ]);
});

Deno.test("REQ-068: folders that lead to the current document are open", () => {
  assertEquals([...foldersTo("docs/api/index.adoc")], ["docs", "docs/api"]);
  assertEquals([...foldersTo("README.adoc")], []);
  assertEquals(shown(tree.rows(view({ expanded: foldersTo("docs/api/index.adoc") }))), [
    "+ a",
    "- docs",
    "  - api",
    "    index.adoc",
    "  guide.adoc",
    "README.adoc",
    "Zeta.adoc",
  ]);
});

Deno.test("open-from-tree.feature: Filtering by name opens the matching folders", () => {
  assertEquals(shown(tree.rows(view({ filter: "GUI" }))), ["- docs", "  guide.adoc"]);
  // The filter matches the whole path, so a folder name finds its documents.
  assertEquals(shown(tree.rows(view({ filter: "api/" }))), ["- docs", "  - api", "    index.adoc"]);
  assertEquals(tree.rows(view({ filter: "nothing" })), []);
  // Ignoring case both ways, and the spaces around the typed text.
  assertEquals(shown(tree.rows(view({ filter: " readme " }))), ["README.adoc"]);
});

Deno.test("open-from-tree.feature: Documents with drafts are marked", () => {
  const rows = tree.rows(
    view({ expanded: new Set(["docs"]), drafts: new Set(["docs/guide.adoc"]) }),
  );
  assertEquals(shown(rows).filter((r) => r.endsWith("*")), ["  guide.adoc *"]);
});

Deno.test("open-from-tree.feature: File names are shown as text", () => {
  // REQ-087: names that look like object properties are ordinary keys.
  const t = DocTree.from([
    "__proto__/x.adoc",
    "constructor.adoc",
    "<img src=x onerror=alert(1)>.adoc",
  ]);
  assertEquals(shown(t.rows(view({ expanded: new Set(["__proto__"]) }))), [
    "- __proto__",
    "  x.adoc",
    "<img src=x onerror=alert(1)>.adoc",
    "constructor.adoc",
  ]);
});

Deno.test("REQ-068: names sort by name, folders first, case-insensitively", () => {
  const t = DocTree.from(["b.adoc", "A.adoc", "c/x.adoc", "B/y.adoc", "a.adoc", "Z/z.adoc"]);
  assertEquals(shown(t.rows(view())), ["+ B", "+ c", "+ Z", "A.adoc", "a.adoc", "b.adoc"]);
});

Deno.test("REQ-068: the tree can be used with the keyboard alone", () => {
  const rows = tree.rows(view({ expanded: new Set(["docs"]) }));
  const at = (path: string) => rows.find((r) => r.path === path)!.key;
  const doc = (p: string) => treeKey("document", p);
  const folder = (p: string) => treeKey("folder", p);
  const move = (focus: TreeKey | null, key: string) => tree.key(rows, focus, key);
  assertEquals(move(null, "ArrowDown"), { focus: folder("a") });
  assertEquals(move(at("a"), "ArrowDown"), { focus: folder("docs") });
  assertEquals(move(at("a"), "ArrowUp"), null);
  assertEquals(move(at("a"), "ArrowRight"), { expand: "a" });
  assertEquals(move(at("docs"), "ArrowRight"), { focus: folder("docs/api") });
  assertEquals(move(at("docs"), "ArrowLeft"), { collapse: "docs" });
  assertEquals(move(at("docs/guide.adoc"), "ArrowLeft"), { focus: folder("docs") });
  assertEquals(move(at("README.adoc"), "ArrowLeft"), null);
  assertEquals(move(at("docs/guide.adoc"), "Enter"), { choose: "docs/guide.adoc" });
  assertEquals(move(at("a"), "Enter"), { expand: "a" });
  assertEquals(move(at("docs"), "Enter"), { collapse: "docs" });
  assertEquals(move(at("docs"), "Home"), { focus: folder("a") });
  assertEquals(move(at("a"), "End"), { focus: doc("Zeta.adoc") });
  assertEquals(move(at("Zeta.adoc"), "ArrowDown"), null);
  assertEquals(move(at("Zeta.adoc"), "x"), null);
  assertEquals(move(at("README.adoc"), "ArrowRight"), null);
  assertEquals(move(null, "Enter"), null);
  assertEquals(move(null, "Home"), { focus: folder("a") });
});
