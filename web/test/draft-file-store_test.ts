// REQ-112, D-R2-6: the file draft keeps new files per project and path, up to 20 MiB.
import { assert, assertEquals } from "@std/assert";
import { IDBFactory } from "fake-indexeddb";
import {
  type DraftFileStore,
  IndexedDbDraftFileStore,
  MAX_DRAFT_FILE_BYTES,
  NO_FILE_DRAFTS,
} from "../src/draft-file-store.ts";
import { MemoryDraftFiles } from "./memory-draft-files.ts";

const png = (n: number, fill = 1) => ({
  path: `images/p${n}.png`,
  bytes: new Uint8Array(n).fill(fill),
});

const adapters: [string, () => DraftFileStore][] = [
  ["IndexedDB", () => new IndexedDbDraftFileStore(new IDBFactory())],
  ["memory", () => new MemoryDraftFiles()],
];

for (const [name, make] of adapters) {
  Deno.test(`REQ-112: the ${name} file draft keeps files per project and path`, async () => {
    const store = make();
    assertEquals(await store.get("p", "a.adoc"), null);
    assert(await store.put("p", "a.adoc", [png(3), png(5, 7)]));
    assert(await store.put("p", "b.adoc", [png(4)]));
    assert(await store.put("q", "a.adoc", [png(6)]));
    assertEquals(await store.get("p", "a.adoc"), [png(3), png(5, 7)]);
    assertEquals(await store.get("q", "a.adoc"), [png(6)]);
    assert(await store.put("p", "a.adoc", [png(2)]));
    assertEquals(await store.get("p", "a.adoc"), [png(2)]);
    await store.delete("p", "a.adoc");
    assertEquals(await store.get("p", "a.adoc"), null);
    assertEquals(await store.get("p", "b.adoc"), [png(4)]);
  });

  Deno.test(`REQ-112: the ${name} file draft holds 20 MiB and refuses more`, async () => {
    const store = make();
    const half = MAX_DRAFT_FILE_BYTES / 2;
    assert(await store.put("p", "a.adoc", [png(half), png(half, 2)]));
    assertEquals(await store.put("p", "a.adoc", [png(half), png(half + 1, 2)]), false);
    const kept = await store.get("p", "a.adoc");
    assertEquals(kept?.map((f) => f.bytes.length), [half, half]);
  });
}

Deno.test("REQ-112: the IndexedDB file draft keeps what was put, not later changes", async () => {
  const store = new IndexedDbDraftFileStore(new IDBFactory());
  const file = png(4);
  const stored = store.put("p", "a.adoc", [file]);
  // The caller changes its bytes while the write still waits for the database.
  file.bytes.fill(9);
  assert(await stored);
  assertEquals(await store.get("p", "a.adoc"), [png(4)]);
});

Deno.test("REQ-112, BR-30: a database that cannot open stores nothing and says so", async () => {
  const broken = {
    open: () => {
      throw new Error("SecurityError");
    },
  } as unknown as IDBFactory;
  const store = new IndexedDbDraftFileStore(broken);
  assertEquals(await store.put("p", "a.adoc", [png(1)]), false);
  assertEquals(await store.get("p", "a.adoc"), null);
  await store.delete("p", "a.adoc");
});

Deno.test("REQ-112: a stored value that is not a file list reads as no draft", async () => {
  const factory = new IDBFactory();
  const store = new IndexedDbDraftFileStore(factory);
  assert(await store.put("p", "a.adoc", [png(1)]));
  const db = await new Promise<IDBDatabase>((resolve) => {
    const req = factory.open("asciidoc-wysiwyg-drafts", 1);
    req.onsuccess = () => resolve(req.result);
  });
  await new Promise<void>((resolve) => {
    const tx = db.transaction("files", "readwrite");
    tx.objectStore("files").put(
      [{ path: "x.png", bytes: "not bytes" }],
      JSON.stringify(["p", "a.adoc"]),
    );
    tx.oncomplete = () => resolve();
  });
  db.close();
  assertEquals(await store.get("p", "a.adoc"), null);
});

Deno.test("REQ-112, BR-30: without IndexedDB only an empty file draft counts as stored", async () => {
  assertEquals(await NO_FILE_DRAFTS.put("p", "a.adoc", []), true);
  assertEquals(await NO_FILE_DRAFTS.put("p", "a.adoc", [png(1)]), false);
  assertEquals(await NO_FILE_DRAFTS.get("p", "a.adoc"), null);
});

Deno.test("REQ-112, BR-30: an aborted write, as on a full disk, ends with false", async () => {
  // A database whose transactions abort without a request error, as a quota abort does.
  const handlers: { oncomplete?: () => void; onerror?: () => void; onabort?: () => void } = {};
  const transaction = {
    ...handlers,
    objectStore: () => ({ put: () => ({}), get: () => ({}), delete: () => ({}) }),
  };
  const db = { transaction: () => (setTimeout(() => transaction.onabort?.()), transaction) };
  const factory = {
    open: () => {
      const req: { result: unknown; onsuccess?: () => void } = { result: db };
      setTimeout(() => req.onsuccess?.());
      return req;
    },
  } as unknown as IDBFactory;
  const store = new IndexedDbDraftFileStore(factory);
  assertEquals(await store.put("p", "a.adoc", [png(1)]), false);
  assertEquals(await store.get("p", "a.adoc"), null);
});
