/**
 * VR-23 for a new picture: the folder a new image file goes to, and the target the document uses
 * for a file. Pure: the document's path, its header `imagesdir`, its image targets and the
 * project's image files decide.
 */
import { locatePicture } from "../../shared/picture-location.ts";

/**
 * VR-23 "folder for a new image": the header's `imagesdir`; else the folder of most of the
 * document's pictures; else the nearest `images` folder towards the root that holds tracked
 * images; else `images` next to the document. Rule 3 (where the pictures of the other documents in
 * the folder are) needs their sources, which the editor does not load; rule 4 stands in for it.
 */
export function newPictureFolder(
  documentPath: string,
  imagesdir: string | null,
  targets: readonly string[],
  images: ReadonlySet<string>,
): string {
  const folder = folderOf(documentPath);
  if (imagesdir !== null) {
    const joined = normalized([...folder, ...imagesdir.split("/")]);
    if (joined !== null) return joined.join("/");
  }
  const counts = new Map<string, number>();
  for (const target of targets) {
    const at = locatePicture(target, documentPath, null, images);
    if (at.kind !== "file" || !images.has(at.path)) continue;
    const home = folderOf(at.path).join("/");
    counts.set(home, (counts.get(home) ?? 0) + 1);
  }
  let best: string | null = null;
  for (const [home, n] of counts) if (best === null || n > counts.get(best)!) best = home;
  if (best !== null) return best;
  for (let depth = folder.length; depth >= 0; depth--) {
    const candidate = [...folder.slice(0, depth), "images"].join("/");
    if ([...images].some((p) => p.startsWith(`${candidate}/`))) return candidate;
  }
  return [...folder, "images"].join("/");
}

/**
 * VR-23: the target for the file at `path`, in the form of the document's other references to
 * that folder, else the bare name, else the path relative to the folder the search starts from;
 * the first form that names the file, with the file counted as present, wins.
 */
export function pictureTarget(
  path: string,
  documentPath: string,
  imagesdir: string | null,
  targets: readonly string[],
  images: ReadonlySet<string>,
): string {
  const present = new Set([...images, path]);
  const names = (target: string) => {
    const at = locatePicture(target, documentPath, imagesdir, present);
    return at.kind === "file" && at.path === path;
  };
  const home = folderOf(path).join("/");
  const name = path.split("/").pop()!;
  const forms: string[] = [];
  for (const target of targets) {
    const at = locatePicture(target, documentPath, imagesdir, images);
    if (at.kind !== "file" || folderOf(at.path).join("/") !== home) continue;
    const slash = target.lastIndexOf("/");
    forms.push(`${target.slice(0, slash + 1)}${name}`);
  }
  const start = imagesdir === null
    ? folderOf(documentPath)
    : normalized([...folderOf(documentPath), ...imagesdir.split("/")]) ?? [];
  const relative = relativePath(start, path.split("/"));
  return [...forms, name, relative].find(names) ?? relative;
}

/** The segments of the folder `path` lies in. */
function folderOf(path: string): string[] {
  return path.split("/").slice(0, -1);
}

/** Segments without `.` and empty ones, `..` resolved; null above the root. */
function normalized(segments: readonly string[]): string[] | null {
  const out: string[] = [];
  for (const s of segments) {
    if (s === "" || s === ".") continue;
    if (s === "..") {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(s);
  }
  return out;
}

/** `to` (a file's segments) relative to the folder `from`. */
function relativePath(from: readonly string[], to: readonly string[]): string {
  let common = 0;
  while (common < from.length && common < to.length - 1 && from[common] === to[common]) common++;
  return [...from.slice(common).map(() => ".."), ...to.slice(common)].join("/");
}
