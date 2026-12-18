/**
 * Where the file of an image target is (VR-23), and which targets are no file reference and are
 * never requested (REQ-108). Pure: the project's image list (SUC-10) says which files exist.
 */
import { checkImagePath } from "../../shared/document-path.ts";

/** `file`: request `path`; `web`: "Picture from the web"; `unresolved`: "Picture not found". */
export type PictureTarget =
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "web" }
  | { readonly kind: "unresolved" };

const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const IMAGESDIR = "{imagesdir}/";
const WEB: PictureTarget = { kind: "web" };
const UNRESOLVED: PictureTarget = { kind: "unresolved" };

/**
 * VR-23: the file `target` names in the document at `documentPath`. `imagesdir` comes from the
 * header (`headerImagesdir`); `images` holds the project's image files.
 */
export function locatePicture(
  target: string,
  documentPath: string,
  imagesdir: string | null,
  images: ReadonlySet<string>,
): PictureTarget {
  if (SCHEME.test(target) || target.startsWith("//")) return WEB;
  // REQ-108: `{imagesdir}` stands for the folder the rules below find; no other reference.
  const relative = target.startsWith(IMAGESDIR) ? target.slice(IMAGESDIR.length) : target;
  if (/[{}\\]/.test(relative) || relative.startsWith("/")) return UNRESOLVED;
  const folder = documentPath.split("/").slice(0, -1);
  if (imagesdir !== null) {
    const path = joined([...folder, ...imagesdir.split("/")], relative);
    return path === null ? UNRESOLVED : { kind: "file", path };
  }
  // Rule 3: the document's folder and its `images` subfolder, then each parent up to the root.
  const candidates: string[] = [];
  for (let depth = folder.length; depth >= 0; depth--) {
    for (const base of [folder.slice(0, depth), [...folder.slice(0, depth), "images"]]) {
      const path = joined(base, relative);
      if (path !== null) candidates.push(path);
    }
  }
  const found = candidates.find((path) => images.has(path));
  // A file the list does not hold may be untracked; the backend decides (D-R2-9).
  const path = found ?? candidates[0];
  return path === undefined ? UNRESOLVED : { kind: "file", path };
}

/** `relative` below the folder `base`, without `.` and `..`; null outside the project or VR-01 to VR-03. */
function joined(base: readonly string[], relative: string): string | null {
  const segments: string[] = [];
  for (const segment of [...base, ...relative.split("/")]) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (segments.length === 0) return null;
      segments.pop();
    } else segments.push(segment);
  }
  const path = segments.join("/");
  return checkImagePath(path).ok ? path : null;
}

/**
 * VR-23 rule 2: the `imagesdir` the document header sets, if it is a relative path without an
 * attribute reference. The header is comments and attribute entries at the start, the title, and
 * an author and a revision line after it, up to the first blank line; the last entry wins.
 */
export function headerImagesdir(source: string): string | null {
  let value: string | null = null;
  let afterTitle = -1;
  for (const line of source.split("\n")) {
    const text = line.replace(/\r$/, "");
    if (text.trim() === "") break;
    if (afterTitle >= 0) afterTitle++;
    const entry = text.match(/^:(!?)imagesdir(!?):(.*)$/);
    if (entry !== null) {
      value = entry[1] === "" && entry[2] === "" ? entry[3].trim() : null;
    } else if (/^:!?[\w-]+!?:/.test(text) || (text.startsWith("//") && !text.startsWith("///"))) {
      continue;
    } else if (afterTitle < 0 && /^= \S/.test(text)) afterTitle = 0;
    else if (afterTitle < 1 || afterTitle > 2) return null;
  }
  if (value === null || value === "" || SCHEME.test(value)) return null;
  return /[{}\\]/.test(value) || value.startsWith("/") ? null : value;
}
