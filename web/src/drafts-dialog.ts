/**
 * UC-13 5, 6a, 6c: the *Drafts* list of Git mode (BR-59, BR-87) and the discard with its
 * confirmation (M-39, BR-65). The editor creates this dialog only in Git mode, so a Wiki-mode page
 * carries none of its words (BR-44, BR-92). Names reach the page only as text (`textContent`).
 */
import type { DraftState, ListedDraft } from "./document-store.ts";
import { GIT_MESSAGES, type GitMessageId, gitText } from "./git-messages.ts";
import { type MessageId, messageText } from "./messages.ts";
import type { DiscardView, DraftListView, ViewState } from "./session.ts";

/** One line of the list: what it shows and which actions it offers. */
export interface DraftRow {
  entry: ListedDraft;
  /** The state label of a document (SUC-14); pictures show none. */
  state: string | null;
  /** *Open*: only a document whose file is there (a missing file cannot be loaded). */
  canOpen: boolean;
  /** M-39 asks first for a document; an unused picture is discarded at once (UC-13 6c). */
  confirms: boolean;
}

export interface DraftRows {
  documents: DraftRow[];
  unusedPictures: DraftRow[];
}

const STATE_LABEL: Record<DraftState, GitMessageId> = {
  "saved": "state-saved",
  "changed-outside": "state-changed-outside",
  "missing": "state-missing",
};

/** BR-59, BR-87: the rows of the list, documents first, then *Unused pictures*. */
export function draftRows(list: Extract<DraftListView, { ok: true }>): DraftRows {
  return {
    documents: list.documents.map((entry) => ({
      entry,
      state: gitText(STATE_LABEL[entry.state]),
      canOpen: entry.state !== "missing",
      confirms: true,
    })),
    unusedPictures: list.unusedPictures.map((entry) => ({
      entry,
      state: null,
      canOpen: false,
      confirms: false,
    })),
  };
}

/** M-39 for a document: the file returns to the version on the branch it was saved on. */
export function confirmText(entry: ListedDraft, currentBranch: string): string {
  return gitText("M-39", { path: entry.path, branch: entry.branch ?? currentBranch });
}

export interface DraftsHost {
  list(): Promise<DraftListView>;
  discard(entry: ListedDraft): Promise<DiscardView>;
  /** *Open*: switch to the document (UC-06 step 5). */
  open(path: string): void;
  /** After a discard: the reloaded open document (BR-105), or undefined if it stayed. */
  discarded(state: ViewState | undefined): void;
  /** The checked-out branch, for M-39 when an entry names none. */
  branch(): string;
}

export class DraftsDialog {
  private readonly dialog = document.createElement("dialog");
  private readonly message = document.createElement("p");
  private readonly empty = document.createElement("p");
  private readonly documents = document.createElement("ul");
  private readonly unusedHeading = document.createElement("h3");
  private readonly unused = document.createElement("ul");
  private readonly confirm = document.createElement("dialog");
  private readonly confirmTextEl = document.createElement("p");
  private busy = false;
  /** BR-75: *Discard* waits while a publish runs. */
  private locked = false;
  private rows: DraftRows | null = null;

  constructor(private readonly host: DraftsHost) {
    this.dialog.id = "drafts-dialog";
    this.dialog.className = "drafts-dialog";
    this.dialog.setAttribute("aria-labelledby", "drafts-heading");
    const heading = document.createElement("h2");
    heading.id = "drafts-heading";
    heading.textContent = gitText("drafts");
    this.message.id = "drafts-message";
    this.message.className = "message";
    this.message.setAttribute("role", "alert");
    this.message.hidden = true;
    this.empty.id = "drafts-empty";
    this.empty.className = "hint";
    this.empty.textContent = gitText("drafts-empty");
    this.empty.hidden = true;
    this.documents.id = "drafts-list";
    this.documents.className = "drafts-list";
    this.documents.setAttribute("aria-labelledby", "drafts-heading");
    this.unusedHeading.id = "unused-heading";
    this.unusedHeading.textContent = gitText("unused-pictures");
    this.unused.id = "unused-list";
    this.unused.className = "drafts-list";
    this.unused.setAttribute("aria-labelledby", "unused-heading");
    const buttons = document.createElement("div");
    buttons.className = "dialog-buttons";
    const close = document.createElement("button");
    close.id = "drafts-close";
    close.type = "button";
    close.textContent = "Close";
    close.addEventListener("click", () => this.dialog.close());
    buttons.append(close);
    this.dialog.append(
      heading,
      this.message,
      this.empty,
      this.documents,
      this.unusedHeading,
      this.unused,
      buttons,
    );

    this.confirm.id = "discard-dialog";
    this.confirm.className = "confirm-dialog";
    this.confirm.setAttribute("aria-describedby", "discard-text");
    this.confirmTextEl.id = "discard-text";
    const confirmButtons = document.createElement("div");
    confirmButtons.className = "dialog-buttons";
    const ok = document.createElement("button");
    ok.id = "discard-ok";
    ok.type = "button";
    ok.textContent = gitText("discard-draft");
    ok.addEventListener("click", () => this.confirm.close("ok"));
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = gitText("cancel");
    cancel.addEventListener("click", () => this.confirm.close("cancel"));
    confirmButtons.append(ok, cancel);
    this.confirm.append(this.confirmTextEl, confirmButtons);
    document.body.append(this.dialog, this.confirm);
  }

  /** BR-59: loads the list and shows it. */
  async show(): Promise<void> {
    this.draw(await this.host.list());
    if (!this.dialog.open) this.dialog.showModal();
  }

  /** M-37 *Discard draft*: the list of the open document's draft, then its confirmation. */
  async discardPath(path: string): Promise<void> {
    await this.show();
    const row = this.rows?.documents.find((r) => r.entry.path === path);
    if (row !== undefined) await this.discard(row);
  }

  private draw(list: DraftListView, keepMessage?: MessageId | GitMessageId) {
    const message = list.ok ? keepMessage : list.message;
    this.message.hidden = message === undefined;
    this.message.textContent = message === undefined ? "" : textOf(message);
    if (message !== undefined) this.message.dataset.message = message;
    else delete this.message.dataset.message;
    // BR-133: a list that cannot be loaded keeps the rows it showed.
    if (!list.ok) return;
    this.rows = draftRows(list);
    this.documents.replaceChildren(...this.rows.documents.map((row) => this.item(row)));
    this.unused.replaceChildren(...this.rows.unusedPictures.map((row) => this.item(row)));
    this.unusedHeading.hidden = this.rows.unusedPictures.length === 0;
    this.unused.hidden = this.rows.unusedPictures.length === 0;
    this.empty.hidden = this.rows.documents.length + this.rows.unusedPictures.length > 0;
  }

  private item(row: DraftRow): HTMLLIElement {
    const item = document.createElement("li");
    item.dataset.path = row.entry.path;
    item.dataset.state = row.entry.state;
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = row.entry.path;
    item.append(name);
    if (row.state !== null) {
      const state = document.createElement("span");
      state.className = "draft-state";
      state.textContent = row.state;
      item.append(state);
    }
    if (row.entry.kind === "document") {
      const open = document.createElement("button");
      open.type = "button";
      open.dataset.do = "open";
      open.textContent = gitText("open");
      open.disabled = !row.canOpen;
      open.addEventListener("click", () => {
        this.dialog.close();
        this.host.open(row.entry.path);
      });
      item.append(open);
    }
    const discard = document.createElement("button");
    discard.type = "button";
    discard.dataset.do = "discard";
    discard.textContent = gitText(row.confirms ? "discard-draft" : "discard");
    discard.disabled = this.locked || this.busy;
    discard.addEventListener("click", () => void this.discard(row));
    item.append(discard);
    return item;
  }

  /** BR-75: while a publish runs, every *Discard* of the list is disabled. */
  lock(locked: boolean) {
    this.locked = locked;
    this.setButtons(!this.busy);
  }

  /** UC-13 6a with M-39, 6c without; BR-65: sends the revision this list showed. */
  private async discard(row: DraftRow): Promise<void> {
    if (this.busy || this.locked) return;
    if (row.confirms && !(await this.confirmed(row.entry))) return;
    this.busy = true;
    this.setButtons(false);
    try {
      const view = await this.host.discard(row.entry);
      if (view.kind === "failed") return this.draw({ ok: false, message: view.message });
      this.draw(view.list);
      if (view.kind === "discarded") this.host.discarded(view.reloaded);
    } finally {
      this.busy = false;
      this.setButtons(true);
    }
  }

  private confirmed(entry: ListedDraft): Promise<boolean> {
    this.confirmTextEl.textContent = confirmText(entry, this.host.branch());
    this.confirm.returnValue = "";
    return new Promise((resolve) => {
      this.confirm.addEventListener("close", () => resolve(this.confirm.returnValue === "ok"), {
        once: true,
      });
      this.confirm.showModal();
    });
  }

  private setButtons(enabled: boolean) {
    for (const button of this.dialog.querySelectorAll<HTMLButtonElement>("li button")) {
      const row = [...(this.rows?.documents ?? [])].find((r) =>
        r.entry.path === button.closest("li")?.dataset.path
      );
      button.disabled = !enabled || (button.dataset.do === "open" && row?.canOpen === false) ||
        (button.dataset.do === "discard" && this.locked);
    }
  }
}

/** BR-62: a message from the catalogue it belongs to. */
function textOf(message: MessageId | GitMessageId): string {
  return message in GIT_MESSAGES
    ? gitText(message as GitMessageId)
    : messageText(message as MessageId);
}
