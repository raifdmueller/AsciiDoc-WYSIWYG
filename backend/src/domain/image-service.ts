/**
 * Image Service (arc42 chapter 5): SUC-10, the image list and the image request. Only files Git
 * tracks, or untracked files it does not ignore (D-R2-9), are served; their type comes from their
 * first bytes and must match the extension (VR-19). Image requests share one queue with the new
 * file checks of SUC-12: at most four run, at most 64 wait.
 */
import { type ImageType, imageType } from "../../../shared/image-type.ts";
import {
  checkImagePath,
  compareCodePoints,
  isListableImage,
} from "../../../shared/document-path.ts";
import { newFilePathProblem } from "../../../shared/new-file-path.ts";
import type { WorkingCopy } from "./working-copy.ts";

/** REQ-126, VR-19: the largest image the backend serves. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** SUC-10: the image list holds at most this many paths. */
export const MAX_LISTED_IMAGES = 10_000;
/** SUC-10: image requests that run at the same time, and that may wait. */
export const RUNNING_IMAGE_REQUESTS = 4;
export const WAITING_IMAGE_REQUESTS = 64;

export type ImageError =
  | "INVALID_PATH"
  | "NOT_FOUND"
  | "TOO_LARGE"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "BUSY";

export type ImageResult =
  | { ok: true; bytes: Uint8Array<ArrayBuffer>; type: ImageType }
  | { ok: false; error: ImageError };

export type ImageListResult =
  | { ok: true; paths: string[]; truncated: boolean }
  | { ok: false; error: "BUSY" | "INTERNAL"; detail?: string };

const BUSY = Symbol("busy");

/** SUC-10: a queue of at most `running` tasks at once and `waiting` behind them. */
export class RequestQueue {
  private active = 0;
  private readonly queued: (() => void)[] = [];

  constructor(
    private readonly running = RUNNING_IMAGE_REQUESTS,
    private readonly waiting = WAITING_IMAGE_REQUESTS,
  ) {}

  /** Runs `task` when a place is free; `BUSY` at once if the queue is full. */
  async run<T>(task: () => Promise<T>): Promise<T | typeof BUSY> {
    if (this.active >= this.running) {
      if (this.queued.length >= this.waiting) return BUSY;
      // The task that ends hands its place over; `active` stays.
      await new Promise<void>((resolve) => this.queued.push(resolve));
    } else this.active++;
    try {
      return await task();
    } finally {
      const next = this.queued.shift();
      if (next !== undefined) next();
      else this.active--;
    }
  }
}

/** SUC-12: the answer to the new-file check. */
export type NewFileResult =
  | { ok: true; free: true }
  | { ok: true; free: false; reason: "taken" | "lfs" | "unavailable" }
  | { ok: false; error: "INVALID_PATH" | "BUSY" | "INTERNAL"; detail?: string };

export class ImageService {
  private listing = false;

  constructor(
    private readonly workingCopy: WorkingCopy,
    private readonly queue: RequestQueue,
  ) {}

  /** SUC-10: tracked image files, as SUC-06 lists documents. */
  async list(): Promise<ImageListResult> {
    if (this.listing) return { ok: false, error: "BUSY" };
    this.listing = true;
    try {
      const strict = new TextDecoder("utf-8", { fatal: true });
      const candidates: string[] = [];
      for (const raw of await this.workingCopy.listDocuments()) {
        let path: string;
        try {
          path = strict.decode(raw);
        } catch {
          continue;
        }
        if (isListableImage(path)) candidates.push(path);
      }
      candidates.sort(compareCodePoints);
      // VR-04 runs in path order only until one path more than the limit is accepted (S-11).
      const paths: string[] = [];
      for (const path of candidates) {
        if (await this.workingCopy.resolveImage(path) !== "found") continue;
        paths.push(path);
        if (paths.length > MAX_LISTED_IMAGES) break;
      }
      const truncated = paths.length > MAX_LISTED_IMAGES;
      return { ok: true, paths: paths.slice(0, MAX_LISTED_IMAGES), truncated };
    } catch (e) {
      return { ok: false, error: "INTERNAL", detail: e instanceof Error ? e.message : String(e) };
    } finally {
      this.listing = false;
    }
  }

  /** SUC-10: one image file for display. */
  async read(path: string): Promise<ImageResult> {
    if (!checkImagePath(path).ok) return { ok: false, error: "INVALID_PATH" };
    const result = await this.queue.run(() => this.readNow(path));
    return result === BUSY ? { ok: false, error: "BUSY" } : result;
  }

  /**
   * SUC-12: whether a new image file may be created at `path`. Advice only; the save checks again.
   * `unavailable` covers ignored paths, folders behind links and Git attributes alike (T-010).
   */
  async checkNewFile(path: string): Promise<NewFileResult> {
    if (!checkImagePath(path).ok || newFilePathProblem(path, () => true) !== null) {
      return { ok: false, error: "INVALID_PATH" };
    }
    try {
      const state = await this.queue.run(() => this.workingCopy.checkNewPath(path));
      if (state === BUSY) return { ok: false, error: "BUSY" };
      if (state.kind === "free") return { ok: true, free: true };
      const reason = state.kind === "refused" ? "unavailable" : state.kind;
      return { ok: true, free: false, reason };
    } catch (e) {
      return { ok: false, error: "INTERNAL", detail: e instanceof Error ? e.message : String(e) };
    }
  }

  private async readNow(path: string): Promise<ImageResult> {
    if (!await this.workingCopy.isVisible(path)) return { ok: false, error: "NOT_FOUND" };
    const file = await this.workingCopy.readImage(path, MAX_IMAGE_BYTES);
    if (file.kind === "not-found") return { ok: false, error: "NOT_FOUND" };
    if (file.kind === "too-large") return { ok: false, error: "TOO_LARGE" };
    const type = imageType(path, file.bytes);
    if (type === null) return { ok: false, error: "UNSUPPORTED_MEDIA_TYPE" };
    return { ok: true, bytes: file.bytes, type };
  }
}
