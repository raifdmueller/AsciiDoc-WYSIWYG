/**
 * Draft Store on the file system (BR-63, BR-100, BR-101): `drafts.json` under the Git directory,
 * replaced through a temporary file and a rename, never read or written through a link.
 */
import {
  type DraftEntry,
  type DraftStore,
  MAX_RECORD_BYTES,
  type ParsedRecord,
  parseRecord,
  writeRecord,
} from "../domain/draft-record.ts";
import { writeFully } from "./write-fully.ts";

export class FileDraftStore implements DraftStore {
  /** `path`: the record file; its folder belongs to the editor (`asciidoc-wysiwyg/`). */
  constructor(private readonly path: string) {}

  private get folder(): string {
    return this.path.slice(0, Math.max(this.path.lastIndexOf("/"), this.path.lastIndexOf("\\")));
  }

  async read(): Promise<ParsedRecord | "linked"> {
    if (await isLink(this.folder) || await isLink(this.path)) return "linked";
    let file: Deno.FsFile;
    try {
      file = await Deno.open(this.path, { read: true });
    } catch (e) {
      if (e instanceof Deno.errors.NotFound) return { entries: [], problems: [] };
      throw e;
    }
    try {
      // One byte more than allowed, so that parseRecord sees a file that is too large.
      const buffer = new Uint8Array(MAX_RECORD_BYTES + 1);
      let length = 0;
      while (length < buffer.length) {
        const n = await file.read(buffer.subarray(length));
        if (n === null) break;
        length += n;
      }
      return parseRecord(buffer.subarray(0, length));
    } finally {
      file.close();
    }
  }

  async write(entries: readonly DraftEntry[]): Promise<"written" | "linked"> {
    if (await isLink(this.folder) || await isLink(this.path)) return "linked";
    await Deno.mkdir(this.folder, { recursive: true });
    if (await isLink(this.folder)) return "linked";
    const temporary = `${this.path}.${crypto.randomUUID()}.tmp`;
    try {
      const file = await Deno.open(temporary, { write: true, createNew: true });
      try {
        await writeFully(file, writeRecord(entries));
        await file.syncData();
      } finally {
        file.close();
      }
      await Deno.rename(temporary, this.path);
    } catch (e) {
      await Deno.remove(temporary).catch(() => {});
      throw e;
    }
    return "written";
  }
}

async function isLink(path: string): Promise<boolean> {
  try {
    return (await Deno.lstat(path)).isSymlink;
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) return false;
    throw e;
  }
}
