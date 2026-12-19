/**
 * REQ-103, REQ-108: loads pictures through the image request (SUC-10) of the DocumentStore, at
 * most four at a time. Each picture is fetched once per opened document; a failed one too, so it
 * is not requested again. A new loader goes with each opened document.
 */
import type { DocumentStore, NewFile } from "./document-store.ts";
import { sniffImageType } from "../../shared/image-type.ts";
import { tooManyPixels } from "../../shared/image-size.ts";
import {
  headerImagesdir,
  locatePicture,
  type PictureTarget,
} from "../../shared/picture-location.ts";

/** `not-found`: "Picture not found"; `cannot-show`: "Picture cannot be shown" (REQ-108). */
export type PictureLoad =
  | { readonly ok: true; readonly blob: Blob }
  | { readonly ok: false; readonly reason: "not-found" | "cannot-show" };

/** REQ-103: pictures that load at the same time. */
export const PICTURES_AT_ONCE = 4;

export class PictureLoader {
  private readonly loads = new Map<string, Promise<PictureLoad>>();
  private readonly waiting: (() => void)[] = [];
  private active = 0;

  constructor(
    private readonly store: Pick<DocumentStore, "readImage">,
    private readonly limit = PICTURES_AT_ONCE,
  ) {}

  /** The picture at the project path `path`. */
  load(path: string): Promise<PictureLoad> {
    let load = this.loads.get(path);
    if (load === undefined) {
      load = this.queued(() => this.fetch(path));
      this.loads.set(path, load);
    }
    return load;
  }

  private async fetch(path: string): Promise<PictureLoad> {
    const outcome = await this.store.readImage(path).catch(() => null);
    if (outcome === null) return { ok: false, reason: "cannot-show" };
    if (outcome.ok) {
      // REQ-109, #104: a picture anyone committed is not decoded above 40 million pixels.
      if (tooManyPixels(outcome.type, outcome.bytes)) return { ok: false, reason: "cannot-show" };
      // The content type is the one the backend reported (REQ-103).
      return { ok: true, blob: new Blob([outcome.bytes as BlobPart], { type: outcome.type }) };
    }
    return { ok: false, reason: outcome.reason === "not-found" ? "not-found" : "cannot-show" };
  }

  private async queued<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) await new Promise<void>((r) => this.waiting.push(r));
    else this.active++;
    try {
      return await task();
    } finally {
      const next = this.waiting.shift();
      if (next !== undefined) next();
      else this.active--;
    }
  }
}

const NO_IMAGES: ReadonlySet<string> = new Set();

/**
 * The pictures of one opened document (REQ-103, VR-23): where each target lies and its bytes.
 * The project's image list is fetched once, when the first file reference needs it; without a
 * list the search falls back to the document's folder and the backend decides. New files that
 * are not saved yet (`pending`, REQ-113) count as present and show from their bytes.
 */
export class DocumentPictures {
  private readonly loader: PictureLoader;
  private images: Promise<ReadonlySet<string>> | null = null;

  /** `source`: the document's text as it stands, whose header names `imagesdir` (#101). */
  constructor(
    private readonly store: Pick<DocumentStore, "readImage" | "listImages">,
    readonly path: string,
    private readonly source: () => string,
    private readonly pending: () => readonly NewFile[] = () => [],
  ) {
    this.loader = new PictureLoader(store);
  }

  async locate(target: string): Promise<PictureTarget> {
    const imagesdir = headerImagesdir(this.source());
    const first = locatePicture(target, this.path, imagesdir, NO_IMAGES);
    if (first.kind !== "file" || imagesdir !== null) return first;
    const present = new Set([...await this.projectImages(), ...this.pending().map((f) => f.path)]);
    return locatePicture(target, this.path, imagesdir, present);
  }

  /** SUC-10: the project's image files, fetched once; none if the list cannot be had. */
  projectImages(): Promise<ReadonlySet<string>> {
    this.images ??= this.store.listImages().then(
      (list) => list.ok ? new Set(list.paths) : NO_IMAGES,
      () => NO_IMAGES,
    );
    return this.images;
  }

  load(path: string): Promise<PictureLoad> {
    const file = this.pending().find((f) => f.path === path);
    if (file === undefined) return this.loader.load(path);
    const type = sniffImageType(file.bytes) ?? "application/octet-stream";
    return Promise.resolve({ ok: true, blob: new Blob([file.bytes as BlobPart], { type }) });
  }
}
