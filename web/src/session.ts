/** Session: the browser's application core (arc42 chapter 5). Decides what the writer sees. */
import type { DocumentStore } from "./document-store.ts";
import type { MessageId } from "./messages.ts";

export type ViewState =
  | { kind: "ready"; projectName: string }
  | { kind: "message"; message: MessageId };

export async function startSession(token: string | null, store: DocumentStore): Promise<ViewState> {
  if (token === null) return { kind: "message", message: "M-03" };
  const connection = await store.connect();
  if (connection.ok) return { kind: "ready", projectName: connection.projectName };
  return { kind: "message", message: connection.reason === "rejected" ? "M-03" : "M-01" };
}
