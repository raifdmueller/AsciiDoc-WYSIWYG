/** Port owned by the domain (arc42 chapter 5); the Working Copy Adapter implements it. */

export type NotReadyReason =
  | "not-a-working-copy"
  | "not-top-level"
  | "no-upstream"
  | "unshared-commits";

export type Readiness =
  | { ready: true; root: string; name: string }
  | { ready: false; reason: NotReadyReason };

export type DocumentFile =
  | { kind: "found"; bytes: Uint8Array<ArrayBuffer> }
  | { kind: "not-found" }
  | { kind: "too-large" };

export interface WorkingCopy {
  /** SUC-01 steps 2 and 3, without network access. */
  readiness(): Promise<Readiness>;
  /** VR-04: does a syntactically valid path name a regular file inside the project, outside `.git`? */
  resolveDocument(path: string): Promise<"found" | "not-found">;
  /** Reads the resolved real file (VR-04); files above `maxBytes` are not read (VR-05). */
  readDocument(path: string, maxBytes: number): Promise<DocumentFile>;
}
