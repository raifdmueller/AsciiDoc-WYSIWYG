/** Port owned by the domain (arc42 chapter 5); the Working Copy Adapter implements it. */

export type NotReadyReason =
  | "not-a-working-copy"
  | "not-top-level"
  | "no-upstream"
  | "unshared-commits";

export type Readiness =
  | { ready: true; root: string; name: string }
  | { ready: false; reason: NotReadyReason };

export interface WorkingCopy {
  /** SUC-01 steps 2 and 3, without network access. */
  readiness(): Promise<Readiness>;
  /** VR-04: does a syntactically valid path name a regular file inside the project, outside `.git`? */
  resolveDocument(path: string): Promise<"found" | "not-found">;
}
