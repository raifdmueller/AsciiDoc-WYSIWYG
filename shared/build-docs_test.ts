// Retro of PR #127: Asciidoctor reports a broken table or a wrong list number only in the build
// log, and the build still succeeds. The documentation build fails on every such message.
import { assertEquals } from "@std/assert";
import { asciidoctorProblems } from "../scripts/build-docs.ts";

const HEADER = "Dec 18, 2026 9:23:57 PM uri:classloader:/gems/asciidoctor-2.0.23/lib/asciidoctor/";

Deno.test("Asciidoctor's warnings and errors in the build log are problems", () => {
  const log = [
    "Processing: prd.adoc",
    `${HEADER}parser.rb parse_list_item`,
    "WARNING: prd.adoc: line 344: list item index: expected A, got B",
    `${HEADER}reader.rb preprocess_include_directive`,
    "SEVERE: prd.adoc: line 346: include file not found: /x/missing-file.adoc",
    `${HEADER}document.rb parse`,
    "SEVERE: 07-supplementary.adoc: line 224: dropping cells from incomplete row detected end of table",
    "  -> build/html5/prd.html (59.2 KB)",
  ].join("\n");
  assertEquals(asciidoctorProblems(log), [
    "WARNING: prd.adoc: line 344: list item index: expected A, got B",
    "SEVERE: prd.adoc: line 346: include file not found: /x/missing-file.adoc",
    "SEVERE: 07-supplementary.adoc: line 224: dropping cells from incomplete row detected end of table",
  ]);
});

Deno.test("a clean build log has no problems, whatever the tools around Asciidoctor say", () => {
  const log = [
    "dtcw 0.60",
    "Caution: Your JAVA_HOME setting is overriden by DTCs own JDK install (for this execution)",
    "Picked up JAVA_TOOL_OPTIONS: -Dwarning=off",
    "AsciidoctorJ 2.5.13 ready (with diagram support)",
    "Processing: index.adoc",
    "  -> build/html5/index.html (32.9 KB)",
    "HTML generation completed successfully.",
  ].join("\n");
  assertEquals(asciidoctorProblems(log), []);
});

Deno.test("Windows line ends do not hide a problem", () => {
  assertEquals(
    asciidoctorProblems("x\r\nWARNING: a.adoc: line 1: section title out of sequence\r\n"),
    [
      "WARNING: a.adoc: line 1: section title out of sequence",
    ],
  );
});
