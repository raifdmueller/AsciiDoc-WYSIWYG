/**
 * The checks of a picked file before it becomes a new picture (REQ-109, REQ-111, REQ-129): type
 * and content (VR-19), the pixel count its header declares, the size limits of one save, and a
 * GPS location in its metadata. Pure: the bytes and the save's other new files decide.
 */
import { extensionType, type ImageType, sniffImageType } from "../../shared/image-type.ts";
import { MAX_IMAGE_BYTES, type NewFile } from "./document-store.ts";

/** REQ-111: one save carries at most 20 new files of together 20 MiB. */
export const MAX_NEW_FILES = 20;
export const MAX_NEW_FILES_BYTES = 20 * 1024 * 1024;
/** REQ-109, D-R2-2: at most 40 million pixels. */
export const MAX_PIXELS = 40_000_000;
/** REQ-129: the location check reads at most the first 1 MiB. */
const LOCATION_WINDOW = 1024 * 1024;

export type UploadCheck =
  | { ok: true; type: ImageType }
  | { ok: false; message: "M-25" | "M-32" };

/**
 * REQ-109, REQ-111: whether the file `name` with `bytes` may join `unsaved`, the new files the
 * next save would carry. M-32 for the 21st file, M-25 for every other refusal.
 */
export function checkUpload(
  name: string,
  bytes: Uint8Array,
  unsaved: readonly NewFile[],
): UploadCheck {
  if (unsaved.length >= MAX_NEW_FILES) return { ok: false, message: "M-32" };
  const refused = { ok: false, message: "M-25" } as const;
  if (bytes.length > MAX_IMAGE_BYTES) return refused;
  const total = unsaved.reduce((sum, f) => sum + f.bytes.length, bytes.length);
  if (total > MAX_NEW_FILES_BYTES) return refused;
  const type = sniffImageType(bytes);
  if (type === null || extensionType(name) !== type) return refused;
  if (type !== "image/svg+xml") {
    const pixels = pixelCount(type, bytes);
    if (pixels === null || pixels > MAX_PIXELS) return refused;
  }
  return { ok: true, type };
}

/** The width times height a raster header declares; null if it cannot be read. */
export function pixelCount(type: ImageType, bytes: Uint8Array): number | null {
  const size = dimensions(type, bytes);
  return size === null ? null : size[0] * size[1];
}

function dimensions(type: ImageType, b: Uint8Array): [number, number] | null {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const fits = (end: number) => end <= b.length;
  switch (type) {
    case "image/png":
      // The first chunk is IHDR: width and height, big-endian, at 16 and 20.
      if (!fits(24) || ascii(b, 12, 4) !== "IHDR") return null;
      return [view.getUint32(16), view.getUint32(20)];
    case "image/gif":
      return fits(10) ? [view.getUint16(6, true), view.getUint16(8, true)] : null;
    case "image/jpeg":
      return jpegDimensions(b, view);
    case "image/webp":
      return webpDimensions(b, view);
    default:
      return null;
  }
}

/** The frame size of the first start-of-frame segment (SOF0 to SOF15 without DHT, JPG, DAC). */
function jpegDimensions(b: Uint8Array, view: DataView): [number, number] | null {
  let at = 2;
  while (at + 9 <= b.length) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1];
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return [view.getUint16(at + 7), view.getUint16(at + 5)];
    }
    // Markers without a length: TEM and RST0 to RST7.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null;
    at += 2 + view.getUint16(at + 2);
  }
  return null;
}

/** The canvas of VP8X, or the frame of a lossy (VP8) or lossless (VP8L) image. */
function webpDimensions(b: Uint8Array, view: DataView): [number, number] | null {
  if (b.length < 30) return null;
  const chunk = ascii(b, 12, 4);
  const u24 = (at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
  if (chunk === "VP8X") return [u24(24) + 1, u24(27) + 1];
  if (chunk === "VP8 ") {
    return [view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff];
  }
  if (chunk === "VP8L") {
    if (b[20] !== 0x2f) return null;
    const bits = view.getUint32(21, true);
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
  }
  return null;
}

/**
 * REQ-129, T-023: whether the first 1 MiB holds a GPS location, in EXIF (JPEG APP1, PNG `eXIf`,
 * WebP `EXIF`) or in XMP. Any error counts as no location; the check never blocks an upload.
 */
export function hasLocation(type: ImageType, bytes: Uint8Array): boolean {
  try {
    const b = bytes.subarray(0, LOCATION_WINDOW);
    if (/GPSLatitude|GPSLongitude/.test(latin1(b))) return true;
    return exifBlocks(type, b).some(hasGpsIfd);
  } catch {
    return false;
  }
}

/** The TIFF structures of EXIF metadata in the file. */
function exifBlocks(type: ImageType, b: Uint8Array): Uint8Array[] {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const blocks: Uint8Array[] = [];
  const withoutHeader = (block: Uint8Array) =>
    ascii(block, 0, 6) === "Exif\0\0" ? block.subarray(6) : block;
  if (type === "image/jpeg") {
    let at = 2;
    while (at + 4 <= b.length && b[at] === 0xff && b[at + 1] !== 0xda) {
      const length = view.getUint16(at + 2);
      if (b[at + 1] === 0xe1) {
        const block = b.subarray(at + 4, at + 2 + length);
        if (ascii(block, 0, 6) === "Exif\0\0") blocks.push(block.subarray(6));
      }
      at += 2 + length;
    }
  } else if (type === "image/png") {
    let at = 8;
    while (at + 8 <= b.length) {
      const length = view.getUint32(at);
      if (ascii(b, at + 4, 4) === "eXIf") blocks.push(b.subarray(at + 8, at + 8 + length));
      at += 12 + length;
    }
  } else if (type === "image/webp") {
    let at = 12;
    while (at + 8 <= b.length) {
      const length = view.getUint32(at + 4, true);
      if (ascii(b, at, 4) === "EXIF") {
        blocks.push(withoutHeader(b.subarray(at + 8, at + 8 + length)));
      }
      at += 8 + length + (length % 2);
    }
  }
  return blocks;
}

/** Whether IFD0 of a TIFF structure points to a GPS IFD with a latitude or longitude. */
function hasGpsIfd(tiff: Uint8Array): boolean {
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const order = ascii(tiff, 0, 2);
  if (order !== "II" && order !== "MM") return false;
  const little = order === "II";
  const tags = (ifd: number) => {
    const count = view.getUint16(ifd, little);
    return Array.from({ length: count }, (_, i) => {
      const entry = ifd + 2 + i * 12;
      return { tag: view.getUint16(entry, little), value: view.getUint32(entry + 8, little) };
    });
  };
  const gps = tags(view.getUint32(4, little)).find((t) => t.tag === 0x8825);
  // GPSLatitude is tag 2, GPSLongitude tag 4.
  return gps !== undefined && tags(gps.value).some((t) => t.tag === 2 || t.tag === 4);
}

function ascii(b: Uint8Array, at: number, length: number): string {
  return String.fromCharCode(...b.subarray(at, at + length));
}

function latin1(b: Uint8Array): string {
  return new TextDecoder("latin1").decode(b);
}
