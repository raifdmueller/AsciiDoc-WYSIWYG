/**
 * BR-52, BR-72, BR-77: the note for a developer, with *Copy* (BR-124: without a clipboard, *Copy*
 * selects the text). The note is plain text in a read-only field, never markup (BR-85). Both modes
 * show it, so its labels come from the Wiki catalogue (BR-44); a message such as M-45 may stand
 * above it.
 */
import { MESSAGES } from "./messages.ts";

export class NoteDialog {
  private readonly dialog = document.createElement("dialog");
  private readonly message = document.createElement("p");
  private readonly text = document.createElement("textarea");
  private closed: (() => void) | null = null;

  constructor(private readonly clipboard: () => Clipboard | undefined = () => navigator.clipboard) {
    this.dialog.id = "note-dialog";
    this.dialog.className = "publish-dialog";
    this.dialog.setAttribute("aria-labelledby", "note-heading");
    const heading = document.createElement("h2");
    heading.id = "note-heading";
    heading.textContent = MESSAGES["developer-note"];
    this.message.id = "note-message";
    this.message.className = "message";
    this.message.hidden = true;
    this.text.id = "developer-note";
    this.text.readOnly = true;
    this.text.rows = 5;
    this.text.setAttribute("aria-labelledby", "note-heading");
    const buttons = document.createElement("div");
    buttons.className = "dialog-buttons";
    const copy = document.createElement("button");
    copy.id = "note-copy";
    copy.type = "button";
    copy.textContent = MESSAGES.copy;
    copy.addEventListener("click", () => void this.copy());
    const close = document.createElement("button");
    close.id = "note-close";
    close.type = "button";
    close.textContent = MESSAGES.close;
    close.addEventListener("click", () => this.dialog.close());
    buttons.append(copy, close);
    this.dialog.append(heading, this.message, this.text, buttons);
    // Close and Escape alike end the note (BR-78).
    this.dialog.addEventListener("close", () => {
      const closed = this.closed;
      this.closed = null;
      closed?.();
    });
    document.body.append(this.dialog);
  }

  /** Shows `note`, with `message` above it if given; `onClose` runs once when the note closes. */
  show(note: string, message?: string, onClose?: () => void): void {
    this.text.value = note;
    this.message.textContent = message ?? "";
    this.message.hidden = message === undefined;
    this.closed = onClose ?? null;
    if (!this.dialog.open) this.dialog.showModal();
  }

  /** BR-124: the clipboard where the browser offers one; otherwise the text is selected. */
  private async copy() {
    try {
      const clipboard = this.clipboard();
      if (clipboard === undefined) throw new Error("no clipboard");
      await clipboard.writeText(this.text.value);
    } catch {
      this.text.focus();
      this.text.select();
    }
  }
}
