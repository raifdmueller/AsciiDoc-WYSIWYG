/**
 * New picture files (UC-09, BR-38): the name the editor derives from a picked file (VR-18), the
 * paths the backend accepts for a new file (VR-24), and the comparison key by which two paths name
 * the same file on Windows and macOS. Shared by backend and browser.
 */
import { checkImagePath } from "./document-path.ts";
import { IMAGE_EXTENSIONS, type ImageType } from "./image-type.ts";

const DEVICE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$|clock\$)$/i;
const NEW_FOLDER = /^[A-Za-z0-9][A-Za-z0-9._ -]*$/;
const NEW_NAME = /^[a-z0-9][a-z0-9._-]{0,94}\.(?:png|jpe?g|gif|webp|svg)$/;
// deno-lint-ignore no-control-regex -- VR-01 refuses control characters on purpose
const VR01_REFUSED = /[\u0000-\u001f\u007f\\:\p{Cf}]/u;

/** VR-24: a Windows device name before the first `.` of a segment. */
const isDevice = (segment: string) => DEVICE.test(segment.split(".")[0]);

/** VR-24: what no segment may have, tracked or not. */
const unsafeSegment = (segment: string) =>
  /[. ]$/.test(segment) || /~[0-9]/.test(segment) || isDevice(segment);

/**
 * VR-24: why the backend refuses `path` as the path of a new file, or null. `tracked` says
 * whether a folder (a path prefix) exists in the project; such a folder may keep its name.
 */
export function newFilePathProblem(
  path: string,
  tracked: (folder: string) => boolean,
): "name" | "folder" | null {
  const segments = path.split("/");
  const name = segments.pop()!;
  for (const [i, segment] of segments.entries()) {
    const folder = segments.slice(0, i + 1).join("/");
    const vr01 = segment !== "" && segment !== "." && segment !== ".." &&
      !VR01_REFUSED.test(segment);
    if (!vr01 || unsafeSegment(segment)) return "folder";
    if (!NEW_FOLDER.test(segment) && !tracked(folder)) return "folder";
  }
  if (!NEW_NAME.test(name) || unsafeSegment(name)) return "name";
  // VR-01 to VR-03 for the whole path: its length and `.git` segments.
  return checkImagePath(path).ok ? null : "folder";
}

/**
 * VR-24: per segment Unicode NFKC, full case folding and no trailing dots and spaces. Two paths
 * with the same key are the same file on Windows and macOS. Upper case then lower case gives
 * the full folding of `ß` (`ss`) and of ligatures that NFKC leaves.
 */
export function comparisonKey(path: string): string {
  return path.split("/").map((segment) =>
    segment.normalize("NFKC").toUpperCase().toLowerCase().normalize("NFKC").replace(/[. ]+$/, "")
  ).join("/");
}

const TYPE_EXTENSIONS: Record<ImageType, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};

/** VR-18: the stem may hold 80 characters, so that a number suffix `-2` … `-999` still fits. */
const MAX_STEM = 80;

/**
 * VR-18: the name of a new file from the picked file's name. Without an image extension, `type`
 * (from the content, VR-19) gives it. The result passes VR-24 in any folder that does.
 */
export function newFileName(picked: string, type: ImageType): string {
  const dot = picked.lastIndexOf(".");
  const extension = dot > 0 ? picked.slice(dot + 1).toLowerCase() : "";
  const known = IMAGE_EXTENSIONS.includes(extension);
  const stem = slug(known ? picked.slice(0, dot) : picked);
  const name = stem === "" ? "image" : isDevice(stem) ? `image-${stem}` : stem;
  return `${name}.${known ? extension : TYPE_EXTENSIONS[type]}`;
}

function slug(text: string): string {
  const plain = text.replaceAll("ß", "ss").replaceAll("ẞ", "ss").normalize("NFKD")
    .replace(/\p{M}/gu, "").toLowerCase();
  const trim = (s: string) => s.replace(/^[._-]+|[._-]+$/g, "");
  return trim(trim(plain.replace(/[^a-z0-9._-]+/g, "-")).slice(0, MAX_STEM));
}

/** BR-38, REQ-110: the name with suffix `-n` (n ≥ 2) before the extension. */
export function numbered(name: string, n: number): string {
  const dot = name.lastIndexOf(".");
  return `${name.slice(0, dot)}-${n}${name.slice(dot)}`;
}
