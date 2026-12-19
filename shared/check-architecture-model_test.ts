// ADR-001: the CI check that the committed C4-PlantUML files match the Bausteinsicht model.
import { assertEquals } from "@std/assert";
import { differences } from "../scripts/check-architecture-model.ts";

const files = (entries: Record<string, string>) => new Map(Object.entries(entries));

Deno.test("ADR-001: the same files with the same text match", () => {
  assertEquals(
    differences(files({ "a.puml": "A", "b.puml": "B" }), files({ "b.puml": "B", "a.puml": "A" })),
    [],
  );
});

Deno.test("ADR-001: a changed, a stale and a missing file are each named", () => {
  assertEquals(
    differences(
      files({ "a.puml": "A2", "new.puml": "N" }),
      files({ "a.puml": "A", "old.puml": "O" }),
    ),
    [
      "a.puml: differs from the export",
      "new.puml: exported, but not committed",
      "old.puml: committed, but the model no longer exports it",
    ],
  );
});
