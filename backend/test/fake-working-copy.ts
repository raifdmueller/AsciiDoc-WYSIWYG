// In-memory WorkingCopy for service tests (Chicago style: a fake, not a mock).
import type { DocumentFile, Readiness, WorkingCopy } from "../src/domain/working-copy.ts";

export class FakeWorkingCopy implements WorkingCopy {
  constructor(readonly files: Map<string, Uint8Array<ArrayBuffer>> = new Map()) {}

  readiness(): Promise<Readiness> {
    return Promise.resolve({ ready: true, root: "/project", name: "project" });
  }

  async resolveDocument(path: string): Promise<"found" | "not-found"> {
    return (await this.readDocument(path, Infinity)).kind === "found" ? "found" : "not-found";
  }

  readDocument(path: string, maxBytes: number): Promise<DocumentFile> {
    const bytes = this.files.get(path);
    if (bytes === undefined) return Promise.resolve({ kind: "not-found" });
    if (bytes.length > maxBytes) return Promise.resolve({ kind: "too-large" });
    return Promise.resolve({ kind: "found", bytes });
  }
}
