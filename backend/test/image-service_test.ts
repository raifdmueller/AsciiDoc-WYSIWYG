// SUC-10, D-R2-9, VR-19, REQ-126: the image list and the image request, behind the ImageService
// (fake working copy, Chicago style).
import { assertEquals } from "@std/assert";
import {
  type ImageError,
  ImageService,
  MAX_IMAGE_BYTES,
  MAX_LISTED_IMAGES,
  RequestQueue,
} from "../src/domain/image-service.ts";
import { FakeWorkingCopy } from "./fake-working-copy.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const SVG = enc('<svg xmlns="http://www.w3.org/2000/svg"/>');

function project(files: Record<string, Uint8Array<ArrayBuffer>>, queue = new RequestQueue()) {
  const wc = new FakeWorkingCopy(new Map(Object.entries(files)));
  return { wc, service: new ImageService(wc, queue) };
}

Deno.test("SUC-10: the list holds tracked image files, sorted, without hidden ones", async () => {
  const { service } = project({
    "docs/images/logo.png": PNG,
    "docs/index.adoc": enc("= Doc\n"),
    "a.SVG": SVG,
    "b/photo.jpeg": PNG,
    ".github/badge.png": PNG,
    "x/.hidden/y.png": PNG,
    "notes.txt": enc("x"),
    "tab\there.png": PNG,
  });
  assertEquals(await service.list(), {
    ok: true,
    paths: ["a.SVG", "b/photo.jpeg", "docs/images/logo.png"],
    truncated: false,
  });
});

Deno.test("SUC-10: the list stops at 10,000 images and says so", async () => {
  const files: Record<string, Uint8Array<ArrayBuffer>> = {};
  for (let i = 0; i <= MAX_LISTED_IMAGES; i++) files[`img/${String(i).padStart(5, "0")}.png`] = PNG;
  const { service } = project(files);
  const listed = await service.list();
  assertEquals(listed.ok && listed.paths.length, MAX_LISTED_IMAGES);
  assertEquals(listed.ok && listed.truncated, true);
});

Deno.test("SUC-10: tracked images that do not resolve are not listed (VR-04)", async () => {
  const { wc, service } = project({ "a.png": PNG });
  wc.trackedOnly.push(enc("gone.png"));
  assertEquals(await service.list(), { ok: true, paths: ["a.png"], truncated: false });
});

Deno.test("SUC-10: one listing at a time; a second answers BUSY", async () => {
  const { wc, service } = project({ "a.png": PNG });
  let release = () => {};
  wc.beforeList = () => new Promise((r) => release = r);
  const first = service.list();
  assertEquals(await service.list(), { ok: false, error: "BUSY" });
  release();
  assertEquals((await first).ok, true);
});

Deno.test("SUC-10: an image is served with the type of its first bytes", async () => {
  const { service } = project({ "docs/logo.png": PNG, "docs/logo.svg": SVG });
  assertEquals(await service.read("docs/logo.png"), { ok: true, bytes: PNG, type: "image/png" });
  assertEquals(await service.read("docs/logo.svg"), {
    ok: true,
    bytes: SVG,
    type: "image/svg+xml",
  });
});

Deno.test("SUC-10: invalid, missing, ignored, large and mismatched images are refused", async () => {
  const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
  big.set(PNG);
  const { wc, service } = project({
    "logo.png": PNG,
    "trick.png": enc("<html><script>x</script>"),
    "logo.jpg": PNG,
    "big.png": big,
    "ignored.png": PNG,
    "empty.png": new Uint8Array(),
  });
  wc.ignored.add("ignored.png");
  const cases: [string, ImageError][] = [
    ["../logo.png", "INVALID_PATH"],
    ["logo.txt", "INVALID_PATH"],
    [".git/logo.png", "INVALID_PATH"],
    ["a:b.png", "INVALID_PATH"],
    ["", "INVALID_PATH"],
    ["none.png", "NOT_FOUND"],
    ["ignored.png", "NOT_FOUND"],
    ["big.png", "TOO_LARGE"],
    ["trick.png", "UNSUPPORTED_MEDIA_TYPE"],
    ["logo.jpg", "UNSUPPORTED_MEDIA_TYPE"],
    ["empty.png", "UNSUPPORTED_MEDIA_TYPE"],
  ];
  for (const [path, error] of cases) {
    assertEquals(await service.read(path), { ok: false, error }, path);
  }
});

Deno.test("SUC-10: at most four image requests run and 64 wait; a further one is BUSY", async () => {
  const queue = new RequestQueue();
  const { wc, service } = project({ "a.png": PNG }, queue);
  const gates: (() => void)[] = [];
  wc.beforeRead = () => new Promise((r) => gates.push(r));
  const running = Array.from({ length: 4 + 64 }, () => service.read("a.png"));
  await new Promise((r) => setTimeout(r, 0));
  assertEquals(gates.length, 4);
  assertEquals(await service.read("a.png"), { ok: false, error: "BUSY" });
  for (let released = 0; released < running.length; released++) {
    while (gates.length === 0) await new Promise((r) => setTimeout(r, 0));
    // Never more than four at once: the next waiting read starts only when one ends.
    assertEquals(gates.length <= 4, true);
    gates.shift()!();
  }
  const results = await Promise.all(running);
  wc.beforeRead = () => Promise.resolve();
  assertEquals(results.every((r) => r.ok), true);
  assertEquals(await service.read("a.png"), { ok: true, bytes: PNG, type: "image/png" });
});

Deno.test("SUC-10: a place handed over to a waiting request stays taken", async () => {
  const queue = new RequestQueue(1, 1);
  const started: string[] = [];
  const gates = new Map<string, () => void>();
  const task = (name: string) => () => {
    started.push(name);
    return new Promise<string>((r) => gates.set(name, () => r(name)));
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const a = queue.run(task("a"));
  const b = queue.run(task("b"));
  await tick();
  gates.get("a")!();
  await a;
  await tick();
  assertEquals(started, ["a", "b"]);
  // `b` holds the only place; `c` has to wait for it.
  const c = queue.run(task("c"));
  await tick();
  assertEquals(started, ["a", "b"]);
  gates.get("b")!();
  await b;
  await tick();
  assertEquals(started, ["a", "b", "c"]);
  gates.get("c")!();
  assertEquals(await c, "c");
});
