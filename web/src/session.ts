/**
 * Session: the browser's application core (arc42 chapter 5, ARCH-10).
 * Owns the editor states of SM-01 and decides which message the writer sees.
 */
import type { DocumentStore, LoadOutcome } from "./document-store.ts";
import type { MessageId } from "./messages.ts";
import type { Block, Reader } from "./model/document.ts";
import { classifier } from "./model/classifier.ts";
import { writeBack } from "./model/serializer.ts";
import { hasEditableParagraph, toViewBlocks, type ViewBlock } from "./view-model.ts";

export type ViewState =
  | { kind: "message"; message: MessageId }
  | { kind: "ask-path"; projectName: string; message?: MessageId }
  | {
    kind: "document";
    projectName: string;
    path: string;
    blocks: ViewBlock[];
    hint?: MessageId;
  };

export interface OpenDocument {
  path: string;
  revision: string;
  source: string;
  blocks: Block[];
  /** Paragraph texts that differ from the loaded text, by block id. */
  edits: Map<number, string>;
  /** The source as it would be saved now (SUC-05 writing back). */
  written: string;
}

/** REQ-018: what "Keep a copy of my text" downloads. */
export interface DocumentCopy {
  fileName: string;
  content: string;
}

const LOAD_MESSAGE: Record<Exclude<LoadOutcome, { ok: true }>["reason"], MessageId> = {
  "not-found": "M-02",
  "rejected": "M-03",
  "unreadable": "M-11",
  "unreachable": "M-01",
};

export class Session {
  private projectName = "";
  private current: OpenDocument | null = null;

  constructor(
    private readonly store: DocumentStore,
    private readonly reader: Reader = classifier,
  ) {}

  get openDocument(): OpenDocument | null {
    return this.current;
  }

  /** SM-01 Clean <-> Dirty: unsaved means the written-back source differs (REQ-010, REQ-012). */
  get isDirty(): boolean {
    return this.current !== null && this.current.written !== this.current.source;
  }

  /** REQ-018: the written-back source, named like the document. */
  copy(): DocumentCopy | null {
    if (this.current === null) return null;
    return { fileName: this.current.path.split("/").pop()!, content: this.current.written };
  }

  /** UC-01 step 4: records the current paragraph texts; returns whether the document is unsaved. */
  edit(texts: Map<number, string>): boolean {
    const doc = this.current;
    if (doc === null) return false;
    for (const [id, text] of texts) {
      const block = doc.blocks[id];
      if (block?.kind !== "paragraph") continue;
      if (text === block.text) doc.edits.delete(id);
      else doc.edits.set(id, text);
    }
    doc.written = writeBack(doc.source, doc.blocks, doc.edits);
    return this.isDirty;
  }

  /** UC-01 steps 1-2: connect, then open the document of the link or ask for a path (REQ-025). */
  async start(token: string | null, doc: string | null): Promise<ViewState> {
    if (token === null) return { kind: "message", message: "M-03" };
    const connection = await this.store.connect();
    if (!connection.ok) {
      return { kind: "message", message: connection.reason === "rejected" ? "M-03" : "M-01" };
    }
    this.projectName = connection.projectName;
    return doc === null
      ? { kind: "ask-path", projectName: this.projectName }
      : await this.open(doc);
  }

  /** SM-01 Loading -> Clean, or a message; the path field stays available. */
  async open(path: string): Promise<ViewState> {
    this.current = null;
    const outcome = await this.store.load(path);
    if (!outcome.ok) {
      const message = LOAD_MESSAGE[outcome.reason];
      if (message === "M-03") return { kind: "message", message };
      return { kind: "ask-path", projectName: this.projectName, message };
    }
    const { content, revision } = outcome.document;
    const blocks = this.reader.read(content);
    this.current = { path, revision, source: content, blocks, edits: new Map(), written: content };
    const view = toViewBlocks(content, blocks);
    const state: ViewState = {
      kind: "document",
      projectName: this.projectName,
      path,
      blocks: view,
    };
    if (!hasEditableParagraph(view)) state.hint = "M-04";
    return state;
  }
}
