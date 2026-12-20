// BR-79, REQ-112, D-R2-6, #83: the draft store keeps text, base text and new files per project and
// path, in one IndexedDB transaction, and takes over the drafts R0 to R2 left in localStorage.
import { assert, assertEquals } from "@std/assert";
import { IDBFactory } from "fake-indexeddb";
import type { NewFile } from "../src/document-store.ts";
import {
  IndexedDbUnsavedChanges,
  LEGACY_PREFIX,
  MAX_UNSAVED_FILE_BYTES,
  NO_UNSAVED_CHANGES,
  type UnsavedChanges,
  type UnsavedChangesPort,
} from "../src/unsaved-changes-port.ts";
import { MemoryUnsavedChanges } from "./memory-unsaved-changes.ts";

const REVISION = "sha256:" + "0".repeat(64);
const png = (n: number, fill = 1): NewFile => ({
  path: `images/p${n}.png`,
  bytes: new Uint8Array(n).fill(fill),
});
const draft = (content: string): UnsavedChanges => ({
  baseRevision: REVISION,
  content,
  baseText: "base",
});
const listed = (d: UnsavedChanges, files: NewFile[]): UnsavedChanges => ({
  ...d,
  files: files.map((f) => ({ path: f.path, size: f.bytes.length })),
});

const adapters: [string, () => UnsavedChangesPort][] = [
  ["IndexedDB", () => new IndexedDbUnsavedChanges(new IDBFactory())],
  ["memory", () => new MemoryUnsavedChanges()],
];

for (const [name, make] of adapters) {
  Deno.test(`BR-79: the ${name} draft store keeps text and files per project and path`, async () => {
    const store = make();
    assertEquals(await store.all("p"), new Map());
    assert(await store.put("p", "a.adoc", draft("a"), [png(3), png(5, 7)]));
    assert(await store.put("p", "b.adoc", draft("b"), []));
    assert(await store.put("q", "a.adoc", draft("q"), [png(6)]));
    assertEquals(
      await store.all("p"),
      new Map([["a.adoc", listed(draft("a"), [png(3), png(5, 7)])], ["b.adoc", draft("b")]]),
    );
    assertEquals(await store.loadFiles("p", "a.adoc"), [png(3), png(5, 7)]);
    assertEquals(await store.loadFiles("p", "b.adoc"), null);
    // A draft without files replaces the earlier files too.
    assert(await store.put("q", "a.adoc", draft("q2"), []));
    assertEquals(await store.loadFiles("q", "a.adoc"), null);
    await store.delete("p", "a.adoc");
    assertEquals([...(await store.all("p")).keys()], ["b.adoc"]);
    assertEquals(await store.loadFiles("p", "a.adoc"), null);
  });

  Deno.test(`REQ-112: the ${name} draft store holds 20 MiB of files per document and refuses more`, async () => {
    const store = make();
    const half = MAX_UNSAVED_FILE_BYTES / 2;
    assert(await store.put("p", "a.adoc", draft("a"), [png(half), png(half, 2)]));
    assertEquals(await store.put("p", "a.adoc", draft("b"), [png(half), png(half + 1, 2)]), false);
    assertEquals((await store.all("p")).get("a.adoc")?.content, "a");
    assertEquals((await store.loadFiles("p", "a.adoc"))?.map((f) => f.bytes.length), [half, half]);
  });
}

Deno.test("REQ-112: the IndexedDB draft store keeps what was put, not later changes", async () => {
  const store = new IndexedDbUnsavedChanges(new IDBFactory());
  const file = png(4);
  const stored = store.put("p", "a.adoc", draft("a"), [file]);
  // The caller changes its bytes while the write still waits for the database.
  file.bytes.fill(9);
  assert(await stored);
  assertEquals(await store.loadFiles("p", "a.adoc"), [png(4)]);
});

Deno.test("BR-79, A-11: text and files are one transaction: a file that cannot be stored keeps the text out", async () => {
  const store = new IndexedDbUnsavedChanges(new IDBFactory());
  assert(await store.put("p", "a.adoc", draft("earlier"), [png(1)]));
  // Bytes the database cannot copy make the files' request fail inside the transaction.
  const broken = { path: "images/x.png", bytes: { length: 1, slice: () => () => {} } };
  assertEquals(
    await store.put("p", "a.adoc", draft("later"), [broken as unknown as NewFile]),
    false,
  );
  assertEquals((await store.all("p")).get("a.adoc"), listed(draft("earlier"), [png(1)]));
  assertEquals(await store.loadFiles("p", "a.adoc"), [png(1)]);
});

Deno.test("BR-128: a database that cannot open stores nothing and says so", async () => {
  const broken = {
    open: () => {
      throw new Error("SecurityError");
    },
  } as unknown as IDBFactory;
  const store = new IndexedDbUnsavedChanges(broken);
  assertEquals(await store.put("p", "a.adoc", draft("a"), [png(1)]), false);
  assertEquals(await store.all("p"), new Map());
  assertEquals(await store.loadFiles("p", "a.adoc"), null);
  await store.delete("p", "a.adoc");
});

Deno.test("BR-128: without IndexedDB nothing is stored", async () => {
  assertEquals(await NO_UNSAVED_CHANGES.put("p", "a.adoc", draft("a"), []), false);
  assertEquals(await NO_UNSAVED_CHANGES.all("p"), new Map());
  assertEquals(await NO_UNSAVED_CHANGES.loadFiles("p", "a.adoc"), null);
});

Deno.test("BR-128: an aborted write, as on a full disk, ends with false", async () => {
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
  const store = new IndexedDbUnsavedChanges(factory);
  assertEquals(await store.put("p", "a.adoc", draft("a"), [png(1)]), false);
});

/** Writes records straight into the database, as a broken or foreign writer could. */
async function write(factory: IDBFactory, version: number, records: [string, string, unknown][]) {
  const db = await new Promise<IDBDatabase>((resolve) => {
    const req = factory.open("asciidoc-wysiwyg-drafts", version);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains("files")) req.result.createObjectStore("files");
    };
    req.onsuccess = () => resolve(req.result);
  });
  await new Promise<void>((resolve) => {
    const tx = db.transaction([...new Set(records.map((r) => r[0]))], "readwrite");
    for (const [store, key, value] of records) tx.objectStore(store).put(value, key);
    tx.oncomplete = () => resolve();
  });
  db.close();
}

Deno.test("ARCH-01: stored values of the wrong shape read as no draft", async () => {
  const factory = new IDBFactory();
  const store = new IndexedDbUnsavedChanges(factory);
  assert(await store.put("p", "ok.adoc", draft("ok"), []));
  const key = (path: string) => JSON.stringify(["p", path]);
  await write(factory, 2, [
    ["texts", key("a.adoc"), { content: 1 }],
    ["texts", key("b.adoc"), { ...draft("b"), baseText: 7 }],
    ["texts", key("c.adoc"), { ...draft("c"), files: [{ path: "x.png", size: -1 }] }],
    ["texts", "not a key", draft("d")],
    ["files", key("ok.adoc"), [{ path: "x.png", bytes: "not bytes" }]],
  ]);
  assertEquals([...(await store.all("p")).keys()], ["ok.adoc"]);
  assertEquals(await store.loadFiles("p", "ok.adoc"), null);
});

class MapStorage {
  items = new Map<string, string>();
  failing = false;
  get length() {
    if (this.failing) throw new Error("SecurityError");
    return this.items.size;
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null;
  }
  getItem(key: string) {
    if (this.failing) throw new Error("SecurityError");
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, value);
  }
  removeItem(key: string) {
    if (this.failing) throw new Error("SecurityError");
    this.items.delete(key);
  }
}

const legacyKey = (project: string, path: string) =>
  LEGACY_PREFIX + JSON.stringify([project, path]);

Deno.test("BR-127, #83: drafts R0 to R2 kept in localStorage move into IndexedDB, without base text", async () => {
  const factory = new IDBFactory();
  // R2 left a file draft in IndexedDB version 1 and the text that lists it in localStorage.
  await write(factory, 1, [["files", JSON.stringify(["docs", "a.adoc"]), [png(3)]]]);
  const storage = new MapStorage();
  const files = [{ path: "images/p3.png", size: 3 }];
  storage.items.set(
    legacyKey("docs", "a.adoc"),
    JSON.stringify({ baseRevision: REVISION, content: "a", files }),
  );
  storage.items.set(
    legacyKey("other", "b.adoc"),
    JSON.stringify({ baseRevision: REVISION, content: "b", baseText: "never trusted" }),
  );
  storage.items.set(legacyKey("docs", "broken.adoc"), "{not json");
  storage.items.set(
    legacyKey("docs", "half.adoc"),
    '{"baseRevision":"r","content":"t","files":[{}]}',
  );
  storage.items.set("other.app:key", "{}");
  const store = new IndexedDbUnsavedChanges(factory, storage as unknown as Storage);
  assertEquals(
    await store.all("docs"),
    new Map([["a.adoc", { baseRevision: REVISION, content: "a", files }]]),
  );
  assertEquals(
    await store.all("other"),
    new Map([["b.adoc", { baseRevision: REVISION, content: "b" }]]),
  );
  assertEquals(await store.loadFiles("docs", "a.adoc"), [png(3)]);
  // Moved and broken drafts leave localStorage; what belongs to others stays.
  assertEquals([...storage.items.keys()], ["other.app:key"]);
  // The move happens once: a later start finds nothing to move.
  storage.items.set(legacyKey("docs", "late.adoc"), JSON.stringify(draft("late")));
  const later = new IndexedDbUnsavedChanges(factory, storage as unknown as Storage);
  assertEquals([...(await later.all("docs")).keys()], ["a.adoc"]);
});

Deno.test("ARCH-01: a localStorage that is blocked does not stop the upgrade", async () => {
  const storage = new MapStorage();
  storage.items.set(legacyKey("docs", "a.adoc"), JSON.stringify(draft("a")));
  storage.failing = true;
  const store = new IndexedDbUnsavedChanges(new IDBFactory(), storage as unknown as Storage);
  assert(await store.put("docs", "b.adoc", draft("b"), []));
  assertEquals([...(await store.all("docs")).keys()], ["b.adoc"]);
});
