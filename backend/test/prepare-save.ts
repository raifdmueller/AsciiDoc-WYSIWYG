/** Test helper: a Wiki save's commit on `HEAD`, as the Document Service prepares it (ADR-014). */
import type { NewFile, PrepareResult, SavingWorkingCopy } from "../src/domain/working-copy.ts";

export async function prepareSave(
  wc: SavingWorkingCopy,
  path: string,
  bytes: Uint8Array,
  message: string,
  files: readonly NewFile[] = [],
): Promise<PrepareResult> {
  const base = (await wc.snapshot()).head;
  return await wc.prepareCommit(base, [
    { kind: "document", path, bytes },
    ...files.map((f) => ({ kind: "new-file" as const, path: f.path, bytes: f.bytes })),
  ], message);
}
