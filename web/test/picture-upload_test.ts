// REQ-109, REQ-111, REQ-129, VR-19: the checks of a picked file before it becomes a new picture.
import { assertEquals } from "@std/assert";
import { checkUpload, hasLocation, MAX_NEW_FILES_BYTES } from "../src/picture-upload.ts";
import { pixelCount } from "../../shared/image-size.ts";
import { MAX_IMAGE_BYTES } from "../src/document-store.ts";

const u16 = (n: number, little = false) => little ? [n & 255, n >> 8] : [n >> 8, n & 255];
const u32 = (n: number, little = false) => {
  const b = [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  return little ? b.reverse() : b;
};
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** A PNG with an IHDR chunk and optional further chunks. */
function png(width: number, height: number, ...chunks: number[][]): Uint8Array {
  const ihdr = [...u32(13), ...ascii("IHDR"), ...u32(width), ...u32(height), 8, 6, 0, 0, 0];
  return new Uint8Array([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...ihdr,
    ...u32(0),
    ...chunks.flat(),
  ]);
}

function chunk(type: string, data: number[]): number[] {
  return [...u32(data.length), ...ascii(type), ...data, ...u32(0)];
}

/** A TIFF structure whose IFD0 points to a GPS IFD with `gpsTags`. */
function tiff(gpsTags: number[], little = true): number[] {
  const head = [...ascii(little ? "II" : "MM"), ...u16(42, little), ...u32(8, little)];
  // IFD0: one entry and the next-IFD offset, 18 bytes; the GPS IFD follows at 26.
  const ifd0 = [
    ...u16(1, little),
    ...u16(0x8825, little),
    ...u16(4, little),
    ...u32(1, little),
    ...u32(26, little),
    ...u32(0, little),
  ];
  const gps = [...u16(gpsTags.length, little)];
  for (const tag of gpsTags) {
    gps.push(...u16(tag, little), ...u16(5, little), ...u32(3, little), ...u32(0, little));
  }
  return [...head, ...ifd0, ...gps, ...u32(0, little)];
}

/** A JPEG with an optional EXIF APP1 segment and a SOF0 frame of the given size. */
function jpeg(width: number, height: number, exif: number[] | null = null): Uint8Array {
  const app1 = exif === null
    ? []
    : [0xff, 0xe1, ...u16(2 + 6 + exif.length), ...ascii("Exif\0\0"), ...exif];
  const app0 = [0xff, 0xe0, ...u16(16), ...ascii("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0];
  const sof = [0xff, 0xc0, ...u16(17), 8, ...u16(height), ...u16(width), 3, 1, 0x22, 0, 2, 0x11, 1];
  return new Uint8Array([0xff, 0xd8, ...app0, ...app1, ...sof.slice(0, 19), 0xff, 0xd9]);
}

function webp(
  kind: "VP8X" | "VP8 " | "VP8L",
  width: number,
  height: number,
  ...extra: number[][]
): Uint8Array {
  const data = new Array(20).fill(0);
  if (kind === "VP8X") {
    const w = width - 1, h = height - 1;
    data.splice(4, 6, w & 255, (w >> 8) & 255, w >> 16, h & 255, (h >> 8) & 255, h >> 16);
  } else if (kind === "VP8 ") {
    data.splice(3, 7, 0x9d, 0x01, 0x2a, ...u16(width, true), ...u16(height, true));
  } else {
    const bits = (width - 1) | ((height - 1) << 14);
    data.splice(0, 5, 0x2f, ...u32(bits >>> 0, true));
  }
  const body = [
    ...ascii("WEBP"),
    ...ascii(kind),
    ...u32(data.length, true),
    ...data,
    ...extra.flat(),
  ];
  return new Uint8Array([...ascii("RIFF"), ...u32(body.length, true), ...body]);
}

/** A RIFF chunk, padded to an even length. */
function riff(type: string, data: number[]): number[] {
  return [...ascii(type), ...u32(data.length, true), ...data, ...(data.length % 2 ? [0] : [])];
}

const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
const GIF = new Uint8Array([...ascii("GIF89a"), ...u16(640, true), ...u16(480, true), 0, 0, 0]);

Deno.test("REQ-109: the header's pixel count, for each raster type", () => {
  assertEquals(pixelCount("image/png", png(800, 600)), 480_000);
  assertEquals(pixelCount("image/gif", GIF), 307_200);
  assertEquals(pixelCount("image/jpeg", jpeg(4000, 3000)), 12_000_000);
  assertEquals(pixelCount("image/jpeg", jpeg(10, 20, tiff([2]))), 200);
  assertEquals(pixelCount("image/webp", webp("VP8X", 3000, 2000)), 6_000_000);
  assertEquals(pixelCount("image/webp", webp("VP8 ", 300, 200)), 60_000);
  assertEquals(pixelCount("image/webp", webp("VP8L", 1000, 1000)), 1_000_000);
  // A header that cannot be read.
  assertEquals(pixelCount("image/png", png(1, 1).slice(0, 20)), null);
  assertEquals(pixelCount("image/jpeg", new Uint8Array([0xff, 0xd8, 0xff, 0xd9])), null);
});

Deno.test("REQ-109, VR-19: files that are no picture of their extension are refused", () => {
  const refused = { ok: false, message: "M-25" } as const;
  assertEquals(checkUpload("notes.txt", new TextEncoder().encode("hello"), []), refused);
  // The extension must name the type of the content (VR-19).
  assertEquals(checkUpload("photo.jpg", png(10, 10), []), refused);
  assertEquals(checkUpload("photo", png(10, 10), []), refused);
  assertEquals(checkUpload("photo.PNG", png(10, 10), []), { ok: true, type: "image/png" });
  assertEquals(checkUpload("drawing.svg", SVG, []), { ok: true, type: "image/svg+xml" });
  assertEquals(checkUpload("anim.gif", GIF, []), { ok: true, type: "image/gif" });
  assertEquals(checkUpload("shot.webp", webp("VP8X", 10, 10), []), {
    ok: true,
    type: "image/webp",
  });
  assertEquals(checkUpload("photo.jpeg", jpeg(10, 10), []), { ok: true, type: "image/jpeg" });
});

Deno.test("REQ-109: more than 40 million pixels are refused", () => {
  assertEquals(checkUpload("big.png", png(10_000, 5_000), []), { ok: false, message: "M-25" });
  assertEquals(checkUpload("edge.png", png(8_000, 5_000), []).ok, true);
  assertEquals(checkUpload("broken.png", png(1, 1).slice(0, 20), []).ok, false);
});

Deno.test("REQ-111: 10 MiB per file, 20 MiB and 20 files per save", () => {
  const sized = (size: number) => {
    const bytes = new Uint8Array(size);
    bytes.set(png(10, 10));
    return bytes;
  };
  const file = (size: number) => ({ path: "images/a.png", bytes: sized(size) });
  assertEquals(checkUpload("a.png", sized(MAX_IMAGE_BYTES), []).ok, true);
  assertEquals(checkUpload("a.png", sized(MAX_IMAGE_BYTES + 1), []), {
    ok: false,
    message: "M-25",
  });
  // All new files of the save together.
  const two = [file(MAX_IMAGE_BYTES), file(MAX_NEW_FILES_BYTES - MAX_IMAGE_BYTES - 100)];
  assertEquals(checkUpload("a.png", sized(100), two).ok, true);
  assertEquals(checkUpload("a.png", sized(101), two), { ok: false, message: "M-25" });
  // The 21st file of one save.
  const twenty = Array.from({ length: 20 }, () => file(100));
  assertEquals(checkUpload("a.png", sized(100), twenty.slice(1)).ok, true);
  assertEquals(checkUpload("a.png", sized(100), twenty), { ok: false, message: "M-32" });
});

Deno.test("REQ-129: a GPS location in EXIF or XMP is found", () => {
  assertEquals(hasLocation("image/jpeg", jpeg(10, 10, tiff([1, 2, 3, 4]))), true);
  assertEquals(hasLocation("image/jpeg", jpeg(10, 10, tiff([4], false))), true);
  assertEquals(hasLocation("image/png", png(10, 10, chunk("eXIf", tiff([2])))), true);
  const exif = [...ascii("Exif\0\0"), ...tiff([2])];
  assertEquals(
    hasLocation("image/webp", webp("VP8X", 10, 10, riff("ICCP", [1]), riff("EXIF", exif))),
    true,
  );
  assertEquals(hasLocation("image/webp", webp("VP8X", 10, 10, riff("EXIF", tiff([2])))), true);
  assertEquals(hasLocation("image/webp", webp("VP8X", 10, 10, riff("EXIF", tiff([1])))), false);
  const xmp = ascii('<x:xmpmeta><rdf:Description exif:GPSLatitude="52,31N"/></x:xmpmeta>');
  assertEquals(hasLocation("image/png", png(10, 10, chunk("iTXt", xmp))), true);
  // EXIF without a position, no EXIF, and broken metadata: no location.
  assertEquals(hasLocation("image/jpeg", jpeg(10, 10, tiff([0, 6]))), false);
  assertEquals(hasLocation("image/jpeg", jpeg(10, 10)), false);
  assertEquals(hasLocation("image/png", png(10, 10, chunk("eXIf", [1, 2, 3]))), false);
  assertEquals(
    hasLocation("image/jpeg", jpeg(10, 10, [...ascii("II"), 42, 0, 255, 255, 0, 0])),
    false,
  );
  assertEquals(hasLocation("image/svg+xml", SVG), false);
});
