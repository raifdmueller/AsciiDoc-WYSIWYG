/**
 * REQ-109, D-R2-2: the pixel count a raster picture's header declares, and the limit of 40 million
 * pixels. The browser checks it before an upload; the backend checks it for every new file.
 */
import type { ImageType } from "./image-type.ts";

/** REQ-109, D-R2-2: at most 40 million pixels. */
export const MAX_PIXELS = 40_000_000;

/**
 * REQ-109: whether a picture of `type` declares more than MAX_PIXELS, or a raster header that
 * cannot be read. SVG has no pixel count.
 */
export function tooManyPixels(type: ImageType, bytes: Uint8Array): boolean {
  if (type === "image/svg+xml") return false;
  const pixels = pixelCount(type, bytes);
  return pixels === null || pixels > MAX_PIXELS;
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

function ascii(b: Uint8Array, at: number, length: number): string {
  return String.fromCharCode(...b.subarray(at, at + length));
}
