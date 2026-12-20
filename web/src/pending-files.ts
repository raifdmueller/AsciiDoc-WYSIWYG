/**
 * REQ-113, UC-09 7 and 8, BR-38: the new files of the open document. It adds, names, renames and
 * picks the files a save sends; the Session keeps the text, the draft and the read-only state.
 */
import type { NewFile, NewFileCheck } from "./document-store.ts";
import { comparisonKey, newFileName, numbered } from "../../shared/new-file-path.ts";
import { newPictureFolder, pictureTarget } from "./new-picture.ts";
import { headerImagesdir, locatePicture } from "../../shared/picture-location.ts";
import { checkUpload, hasLocation } from "./picture-upload.ts";
import type { MessageId } from "./messages.ts";
import type { FinalSequence } from "./model/document.ts";
import { imageTargets } from "./model/sequence-kinds.ts";

/** REQ-110: the names an upload tries, the first one and then `-2` … `-10`. */
const NAME_TRIES = 10;

/** What the files need of the open document: where it lives, its source and its images. */
export interface PictureText {
  path: string;
  written: string;
  shown: FinalSequence;
}

export interface Renamed {
  target: string;
  to: string;
}

/** UC-09 7 and 8: a picked file, checked and named, or why it was refused. */
export type Named =
  | { ok: true; path: string; target: string; renamed: boolean; hint?: "M-30" }
  | { ok: false; message: MessageId };

/** BR-38: the next free name of a taken file and the targets that name it. */
export type Renaming =
  | { ok: true; path: string; name: string; renamed: Renamed[] }
  | { ok: false; message: MessageId };

type FreePath = { ok: true; path: string } | { ok: false; message: MessageId };

export class PendingFiles {
  private files: NewFile[] = [];
  /** REQ-113: the paths of files a save stored; they are not sent again. */
  private stored = new Set<string>();

  constructor(private readonly checkNewFile: (path: string) => Promise<NewFileCheck>) {}

  /** REQ-113: every new file of the open document. */
  get all(): readonly NewFile[] {
    return this.files;
  }

  /** REQ-113: the files no save stored. */
  get unsaved(): NewFile[] {
    return this.files.filter((f) => !this.stored.has(f.path));
  }

  /** A file joins the list; one with the same path is replaced. */
  add(file: NewFile): void {
    this.files = [...this.files.filter((f) => f.path !== file.path), file];
  }

  /** REQ-112: the files of a restored draft, none of them stored. */
  restore(files: NewFile[]): void {
    this.files = files;
    this.stored = new Set();
  }

  /** Another document starts without new files. */
  clear(): void {
    this.restore([]);
  }

  /** A save stored these files. */
  markStored(files: readonly NewFile[]): void {
    for (const f of files) this.stored.add(f.path);
  }

  /**
   * REQ-113: the unsaved files an image of `text` names; a file added and removed again is not
   * sent. A target names a pending file if the search of VR-23 finds it among them.
   */
  toSend(text: PictureText): NewFile[] {
    const unsaved = this.unsaved;
    if (unsaved.length === 0) return [];
    const paths = new Set(unsaved.map((f) => f.path));
    const imagesdir = headerImagesdir(text.written);
    const named = new Set<string>();
    for (const target of imageTargets(text.shown)) {
      const at = locatePicture(target, text.path, imagesdir, paths);
      if (at.kind === "file" && paths.has(at.path)) named.add(at.path);
    }
    return unsaved.filter((f) => named.has(f.path));
  }

  /**
   * UC-09 7 and 8, REQ-109 to REQ-111, REQ-129: checks a picked file, names it by VR-18 in the
   * folder of VR-23 and asks the backend whether the name is free (SUC-12). `images`: the
   * project's image files (SUC-10). The file is not added yet.
   */
  async name(
    picked: { name: string; bytes: Uint8Array },
    text: PictureText,
    images: ReadonlySet<string>,
  ): Promise<Named> {
    const check = checkUpload(picked.name, picked.bytes, this.unsaved);
    if (!check.ok) return check;
    const targets = imageTargets(text.shown);
    const imagesdir = headerImagesdir(text.written);
    const folder = newPictureFolder(text.path, imagesdir, targets, images);
    const name = newFileName(picked.name, check.type);
    const free = await this.freePath(folder, name, 1, images);
    if (!free.ok) return free;
    const named: Named = {
      ok: true,
      path: free.path,
      target: pictureTarget(free.path, text.path, imagesdir, targets, images),
      renamed: free.path.split("/").pop() !== name,
    };
    if (hasLocation(check.type, picked.bytes)) named.hint = "M-30";
    return named;
  }

  /**
   * SM-03 Saving -> Dirty on `409 NAME_TAKEN` (BR-38: the backend never renames): the next free
   * number for the pending file at `path`, and the targets of `text` that name it. Nothing
   * changes until `rename`.
   */
  async renaming(path: string, text: PictureText): Promise<Renaming> {
    if (!this.files.some((f) => f.path === path)) return { ok: false, message: "M-09" };
    const slash = path.lastIndexOf("/");
    const folder = path.slice(0, Math.max(slash, 0));
    const name = path.slice(slash + 1);
    // `new-2.png` taken: go on with `new-3.png`, not `new-2-2.png`.
    const numberedName = name.match(/^(.+)-(\d{1,3})(\.[a-z]+)$/);
    const [base, first] = numberedName === null
      ? [name, 2]
      : [`${numberedName[1]}${numberedName[3]}`, Number(numberedName[2]) + 1];
    const free = await this.freePath(folder, base, first, new Set([path]));
    if (!free.ok) return free;
    const paths = new Set(this.unsaved.map((f) => f.path));
    const imagesdir = headerImagesdir(text.written);
    const newName = free.path.slice(slash + 1);
    const renamed = imageTargets(text.shown).flatMap((target) => {
      const at = locatePicture(target, text.path, imagesdir, paths);
      if (at.kind !== "file" || at.path !== path) return [];
      return [{ target, to: target.slice(0, target.lastIndexOf("/") + 1) + newName }];
    });
    return { ok: true, path: free.path, name: newName, renamed };
  }

  /** BR-38: the pending file at `path` takes the name `to`. */
  rename(path: string, to: string): void {
    this.files = this.files.map((f) => f.path === path ? { ...f, path: to } : f);
  }

  /**
   * REQ-110, BR-38: the first free path in `folder` for `name`, numbered from `first` (1: the
   * name itself), skipping names of `images` and of pending files by the comparison key (VR-24).
   */
  private async freePath(
    folder: string,
    name: string,
    first: number,
    images: ReadonlySet<string>,
  ): Promise<FreePath> {
    const known = new Set([...images, ...this.files.map((f) => f.path)].map(comparisonKey));
    for (let n = first; n < first + NAME_TRIES; n++) {
      const file = n === 1 ? name : numbered(name, n);
      const path = folder === "" ? file : `${folder}/${file}`;
      if (known.has(comparisonKey(path))) continue;
      const answer = await this.checkNewFile(path);
      if (answer === "free") return { ok: true, path };
      if (answer === "lfs") return { ok: false, message: "M-28" };
      if (answer !== "taken") return { ok: false, message: "M-31" };
    }
    return { ok: false, message: "M-31" };
  }
}
