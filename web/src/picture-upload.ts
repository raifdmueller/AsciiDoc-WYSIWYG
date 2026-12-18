/**
 * The checks of a picked file before it becomes a new picture (REQ-109, REQ-111, REQ-129): type
 * and content (VR-19), the pixel count its header declares, the size limits of one save, and a
 * GPS location in its metadata. Pure: the bytes and the save's other new files decide.
 */
import { extensionType, type ImageType, sniffImageType } from "../../shared/image-type.ts";
import { tooManyPixels } from "../../shared/image-size.ts";
import { MAX_IMAGE_BYTES, type NewFile } from "./document-store.ts";

/** REQ-111: one save carries at most 20 new files of together 20 MiB. */
export const MAX_NEW_FILES = 20;
export const MAX_NEW_FILES_BYTES = 20 * 1024 * 1024;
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
  if (tooManyPixels(type, bytes)) return refused;
  return { ok: true, type };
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
