// #111, #145: docToolchain v4 builds a microsite that keeps the folders of src/docs, while the
// sources link to each other by their paths in the repository. The published pages link to the
// built page, or to the file on GitHub; a link that leads nowhere fails the build.
// Reads: web/index.html
import { assertEquals } from "@std/assert";
import { join, rewriteLinks, sourceOf } from "../scripts/publish-docs.ts";

const BLOB = "https://github.com/o/r/blob/main";
/** Files of the built site, relative to its root. */
const site = new Set([
  "index.html",
  "prd.html",
  "architecture/architecture.html",
  "spec/r0/specification-r0.html",
  "reviews/R3-spec-review.html",
  "css/theme.css",
  "images/bs-context.svg",
]);
const built = (p: string) => site.has(p);
const repo = new Set([
  "src/docs/prd.adoc",
  "src/docs/architecture/evaluation/findings.adoc.txt",
  "src/docs/spec/r2/api/openapi.yaml",
  "src/docs/reviews/R3-spec-review.md",
  "backend/src/cli/serve.ts",
]);
const exists = (p: string) => repo.has(p);

Deno.test("#145: a link to a built document goes to its page at the same place, with its anchor", () => {
  const r = rewriteLinks(
    '<a href="../spec/r0/specification-r0.adoc#SUC-04">R0</a> <a href="../prd.adoc">PRD</a>' +
      '<a href="../reviews/R3-spec-review.md">review</a>',
    "architecture/architecture.html",
    built,
    exists,
    BLOB,
  );
  assertEquals(
    r.html,
    '<a href="../spec/r0/specification-r0.html#SUC-04">R0</a> <a href="../prd.html">PRD</a>' +
      '<a href="../reviews/R3-spec-review.html">review</a>',
  );
  assertEquals(r.missing, []);
});

Deno.test("#111: a link to another file of the repository goes to GitHub", () => {
  const r = rewriteLinks(
    '<a href="../spec/r2/api/openapi.yaml#x">API</a><a href="../../../backend/src/cli/serve.ts">CLI</a>',
    "architecture/architecture.html",
    built,
    exists,
    BLOB,
  );
  assertEquals(
    r.html,
    `<a href="${BLOB}/src/docs/spec/r2/api/openapi.yaml#x">API</a>` +
      `<a href="${BLOB}/backend/src/cli/serve.ts">CLI</a>`,
  );
  assertEquals(r.missing, []);
});

Deno.test("#111: web addresses, anchors, files of the site and the demo stay as they are", () => {
  const html = '<a href="https://x.org/a.adoc">w</a><a href="#top">t</a>' +
    '<link href="../css/theme.css"><a href="../images/bs-context.svg">p</a>' +
    '<a href="../">demo</a><a href="mailto:a@b.c">m</a>' +
    '<a href="../#doc=getting-started.adoc">a document of the demo</a>';
  const r = rewriteLinks(html, "spec/index.html", built, exists, BLOB);
  assertEquals(r.html, html);
  assertEquals(r.missing, []);
});

Deno.test("#111: a link that leads nowhere is reported and left as it is", () => {
  const html =
    '<a href="../spec/r9/nothing.adoc">a</a><a href="gone.md">b</a><a href="x.png">c</a>';
  const r = rewriteLinks(html, "architecture/architecture.html", built, exists, BLOB);
  assertEquals(r.html, html);
  assertEquals(r.missing, ["../spec/r9/nothing.adoc", "gone.md", "x.png"]);
});

Deno.test("#145: a page of the site is built from a document of src/docs; theme pages are not", () => {
  assertEquals(sourceOf("prd.html", exists), "src/docs/prd.adoc");
  assertEquals(
    sourceOf("reviews/R3-spec-review.html", exists),
    "src/docs/reviews/R3-spec-review.md",
  );
  assertEquals(sourceOf("search.html", exists), null);
  assertEquals(sourceOf("css/theme.css", exists), null);
});

Deno.test("#111: the demo banner links the documentation next to it", async () => {
  const { demoPage } = await import("../scripts/build-demo.ts");
  const page = demoPage(await Deno.readTextFile(new URL("../web/index.html", import.meta.url)));
  assertEquals(page.match(/<a id="demo-docs" href="docs\/">[^<]+<\/a>/)?.length, 1);
});

Deno.test("#111: joined paths keep an absolute start, so the check works with any output folder", () => {
  assertEquals(join("/home/u/site", "pictures/a.png"), "/home/u/site/pictures/a.png");
  assertEquals(join("site", "../x/a.png"), "x/a.png");
  assertEquals(join("/a", "../../b"), "/b");
});
