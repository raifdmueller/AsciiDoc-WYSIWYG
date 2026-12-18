// #111: docToolchain v4 writes every page into one folder, while the sources link to each other by
// their paths in the repository. The published pages link to the built page, or to the file on
// GitHub; a link that leads nowhere fails the build.
// Reads: docToolchainConfig.groovy, web/index.html
import { assertEquals } from "@std/assert";
import { entryFiles, join, rewriteLinks } from "../scripts/publish-docs.ts";

const BLOB = "https://github.com/o/r/blob/main";
const built = new Set(["architecture", "specification-r0", "prd"]);
const repo = new Set([
  "src/docs/architecture/evaluation/findings.md",
  "src/docs/spec/r2/api/openapi.yaml",
  "src/docs/spec/r2/features/save.feature",
]);
const exists = (p: string) => repo.has(p);

Deno.test("#111: a link to a built document goes to its page, with its anchor", () => {
  const r = rewriteLinks(
    '<a href="../spec/r0/specification-r0.adoc#SUC-04">R0</a> <a href="../prd.adoc">PRD</a>',
    "architecture/architecture.adoc",
    built,
    exists,
    BLOB,
  );
  assertEquals(r.html, '<a href="specification-r0.html#SUC-04">R0</a> <a href="prd.html">PRD</a>');
  assertEquals(r.missing, []);
});

Deno.test("#111: a link to another file of the repository goes to GitHub", () => {
  const r = rewriteLinks(
    '<a href="evaluation/findings.md">F</a><a href="../spec/r2/api/openapi.yaml#x">API</a>',
    "architecture/architecture.adoc",
    built,
    exists,
    BLOB,
  );
  assertEquals(
    r.html,
    `<a href="${BLOB}/src/docs/architecture/evaluation/findings.md">F</a>` +
      `<a href="${BLOB}/src/docs/spec/r2/api/openapi.yaml#x">API</a>`,
  );
});

Deno.test("#111: web addresses, anchors, pictures and the demo stay as they are", () => {
  const html = '<a href="https://x.org/a.adoc">w</a><a href="#top">t</a>' +
    '<img src="images/a.svg"><a href="../">demo</a><a href="mailto:a@b.c">m</a>' +
    '<a href="../#doc=getting-started.adoc">a document of the demo</a>';
  const r = rewriteLinks(html, "index.adoc", built, exists, BLOB);
  assertEquals(r.html, html);
  assertEquals(r.missing, []);
});

Deno.test("#111: a link that leads nowhere is reported and left as it is", () => {
  const html = '<a href="../spec/r9/nothing.adoc">a</a><a href="gone.md">b</a>';
  const r = rewriteLinks(html, "architecture/architecture.adoc", built, exists, BLOB);
  assertEquals(r.html, html);
  assertEquals(r.missing, ["../spec/r9/nothing.adoc", "gone.md"]);
});

Deno.test("#111: the entry files come from docToolchainConfig.groovy, by page name", () => {
  const config = "inputFiles = [\n    [file: 'prd.adoc', formats: ['html']],\n" +
    "    [file: 'spec/r0/specification-r0.adoc',  formats: ['html']],\n]";
  assertEquals(
    entryFiles(config),
    new Map([["prd", "prd.adoc"], ["specification-r0", "spec/r0/specification-r0.adoc"]]),
  );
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
