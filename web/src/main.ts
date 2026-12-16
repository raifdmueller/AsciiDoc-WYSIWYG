/** Browser entry: composes Session, API Client and Editor View (arc42 chapter 5). */
import type { EditorView } from "prosemirror-view";
import { ApiClient } from "./api-client.ts";
import { mountEditor } from "./editor-view.ts";
import { readLaunch } from "./launch.ts";
import { MESSAGES } from "./messages.ts";
import { Session, type ViewState } from "./session.ts";
import type { ViewBlock } from "./view-model.ts";

const launch = readLaunch(location.hash, sessionStorage);
history.replaceState(null, "", location.pathname + launch.cleanFragment);

const session = new Session(new ApiClient(launch.token ?? ""));
const el = {
  project: document.getElementById("project")!,
  path: document.getElementById("path")!,
  message: document.getElementById("message")!,
  form: document.getElementById("open-form") as HTMLFormElement,
  input: document.getElementById("open-path") as HTMLInputElement,
  hint: document.getElementById("hint")!,
  editor: document.getElementById("editor")!,
  status: document.getElementById("status")!,
  save: document.getElementById("save") as HTMLButtonElement,
  copy: document.getElementById("copy") as HTMLButtonElement,
};
let editor: EditorView | null = null;

el.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const path = el.input.value.trim();
  if (path === "") return;
  document.body.dataset.state = "loading";
  render(await session.open(path));
});

// REQ-018: the writer keeps the written-back source as a file.
el.copy.addEventListener("click", () => {
  const copy = session.copy();
  if (copy === null) return;
  const url = URL.createObjectURL(new Blob([copy.content], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = copy.fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

// UC-01 step 6 and REQ-014: Save button, Ctrl+S or Cmd+S; the browser's own dialog never opens.
el.save.addEventListener("click", () => void saveNow());
addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "s") {
    event.preventDefault();
    void saveNow();
  }
});

// REQ-013: leaving the page with unsaved changes asks for confirmation.
addEventListener("beforeunload", (event) => {
  if (!session.isDirty) return;
  event.preventDefault();
  event.returnValue = ""; // older browsers need it
});

render(await session.start(launch.token, launch.doc));

function showDirty(dirty: boolean) {
  el.status.textContent = dirty ? "Unsaved changes" : "";
  el.save.disabled = !dirty;
  el.copy.hidden = !dirty;
}

/** SM-01 Saving: read-only text and "Saving…" (REQ-015); then "Saved" or a message (REQ-016, REQ-017). */
async function saveNow() {
  if (!session.isDirty || session.isReadOnly) return;
  show(el.message, undefined);
  const pending = session.save();
  el.status.textContent = "Saving…";
  el.save.disabled = true;
  el.copy.hidden = true;
  refreshEditable();
  const view = await pending;
  if (view === null) return;
  if (view.ok) {
    const scroll = scrollY;
    mountBlocks(view.blocks);
    scrollTo(0, scroll);
    showDirty(false);
    el.status.textContent = "Saved";
    return;
  }
  show(el.message, view.message);
  showDirty(session.isDirty);
  refreshEditable();
  if (session.isReadOnly) el.save.disabled = true;
}

function mountBlocks(blocks: ViewBlock[]) {
  editor?.destroy();
  editor = mountEditor(el.editor, blocks, {
    onHint: (hint) => show(el.hint, hint),
    onTextChange: (texts) => {
      show(el.hint, undefined);
      showDirty(session.edit(texts));
    },
  });
  refreshEditable();
}

function refreshEditable() {
  editor?.setProps({ editable: () => !session.isReadOnly });
}

function render(state: ViewState) {
  show(el.message, "message" in state ? state.message : undefined);
  show(el.hint, state.kind === "document" ? state.hint : undefined);
  el.form.hidden = state.kind !== "ask-path";
  if (state.kind !== "message") el.project.textContent = state.projectName;
  editor?.destroy();
  editor = null;
  el.path.textContent = "";
  if (state.kind === "document") {
    el.path.textContent = state.path;
    mountBlocks(state.blocks);
    history.replaceState(null, "", `${location.pathname}#doc=${encodeURIComponent(state.path)}`);
  }
  el.save.hidden = state.kind !== "document";
  showDirty(false);
  if (state.kind === "ask-path") el.input.focus();
  document.body.dataset.state = state.kind;
}

function show(target: HTMLElement, message: keyof typeof MESSAGES | undefined) {
  target.hidden = message === undefined;
  target.textContent = message === undefined ? "" : MESSAGES[message];
  if (message !== undefined) target.dataset.message = message;
  else delete target.dataset.message;
}
