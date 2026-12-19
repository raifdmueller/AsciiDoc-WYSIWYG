// UC-13 5, 6a, 6c: what the Drafts list shows per entry (BR-59, BR-87) and the text of M-39 (BR-65).
import { assertEquals } from "@std/assert";
import type { ListedDraft } from "../src/document-store.ts";
import { confirmText, draftRows } from "../src/drafts-dialog.ts";

const REV = "sha256:" + "a".repeat(64);
const doc = (path: string, state: ListedDraft["state"], branch: string | null = "main") => ({
  kind: "document" as const,
  path,
  state,
  revision: REV,
  branch,
  pictures: [],
  unused: false,
});

Deno.test("BR-59: each document shows its state label; a missing file cannot be opened", () => {
  const rows = draftRows({
    ok: true,
    documents: [doc("a.adoc", "saved"), doc("b.adoc", "changed-outside"), doc("c.adoc", "missing")],
    unusedPictures: [],
  });
  assertEquals(
    rows.documents.map((r) => [r.entry.path, r.state, r.canOpen, r.confirms]),
    [
      ["a.adoc", "Draft saved", true, true],
      ["b.adoc", "Changed outside the editor", true, true],
      ["c.adoc", "File missing", false, true],
    ],
  );
});

Deno.test("BR-87, UC-13 6c: unused pictures have no state, no Open, and no confirmation", () => {
  const picture = { ...doc("images/a.png", "saved"), kind: "picture" as const, unused: true };
  const rows = draftRows({ ok: true, documents: [], unusedPictures: [picture] });
  assertEquals(
    rows.unusedPictures.map((r) => [r.entry.path, r.state, r.canOpen, r.confirms]),
    [["images/a.png", null, false, false]],
  );
});

Deno.test("M-39: names the document and the branch it was saved on, else the current one", () => {
  assertEquals(
    confirmText(doc("guide.adoc", "saved", "release"), "main"),
    "Discard your draft of guide.adoc? The file returns to the version on release. This cannot be undone.",
  );
  assertEquals(
    confirmText(doc("guide.adoc", "saved", null), "main"),
    "Discard your draft of guide.adoc? The file returns to the version on main. This cannot be undone.",
  );
});
