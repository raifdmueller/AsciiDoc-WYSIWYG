// BR-52, BR-72, BR-77, D-R3-13: the note for a developer after a refused publish and a hand-over.
// Reads: src/docs/spec/r3/_06-supplementary.adoc
import { assertEquals, assertStringIncludes } from "@std/assert";
import { handoverNote, M46, refusedPublishNote } from "../src/developer-note.ts";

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

const HANDOVER = {
  documents: ["docs/index.adoc"],
  branch: "asciidoc-editor/handover/2026-12-19-index",
  remote: "github.com/acme/docs.git",
  commit: "fedcba9876543210fedcba9876543210fedcba98",
  parentFound: true,
};

Deno.test("BR-77, D-R3-13: the hand-over note is the variant of the specification", async () => {
  const spec = await Deno.readTextFile(
    new URL("../../src/docs/spec/r3/_06-supplementary.adoc", import.meta.url),
  );
  const variant = /variant after a hand-over\n----\n([\s\S]*?)----/.exec(spec)![1];
  const filled = (m46: string) =>
    variant
      .replace("{documents}", "docs/index.adoc")
      .replace("{branch}", HANDOVER.branch)
      .replace("{remote}", HANDOVER.remote)
      .replace("{short commit}", "fedcba9")
      .replace("{M-46 if the starting version was not found}\n", m46);
  assertEquals(handoverNote(HANDOVER), filled(""));
  // UC-15 2b: without the starting version the note says why the whole document shows as changed.
  assertEquals(handoverNote({ ...HANDOVER, parentFound: false }), filled(`${M46}\n`));
  assertStringIncludes(spec, M46);
});
