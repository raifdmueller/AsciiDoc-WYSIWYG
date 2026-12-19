/**
 * SUC-14, SUC-15, VR-23: the picture entries a document refers to, read from its source alone, so
 * the backend can tell them without the editor's document model. The scan reads every line, code
 * blocks and comments included, so it can only over-report: a picture may count as used when it is
 * not, never the other way round. The patterns follow Asciidoctor's block and inline image macros.
 */
import { headerImagesdir, locatePicture } from "./picture-location.ts";

const BLOCK = /^image::(\S|\S.*?\S)\[/gm;
const INLINE = /(?<!\\)image:([^:\s[](?:[^\n[]*[^\s[])?)\[/g;

/** The targets of the image macros in `source`, in the order they appear. */
export function imageMacroTargets(source: string): string[] {
  const found: { at: number; target: string }[] = [];
  for (const m of source.matchAll(BLOCK)) found.push({ at: m.index, target: m[1] });
  for (const m of source.matchAll(INLINE)) found.push({ at: m.index, target: m[1] });
  return found.sort((a, b) => a.at - b.at).map((f) => f.target);
}

/** VR-23: the paths of `pictures` that the document at `documentPath` refers to, sorted. */
export function referencedPictures(
  documentPath: string,
  source: string,
  pictures: ReadonlySet<string>,
): string[] {
  const imagesdir = headerImagesdir(source);
  const named = new Set<string>();
  for (const target of imageMacroTargets(source)) {
    const at = locatePicture(target, documentPath, imagesdir, pictures);
    if (at.kind === "file" && pictures.has(at.path)) named.add(at.path);
  }
  return [...named].sort();
}
