/** Document Service, the domain core (arc42 chapter 5). SUC-03 now; the save workflow follows in #8. */
import { checkDocumentPath } from "./document-path.ts";
import type { WorkingCopy } from "./working-copy.ts";

/** VR-05 (proposed value, decision pending in #8). */
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

export type LoadError = "INVALID_PATH" | "NOT_FOUND" | "TOO_LARGE" | "UNSUPPORTED_ENCODING";

export type LoadResult =
  | { ok: true; path: string; content: string; revision: string }
  | { ok: false; error: LoadError };

export class DocumentService {
  constructor(private readonly workingCopy: WorkingCopy) {}

  async load(path: string): Promise<LoadResult> {
    if (!checkDocumentPath(path).ok) return { ok: false, error: "INVALID_PATH" };
    const file = await this.workingCopy.readDocument(path, MAX_DOCUMENT_BYTES);
    if (file.kind === "not-found") return { ok: false, error: "NOT_FOUND" };
    if (file.kind === "too-large") return { ok: false, error: "TOO_LARGE" };
    let content: string;
    try {
      content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(file.bytes);
    } catch {
      return { ok: false, error: "UNSUPPORTED_ENCODING" };
    }
    return { ok: true, path, content, revision: await revisionOf(file.bytes) };
  }
}

/** Revision (glossary): `sha256:` and the lowercase hex SHA-256 of the file bytes. */
export async function revisionOf(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return "sha256:" + [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}
