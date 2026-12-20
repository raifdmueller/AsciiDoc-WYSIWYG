// Retro of #136: a wait for stored unsaved changes names each draft by what it must hold.
import { assertEquals } from "@std/assert";
import { matches, type StoredUnsavedChanges } from "./browser-unsaved-changes.ts";

const draft = (content: string): StoredUnsavedChanges => ({ baseRevision: "r", content });

Deno.test("BR-79: the drafts match only when each expectation takes its own draft", () => {
  const one = [draft("Alpha. mine\n")];
  assertEquals(matches(one, ["mine"]), true);
  assertEquals(matches(one, [/^Alpha\. mine\n/]), true);
  assertEquals(matches(one, [(d) => d.baseRevision === "r"]), true);
  assertEquals(matches(one, ["other"]), false);
  // The first write of a series ("Alpha. m") does not stand in for the last.
  assertEquals(matches([draft("Alpha. m\n")], ["Alpha. mine"]), false);
  // The number of drafts must be the number of expectations, also for none.
  assertEquals(matches([], []), true);
  assertEquals(matches(one, []), false);
  assertEquals(matches([...one, draft("Beta.")], ["mine"]), false);
  // Two equal expectations need two drafts.
  assertEquals(matches([draft("a b"), draft("c")], ["a", "a"]), false);
  assertEquals(matches([draft("a b"), draft("a c")], ["a", "a"]), true);
});
