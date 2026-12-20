// REQ-113, UC-09 7 and 8, BR-38: the new files of the open document, added, named, renamed and
// picked for a save, without a Session (#108).
import { assert, assertEquals } from "@std/assert";
import type { NewFileCheck } from "../src/document-store.ts";
import type { FinalSequence } from "../src/model/document.ts";
import { PendingFiles, type PictureText } from "../src/pending-files.ts";
import { PNG } from "./png.ts";

/** A backend whose new-file check answers `taken` for the listed paths, else `free`. */
function files(answers: Record<string, NewFileCheck> = {}) {
  const checked: string[] = [];
  const pending = new PendingFiles((path) => {
    checked.push(path);
    return Promise.resolve(answers[path] ?? "free");
  });
  return { pending, checked };
}

/** docs/guide.adoc, showing a block image for each target. */
function text(targets: string[], written = "= Guide\n\nText.\n"): PictureText {
  const shown = targets.map((target, i) => ({
    image: 900 + i,
    target,
    description: null,
    title: null,
  })) as FinalSequence;
  return { path: "docs/guide.adoc", written, shown };
}

const file = (path: string) => ({ path, bytes: PNG });

Deno.test("REQ-113: a file joins once per path; stored files are not unsaved", () => {
  const { pending } = files();
  pending.add(file("docs/images/a.png"));
  pending.add(file("docs/images/b.png"));
  pending.add({ path: "docs/images/a.png", bytes: new Uint8Array([1]) });
  assertEquals(pending.all.map((f) => f.path), ["docs/images/b.png", "docs/images/a.png"]);
  pending.markStored([file("docs/images/b.png")]);
  assertEquals(pending.unsaved.map((f) => f.path), ["docs/images/a.png"]);
  pending.restore([file("docs/images/b.png")]);
  assertEquals(pending.unsaved.map((f) => f.path), ["docs/images/b.png"]);
  pending.clear();
  assertEquals(pending.all, []);
});

Deno.test("REQ-113: a save sends the unsaved files the text names, by the search of VR-23", () => {
  const { pending } = files();
  for (const p of ["docs/images/a.png", "docs/images/b.png", "docs/pics/c.png"]) {
    pending.add(file(p));
  }
  assertEquals(pending.toSend(text([])), []);
  assertEquals(pending.toSend(text(["a.png"])).map((f) => f.path), ["docs/images/a.png"]);
  // The target names the file relative to the document when no images folder holds it.
  assertEquals(pending.toSend(text(["pics/c.png"])).map((f) => f.path), ["docs/pics/c.png"]);
  const withDir = text(["c.png"], "= Guide\n:imagesdir: pics\n\nText.\n");
  assertEquals(pending.toSend(withDir).map((f) => f.path), ["docs/pics/c.png"]);
  pending.markStored([file("docs/images/a.png")]);
  assertEquals(pending.toSend(text(["a.png"])), []);
});

Deno.test("UC-09 7, REQ-110: a picked file is named in the folder of VR-23 and not added yet", async () => {
  const { pending, checked } = files();
  const named = await pending.name({ name: "Screen Shot 1.PNG", bytes: PNG }, text([]), new Set());
  assertEquals(named, {
    ok: true,
    path: "docs/images/screen-shot-1.png",
    target: "screen-shot-1.png",
    renamed: false,
  });
  assertEquals(checked, ["docs/images/screen-shot-1.png"]);
  assertEquals(pending.all, []);
});

Deno.test("REQ-110: n taken names give the number n + 1; ten refuse with M-31", async () => {
  for (let taken = 0; taken <= 10; taken++) {
    const answers: Record<string, NewFileCheck> = {};
    for (let n = 1; n <= taken; n++) {
      answers[`docs/images/${n === 1 ? "d.png" : `d-${n}.png`}`] = "taken";
    }
    const { pending, checked } = files(answers);
    const named = await pending.name({ name: "d.png", bytes: PNG }, text([]), new Set());
    if (taken === 10) {
      assertEquals(named, { ok: false, message: "M-31" });
      continue;
    }
    assert(named.ok);
    assertEquals(named.path, `docs/images/${taken === 0 ? "d.png" : `d-${taken + 1}.png`}`);
    assertEquals(named.renamed, taken > 0);
    assertEquals(checked.length, taken + 1);
  }
});

Deno.test("REQ-110: project images and pending files count without asking, by the comparison key", async () => {
  const { pending, checked } = files();
  pending.add(file("docs/images/new-2.png"));
  const named = await pending.name(
    { name: "new.png", bytes: PNG },
    text([]),
    new Set(["docs/images/NEW.png"]),
  );
  assert(named.ok);
  assertEquals(named.path, "docs/images/new-3.png");
  assertEquals(checked, ["docs/images/new-3.png"]);
});

Deno.test("REQ-110: LFS and an unavailable check refuse the name", async () => {
  const lfs = files({ "docs/images/a.png": "lfs" });
  assertEquals(await lfs.pending.name({ name: "a.png", bytes: PNG }, text([]), new Set()), {
    ok: false,
    message: "M-28",
  });
  const gone = files({ "docs/images/a.png": "unavailable" });
  assertEquals(await gone.pending.name({ name: "a.png", bytes: PNG }, text([]), new Set()), {
    ok: false,
    message: "M-31",
  });
});

Deno.test("BR-38: a taken file gets the next free number and the targets that name it", async () => {
  const { pending } = files({ "docs/images/new-2.png": "taken" });
  pending.add(file("docs/images/new.png"));
  const shown = text(["new.png", "other.png", "new.png"]);
  const renaming = await pending.renaming("docs/images/new.png", shown);
  assertEquals(renaming, {
    ok: true,
    path: "docs/images/new-3.png",
    name: "new-3.png",
    renamed: [{ target: "new.png", to: "new-3.png" }, { target: "new.png", to: "new-3.png" }],
  });
  // Nothing changes until the Session took the new targets.
  assertEquals(pending.all.map((f) => f.path), ["docs/images/new.png"]);
  pending.rename("docs/images/new.png", "docs/images/new-3.png");
  assertEquals(pending.all, [file("docs/images/new-3.png")]);
});

Deno.test("BR-38: a taken numbered name goes on counting; an unknown file is M-09", async () => {
  const { pending } = files();
  pending.add(file("docs/images/new-2.png"));
  const renaming = await pending.renaming("docs/images/new-2.png", text(["new-2.png"]));
  assert(renaming.ok);
  assertEquals(renaming.name, "new-3.png");
  assertEquals(await pending.renaming("docs/images/gone.png", text([])), {
    ok: false,
    message: "M-09",
  });
});
