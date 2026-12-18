// #17: the rules of the save workflow as a host-neutral contract; every DocumentStore adapter passes it.
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import type { DocumentStore, SaveOutcome } from "../src/document-store.ts";

export interface ContractProject {
  store: DocumentStore;
  cleanup(): Promise<void>;
}

/** A store over a project that holds `documents` and `images` and nothing else that is listed. */
export type ContractSetup = (
  documents: Readonly<Record<string, string>>,
  images: Readonly<Record<string, Uint8Array>>,
) => Promise<ContractProject>;

const TEXT = "= Guide\n\nFirst paragraph.\n";
const PNG = new Uint8Array([
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a,
  0,
  0,
  0,
  13,
  0x49,
  0x48,
  0x44,
  0x52,
  0,
  0,
  0,
  1,
  0,
  0,
  0,
  1,
  0,
  1,
  2,
  255,
]);

const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');

/**
 * Runs the contract as steps of `t`. `newFiles: false` leaves out SUC-11 and SUC-12 for an adapter
 * whose backend does not take new files yet (#77).
 */
export async function documentStoreContract(
  t: Deno.TestContext,
  setup: ContractSetup,
  options: { newFiles: boolean },
) {
  const step = (name: string, fn: (p: ContractProject) => Promise<void>, images = {}) =>
    t.step(name, async () => {
      const project = await setup({ "guide.adoc": TEXT }, images);
      try {
        await fn(project);
      } finally {
        await project.cleanup();
      }
    });

  await step("load returns the stored text and a revision", async ({ store }) => {
    const loaded = await store.load("guide.adoc");
    assert(loaded.ok);
    assertEquals(loaded.document.content, TEXT);
    assertEquals(loaded.document.path, "guide.adoc");
  });

  await step("a missing document is not found", async ({ store }) => {
    assertEquals(await store.load("missing.adoc"), { ok: false, reason: "not-found" });
  });

  await step("a save on the loaded revision is stored under a new revision", async ({ store }) => {
    const base = await revision(store);
    const saved = await store.save("guide.adoc", base, `${TEXT}\nSecond paragraph.\n`);
    assert(saved.ok, JSON.stringify(saved));
    assertNotEquals(saved.revision, base);
    const loaded = await store.load("guide.adoc");
    assert(loaded.ok);
    assertEquals(loaded.document.content, `${TEXT}\nSecond paragraph.\n`);
    assertEquals(loaded.document.revision, saved.revision);
  });

  await step("saving the same text keeps the revision", async ({ store }) => {
    const base = await revision(store);
    assertEquals(await store.save("guide.adoc", base, TEXT), { ok: true, revision: base });
  });

  await step("a save on an older revision is a conflict and changes nothing", async ({ store }) => {
    const old = await revision(store);
    const first = await store.save("guide.adoc", old, `${TEXT}\nMine.\n`);
    assert(first.ok);
    const second = await store.save("guide.adoc", old, `${TEXT}\nTheirs.\n`);
    assertConflict(second, `${TEXT}\nMine.\n`, first.revision);
    const loaded = await store.load("guide.adoc");
    assert(loaded.ok);
    assertEquals(loaded.document.content, `${TEXT}\nMine.\n`);
  });

  await step("pictures are listed and read byte for byte with their type", async ({ store }) => {
    const list = await store.listImages();
    assert(list.ok);
    assertEquals(list.paths, ["images/logo.png", "images/plan.svg"]);
    assertEquals(list.truncated, false);
    assertEquals(await store.readImage("images/logo.png"), {
      ok: true,
      bytes: PNG,
      type: "image/png",
    });
    assertEquals(await store.readImage("images/plan.svg"), {
      ok: true,
      bytes: SVG,
      type: "image/svg+xml",
    });
  }, { "images/logo.png": PNG, "images/plan.svg": SVG });

  await step("a missing image is not found", async ({ store }) => {
    assertEquals(await store.readImage("images/none.png"), { ok: false, reason: "not-found" });
  });

  if (!options.newFiles) return;

  await step("new files are saved with the document, listed and read byte for byte", async (p) => {
    const { store } = p;
    assertEquals(await store.checkNewFile("images/new.png"), "free");
    const saved = await store.save(
      "guide.adoc",
      await revision(store),
      `${TEXT}\nimage::new.png[]\n`,
      [
        { path: "images/new.png", bytes: PNG },
      ],
    );
    assert(saved.ok, JSON.stringify(saved));
    const list = await store.listImages();
    assert(list.ok);
    assertEquals(list.paths, ["images/logo.png", "images/new.png"]);
    assertEquals(await store.readImage("images/new.png"), {
      ok: true,
      bytes: PNG,
      type: "image/png",
    });
    assertEquals(await store.checkNewFile("images/new.png"), "taken");
  }, { "images/logo.png": PNG });

  await step("a taken name refuses the whole save", async ({ store }) => {
    const base = await revision(store);
    const outcome = await store.save("guide.adoc", base, `${TEXT}\nimage::logo.png[]\n`, [
      { path: "images/fresh.png", bytes: PNG },
      // Another picture: the name is taken, whatever the bytes.
      { path: "images/logo.png", bytes: new Uint8Array([...PNG, 1]) },
    ]);
    assertEquals(outcome, { ok: false, reason: "name-taken", path: "images/logo.png" });
    assertEquals(await revision(store), base);
    const list = await store.listImages();
    assert(list.ok);
    assertEquals(list.paths, ["images/logo.png"]);
    assertEquals(await store.readImage("images/logo.png"), {
      ok: true,
      bytes: PNG,
      type: "image/png",
    });
  }, { "images/logo.png": PNG });
}

async function revision(store: DocumentStore): Promise<string> {
  const loaded = await store.load("guide.adoc");
  assert(loaded.ok);
  return loaded.document.revision;
}

/** A conflict; `latest`, where the adapter gives it, is the stored version (REQ-078). */
function assertConflict(outcome: SaveOutcome, content: string, revision: string) {
  assert(!outcome.ok && outcome.reason === "conflict", JSON.stringify(outcome));
  if (outcome.latest !== undefined) assertEquals(outcome.latest, { content, revision });
}
