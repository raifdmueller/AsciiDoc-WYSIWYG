/**
 * VR-19, D-R2-2: the type of an image file, from its first bytes. PNG, JPEG, GIF and WebP by their
 * signatures; SVG if the file is UTF-8 and its first element, after an XML declaration, comments
 * and a doctype, is `svg`. The extension must name the same type.
 */

export const IMAGE_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
] as const;
export type ImageType = typeof IMAGE_TYPES[number];

const EXTENSIONS: Record<string, ImageType> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
};

/** VR-19: the image extensions, without the dot. */
export const IMAGE_EXTENSIONS: readonly string[] = Object.keys(EXTENSIONS);

/** The type the extension of `path` names, in any letter case; null for no image extension. */
export function extensionType(path: string): ImageType | null {
  const m = path.match(/\.([A-Za-z]+)$/);
  return m === null ? null : EXTENSIONS[m[1].toLowerCase()] ?? null;
}

/** VR-19: the type of a file named `path` with these bytes; null if they do not agree. */
export function imageType(path: string, bytes: Uint8Array): ImageType | null {
  const type = sniffImageType(bytes);
  return type !== null && type === extensionType(path) ? type : null;
}

/** VR-19: the type the first bytes show; null for anything else. */
export function sniffImageType(bytes: Uint8Array): ImageType | null {
  const starts = (sig: readonly number[], at = 0) =>
    bytes.length >= at + sig.length && sig.every((b, i) => bytes[at + i] === b);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts(ascii("GIF87a")) || starts(ascii("GIF89a"))) return "image/gif";
  if (starts(ascii("RIFF")) && starts(ascii("WEBP"), 8)) return "image/webp";
  return isSvg(bytes) ? "image/svg+xml" : null;
}

function ascii(text: string): number[] {
  return [...text].map((c) => c.charCodeAt(0));
}

function isSvg(bytes: Uint8Array): boolean {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return false;
  }
  let i = 0;
  const skipSpace = () => {
    while (i < text.length && /\s/.test(text[i])) i++;
  };
  skipSpace();
  if (text.startsWith("<?xml", i)) {
    const end = text.indexOf("?>", i);
    if (end < 0) return false;
    i = end + 2;
  }
  while (true) {
    skipSpace();
    if (text.startsWith("<!--", i)) {
      const end = text.indexOf("-->", i + 4);
      if (end < 0) return false;
      i = end + 3;
    } else if (text.startsWith("<!DOCTYPE", i)) {
      const subset = text.indexOf("[", i);
      const close = text.indexOf(">", i);
      if (close < 0) return false;
      if (subset >= 0 && subset < close) {
        const end = text.indexOf("]", subset);
        if (end < 0) return false;
        const after = text.indexOf(">", end);
        if (after < 0) return false;
        i = after + 1;
      } else i = close + 1;
    } else break;
  }
  return /^<svg[\s>/]/.test(text.slice(i, i + 5));
}
