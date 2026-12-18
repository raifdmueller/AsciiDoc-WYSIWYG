// REQ-103, REQ-108: pictures come only through the image request, once per opened document, at
// most four at a time; a failed one is not requested again.
import { assert, assertEquals } from "@std/assert";
import type { ImageOutcome } from "../src/document-store.ts";
import { DocumentPictures, PictureLoader } from "../src/picture-loader.ts";
import { FakeStore } from "./fake-store.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const PNG_BYTES = new Uint8Array([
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
]);

function store(answer: (path: string) => ImageOutcome) {
  const requests: string[] = [];
  const gates: (() => void)[] = [];
  let hold = false;
  return {
    requests,
    gates,
    hold: (on: boolean) => hold = on,
    readImage(path: string): Promise<ImageOutcome> {
      requests.push(path);
      if (!hold) return Promise.resolve(answer(path));
      return new Promise((r) => gates.push(() => r(answer(path))));
    },
  };
}

const ok = (): ImageOutcome => ({ ok: true, bytes: PNG, type: "image/svg+xml" });
const tick = () => new Promise((r) => setTimeout(r, 0));

Deno.test("REQ-103: a picture is fetched once and carries the type the backend reported", async () => {
  const s = store(ok);
  const loader = new PictureLoader(s);
  const [a, b] = await Promise.all([loader.load("a.svg"), loader.load("a.svg")]);
  assertEquals(s.requests, ["a.svg"]);
  if (!a.ok) throw new Error("not loaded");
  assertEquals(a.blob.type, "image/svg+xml");
  assertEquals(new Uint8Array(await a.blob.arrayBuffer()), PNG);
  assertEquals(b, a);
  await loader.load("a.svg");
  assertEquals(s.requests, ["a.svg"]);
});

Deno.test("#104, REQ-109: a picture above 40 million pixels is not decoded", async () => {
  // A PNG header that declares 60,000 × 60,000 pixels.
  const huge = new Uint8Array([
    ...PNG_BYTES.subarray(0, 8),
    ...[0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0xea, 0x60, 0, 0, 0xea, 0x60],
  ]);
  const loader = new PictureLoader(store(() => ({ ok: true, bytes: huge, type: "image/png" })));
  assertEquals(await loader.load("huge.png"), { ok: false, reason: "cannot-show" });
});

Deno.test("REQ-103: at most four pictures load at a time", async () => {
  const s = store(ok);
  s.hold(true);
  const loader = new PictureLoader(s);
  const all = ["1", "2", "3", "4", "5", "6"].map((n) => loader.load(`${n}.png`));
  await tick();
  assertEquals(s.requests, ["1.png", "2.png", "3.png", "4.png"]);
  s.gates.shift()!();
  await tick();
  await tick();
  assertEquals(s.requests.length, 5);
  while (s.requests.length < 6 || s.gates.length > 0) {
    s.gates.shift()?.();
    await tick();
  }
  assertEquals((await Promise.all(all)).every((r) => r.ok), true);
});

Deno.test("REQ-108: a missing picture is not found, any other failure cannot be shown", async () => {
  const answers: Record<string, ImageOutcome> = {
    "none.png": { ok: false, reason: "not-found" },
    "busy.png": { ok: false, reason: "busy" },
    "big.png": { ok: false, reason: "too-large" },
    "odd.png": { ok: false, reason: "unsupported" },
    "gone.png": { ok: false, reason: "unreachable" },
  };
  const s = store((path) => answers[path]);
  const loader = new PictureLoader(s);
  assertEquals(await loader.load("none.png"), { ok: false, reason: "not-found" });
  for (const path of ["busy.png", "big.png", "odd.png", "gone.png"]) {
    assertEquals(await loader.load(path), { ok: false, reason: "cannot-show" }, path);
  }
  // Not requested again while the document is open.
  await loader.load("busy.png");
  assertEquals(s.requests.length, 5);
});

Deno.test("VR-23, REQ-108: the image list is fetched once, and only for a file reference", async () => {
  let lists = 0;
  const reads: string[] = [];
  const s = {
    listImages: () => {
      lists++;
      return Promise.resolve({ ok: true as const, paths: ["docs/pics/a.png"], truncated: false });
    },
    readImage: (path: string) => {
      reads.push(path);
      return Promise.resolve(ok());
    },
  };
  const pictures = new DocumentPictures(s, "docs/guide.adoc", () => "= Guide\n\nText.\n");
  assertEquals(await pictures.locate("https://example.com/a.png"), { kind: "web" });
  assertEquals(await pictures.locate("{x}/a.png"), { kind: "unresolved" });
  assertEquals(lists, 0);
  const [a, b] = await Promise.all([pictures.locate("pics/a.png"), pictures.locate("a.png")]);
  assertEquals(a, { kind: "file", path: "docs/pics/a.png" });
  assertEquals(b, { kind: "file", path: "docs/a.png" });
  assertEquals(lists, 1);
  assert((await pictures.load("docs/pics/a.png")).ok);
  assertEquals(reads, ["docs/pics/a.png"]);
});

Deno.test("VR-23: the header's imagesdir decides; a failed list leaves the search to the backend", async () => {
  const s = {
    listImages: () => Promise.resolve({ ok: false as const, reason: "busy" as const }),
    readImage: () => Promise.resolve(ok()),
  };
  const withDir = new DocumentPictures(s, "docs/guide.adoc", () => "= Guide\n:imagesdir: pics\n\n");
  assertEquals(await withDir.locate("a.png"), { kind: "file", path: "docs/pics/a.png" });
  const without = new DocumentPictures(s, "docs/guide.adoc", () => "= Guide\n\n");
  assertEquals(await without.locate("a.png"), { kind: "file", path: "docs/a.png" });
});

Deno.test("#101, VR-23: a changed imagesdir changes where pictures are found", async () => {
  const s = {
    listImages: () => Promise.resolve({ ok: false as const, reason: "busy" as const }),
    readImage: () => Promise.resolve(ok()),
  };
  let source = "= Guide\n\n";
  const pictures = new DocumentPictures(s, "docs/guide.adoc", () => source);
  assertEquals(await pictures.locate("a.png"), { kind: "file", path: "docs/a.png" });
  // The latest version, or a merged one, names another folder: shown pictures follow it.
  source = "= Guide\n:imagesdir: pics\n\n";
  assertEquals(await pictures.locate("a.png"), { kind: "file", path: "docs/pics/a.png" });
});

Deno.test("REQ-113: a new file not saved yet counts as present and shows from its bytes", async () => {
  const store = new FakeStore();
  store.images.set("images/old.png", PNG_BYTES);
  const pending = [{ path: "docs/images/new.png", bytes: PNG_BYTES }];
  const pictures = new DocumentPictures(store, "docs/guide.adoc", () => "= Guide\n", () => pending);
  assertEquals(await pictures.locate("new.png"), { kind: "file", path: "docs/images/new.png" });
  assertEquals(await pictures.locate("old.png"), { kind: "file", path: "images/old.png" });
  const loaded = await pictures.load("docs/images/new.png");
  assert(loaded.ok);
  assertEquals(loaded.blob.type, "image/png");
  assertEquals(new Uint8Array(await loaded.blob.arrayBuffer()), PNG_BYTES);
  assertEquals([...await pictures.projectImages()], ["images/old.png"]);
});
