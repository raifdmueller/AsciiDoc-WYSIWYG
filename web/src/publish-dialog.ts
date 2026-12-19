/**
 * UC-14 steps 1 and 2: the publish dialog of Git mode (BR-66, BR-67, BR-88, BR-89, BR-110,
 * BR-111). The editor creates it only in Git mode, so a Wiki-mode page carries none of its words
 * (BR-44, BR-92). Names reach the page only as text (`textContent`).
 */
import type { ListedDraft } from "./document-store.ts";
import { GIT_MESSAGES, type GitMessageId, gitText } from "./git-messages.ts";
import { type MessageId, messageText } from "./messages.ts";
import {
  defaultMessage,
  MAX_PUBLISH,
  type PublishChoice,
  publishChoice,
  publishProblem,
} from "./publish.ts";
import type { DraftListView } from "./session.ts";

export interface PublishHost {
  list(): Promise<DraftListView>;
  /** The checked-out branch: the target of the publish (BR-66). */
  branch(): string;
  /** The writer confirmed: the editor publishes these drafts with this message. */
  publish(chosen: ListedDraft[], message: string): void;
}

export class PublishDialog {
  private readonly dialog = document.createElement("dialog");
  private readonly heading = document.createElement("h2");
  private readonly error = document.createElement("p");
  private readonly note = document.createElement("p");
  private readonly list = document.createElement("ul");
  private readonly message = document.createElement("textarea");
  private readonly problem = document.createElement("p");
  private readonly blocked = document.createElement("p");
  private readonly ok = document.createElement("button");
  private readonly saveFirst = document.createElement("dialog");
  private choice: PublishChoice | null = null;
  /** BR-111: the prefilled message follows the choice until the writer edits it. */
  private edited = false;

  constructor(private readonly host: PublishHost) {
    this.dialog.id = "publish-dialog";
    this.dialog.className = "publish-dialog";
    this.dialog.setAttribute("aria-labelledby", "publish-heading");
    this.heading.id = "publish-heading";
    this.error.id = "publish-error";
    this.error.className = "message";
    this.error.setAttribute("role", "alert");
    this.error.hidden = true;
    this.note.id = "publish-note";
    this.note.className = "hint";
    this.note.textContent = gitText("at-most-100");
    this.note.hidden = true;
    this.list.id = "publish-list";
    this.list.className = "drafts-list";
    this.list.setAttribute("aria-labelledby", "publish-heading");
    const label = document.createElement("label");
    label.htmlFor = "publish-message";
    label.textContent = gitText("message");
    this.message.id = "publish-message";
    this.message.rows = 3;
    this.message.setAttribute("aria-describedby", "publish-problem");
    this.message.addEventListener("input", () => {
      this.edited = true;
      this.check();
    });
    this.problem.id = "publish-problem";
    this.problem.className = "hint";
    this.problem.setAttribute("aria-live", "polite");
    this.blocked.id = "publish-blocked";
    this.blocked.className = "message";
    this.blocked.dataset.message = "M-48";
    this.blocked.hidden = true;
    const buttons = document.createElement("div");
    buttons.className = "dialog-buttons";
    this.ok.id = "publish-ok";
    this.ok.type = "button";
    this.ok.textContent = gitText("publish-label");
    this.ok.setAttribute("aria-describedby", "publish-problem");
    this.ok.addEventListener("click", () => this.confirm());
    const cancel = document.createElement("button");
    cancel.id = "publish-cancel";
    cancel.type = "button";
    cancel.textContent = gitText("cancel");
    cancel.addEventListener("click", () => this.dialog.close());
    buttons.append(this.ok, cancel);
    this.dialog.append(
      this.heading,
      this.error,
      this.note,
      this.list,
      label,
      this.message,
      this.problem,
      this.blocked,
      buttons,
    );

    // BR-109: M-38 asks before unsaved changes are saved as a draft.
    this.saveFirst.id = "save-first-dialog";
    this.saveFirst.className = "confirm-dialog";
    this.saveFirst.setAttribute("aria-describedby", "save-first-text");
    const text = document.createElement("p");
    text.id = "save-first-text";
    text.textContent = gitText("M-38");
    const saveButtons = document.createElement("div");
    saveButtons.className = "dialog-buttons";
    const save = document.createElement("button");
    save.id = "save-first-ok";
    save.type = "button";
    save.textContent = gitText("save-and-continue");
    save.addEventListener("click", () => this.saveFirst.close("ok"));
    const keep = document.createElement("button");
    keep.type = "button";
    keep.textContent = gitText("cancel");
    keep.addEventListener("click", () => this.saveFirst.close("cancel"));
    saveButtons.append(save, keep);
    this.saveFirst.append(text, saveButtons);
    document.body.append(this.dialog, this.saveFirst);
  }

  /** BR-109: M-38; true if the writer chose *Save and continue*. */
  askToSave(): Promise<boolean> {
    this.saveFirst.returnValue = "";
    return new Promise((resolve) => {
      this.saveFirst.addEventListener(
        "close",
        () => resolve(this.saveFirst.returnValue === "ok"),
        { once: true },
      );
      this.saveFirst.showModal();
    });
  }

  /**
   * UC-14 step 1: loads the drafts and shows them, all `saved` ones chosen (BR-110). After a merge
   * round, `again` brings back the writer's message and choice (BR-114).
   */
  async show(again?: { message: string; chosen: readonly string[] }): Promise<void> {
    const branch = this.host.branch();
    this.heading.textContent = gitText("publish-heading", { branch });
    const list = await this.host.list();
    this.edited = false;
    if (!list.ok) {
      this.choice = null;
      this.error.hidden = false;
      this.error.textContent = textOf(list.message);
      this.error.dataset.message = list.message;
      this.list.replaceChildren();
      this.note.hidden = true;
      this.blocked.hidden = true;
      this.ok.hidden = false;
      this.message.value = "";
      this.check();
    } else {
      this.error.hidden = true;
      delete this.error.dataset.message;
      this.draw(publishChoice(list.documents, branch), branch);
      if (again !== undefined) this.restore(again.message, again.chosen);
    }
    if (!this.dialog.open) this.dialog.showModal();
  }

  private draw(choice: PublishChoice, branch: string) {
    this.choice = choice;
    this.list.replaceChildren(...choice.rows.map((row) => {
      const item = document.createElement("li");
      item.dataset.path = row.entry.path;
      item.dataset.state = row.entry.state;
      const label = document.createElement("label");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = row.chosen;
      box.disabled = !row.choosable;
      box.addEventListener("change", () => this.changed());
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = row.entry.path;
      label.append(box, name);
      item.append(label);
      if (row.state !== null) {
        const state = document.createElement("span");
        state.className = "draft-state";
        state.textContent = gitText(row.state);
        item.append(state);
      }
      // BR-66: the pictures a chosen document brings along, under it.
      if (row.entry.pictures.length > 0) {
        const pictures = document.createElement("ul");
        pictures.className = "publish-pictures";
        pictures.append(...row.entry.pictures.map((path) => {
          const picture = document.createElement("li");
          picture.dataset.path = path;
          picture.textContent = path;
          return picture;
        }));
        item.append(pictures);
      }
      return item;
    }));
    this.note.hidden = !choice.capped;
    // BR-89: drafts of another branch leave M-48 in place of *Publish*.
    const other = choice.otherBranch;
    this.blocked.hidden = other === null;
    this.ok.hidden = other !== null;
    this.blocked.textContent = other === null ? "" : gitText("M-48", {
      "saved branch": other.savedBranch,
      "branch": branch,
      "paths": other.paths.join(", "),
    });
    this.changed();
  }

  /** BR-114: the same choice, where the drafts can still be chosen, and the same message. */
  private restore(message: string, chosen: readonly string[]) {
    this.list.querySelectorAll<HTMLLIElement>(":scope > li").forEach((item) => {
      const box = item.querySelector<HTMLInputElement>("input")!;
      if (!box.disabled || box.checked) box.checked = chosen.includes(item.dataset.path ?? "");
    });
    this.changed();
    this.message.value = message;
    this.edited = true;
    this.check();
  }

  /** The chosen rows, in list order. */
  private chosen(): ListedDraft[] {
    const rows = this.choice?.rows ?? [];
    return [...this.list.querySelectorAll<HTMLLIElement>(":scope > li")].flatMap((item, i) =>
      item.querySelector<HTMLInputElement>("input")!.checked ? [rows[i].entry] : []
    );
  }

  /** A choice changed: pictures, prefilled message (BR-111), the limit of 100 (BR-88), *Publish*. */
  private changed() {
    const chosen = this.chosen();
    const full = chosen.length >= MAX_PUBLISH;
    this.list.querySelectorAll<HTMLLIElement>(":scope > li").forEach((item, i) => {
      const box = item.querySelector<HTMLInputElement>("input")!;
      const row = this.choice!.rows[i];
      box.disabled = !row.choosable || (full && !box.checked);
      const pictures = item.querySelector<HTMLElement>(".publish-pictures");
      if (pictures !== null) pictures.hidden = !box.checked;
    });
    if (!this.edited) this.message.value = defaultMessage(chosen.map((d) => d.path));
    this.check();
  }

  /** BR-67: *Publish* stays disabled while the message fails VR-25, and says which rule fails. */
  private check() {
    const problem = this.choice === null ? "none-chosen" : publishProblem(
      this.message.value,
      this.chosen().length,
    );
    this.ok.disabled = problem !== null;
    this.problem.textContent = problem === null ? "" : gitText(problem);
    if (problem === null) delete this.problem.dataset.problem;
    else this.problem.dataset.problem = problem;
  }

  private confirm() {
    const chosen = this.chosen();
    if (this.ok.disabled || this.ok.hidden || chosen.length === 0) return;
    const message = this.message.value;
    this.dialog.close();
    this.host.publish(chosen, message);
  }
}

/** BR-62: a message from the catalogue it belongs to. */
function textOf(message: MessageId | GitMessageId): string {
  return message in GIT_MESSAGES
    ? gitText(message as GitMessageId)
    : messageText(message as MessageId);
}
