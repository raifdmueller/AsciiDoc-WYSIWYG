// BR-52, BR-72, D-R3-13: the note for a developer after a refused publish.
// Reads: src/docs/spec/r3/_06-supplementary.adoc
import { assertEquals, assertStringIncludes } from "@std/assert";
import { refusedPublishNote } from "../src/developer-note.ts";

const FACTS = {
  documents: ["guide.adoc", "intro.adoc"],
  branch: "asciidoc-editor/2026-12-19-guide",
  remote: "github.com/acme/docs.git",
  commit: "0123456789abcdef0123456789abcdef01234567",
};

Deno.test("BR-72: the note names documents, branch, remote, short commit and the next step", () => {
  assertEquals(
    refusedPublishNote(FACTS),
    "Hello, the branch I usually publish to is protected, so my changes to guide.adoc, intro.adoc are on branch asciidoc-editor/2026-12-19-guide of github.com/acme/docs.git, commit 0123456.\n" +
      "Please merge this branch or tell me what to change.\n",
  );
});

Deno.test("D-R3-13: the note is the variant of the specification, with its placeholders filled", async () => {
  const spec = await Deno.readTextFile(
    new URL("../../src/docs/spec/r3/_06-supplementary.adoc", import.meta.url),
  );
  const variant = /variant after a refused publish\n----\n([\s\S]*?)----/.exec(spec)![1];
  const filled = variant
    .replace("{documents}", FACTS.documents.join(", "))
    .replace("{branch}", FACTS.branch)
    .replace("{remote}", FACTS.remote)
    .replace("{short commit}", FACTS.commit.slice(0, 7));
  assertEquals(refusedPublishNote(FACTS), filled);
  assertStringIncludes(variant, "{remote}");
});
