/**
 * #56: browser entry of the demo on GitHub Pages. The editor page runs unchanged; only the
 * DocumentStore keeps a sample project in this tab instead of talking to the local backend.
 */
import { startEditor } from "../editor-app.ts";
import { DemoStore } from "./demo-store.ts";
import { SAMPLE_PICTURES, SAMPLE_PROJECT } from "./sample.ts";

const store = new DemoStore(SAMPLE_PROJECT, "demo", SAMPLE_PICTURES);
const currentPath = () => new URLSearchParams(location.hash.slice(1)).get("doc") ?? "index.adoc";

const colleague = document.getElementById("demo-colleague") as HTMLButtonElement;
const showSource = document.getElementById("demo-source-button") as HTMLButtonElement;
const sourceDialog = document.getElementById("demo-source") as HTMLDialogElement;
const sourceText = document.getElementById("demo-source-text")!;
const note = document.getElementById("demo-note")!;

colleague.addEventListener("click", async () => {
  const path = currentPath();
  if (await store.changeAsColleague(path)) {
    note.textContent =
      `A colleague changed ${path}. Change another paragraph and save: the editor combines both changes.`;
  }
});
showSource.addEventListener("click", async () => {
  const loaded = await store.load(currentPath());
  // Text only: the file is never inserted as HTML (QS-21).
  sourceText.textContent = loaded.ok ? loaded.document.content : "This document does not exist.";
  sourceDialog.showModal();
});
document.getElementById("demo-source-close")!.addEventListener(
  "click",
  () => sourceDialog.close(),
);

const doc = new URLSearchParams(location.hash.slice(1)).get("doc") ?? "index.adoc";
await startEditor(store, { token: "demo", doc, cleanFragment: `#doc=${encodeURIComponent(doc)}` });
