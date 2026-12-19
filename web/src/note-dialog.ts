/**
 * BR-52, BR-72: the note for a developer, with *Copy* (BR-124: without a clipboard, *Copy* selects
 * the text). The note is plain text in a read-only field, never markup (BR-85).
 */
import { gitText } from "./git-messages.ts";

export class NoteDialog {
  private readonly dialog = document.createElement("dialog");
  private readonly text = document.createElement("textarea");

  constructor(private readonly clipboard: () => Clipboard | undefined = () => navigator.clipboard) {
    this.dialog.id = "note-dialog";
    this.dialog.className = "publish-dialog";
    this.dialog.setAttribute("aria-labelledby", "note-heading");
    const heading = document.createElement("h2");
    heading.id = "note-heading";
    heading.textContent = gitText("developer-note");
    this.text.id = "developer-note";
    this.text.readOnly = true;
    this.text.rows = 5;
    this.text.setAttribute("aria-labelledby", "note-heading");
    const buttons = document.createElement("div");
    buttons.className = "dialog-buttons";
    const copy = document.createElement("button");
    copy.id = "note-copy";
    copy.type = "button";
    copy.textContent = gitText("copy");
    copy.addEventListener("click", () => void this.copy());
    const close = document.createElement("button");
    close.id = "note-close";
    close.type = "button";
    close.textContent = gitText("close");
    close.addEventListener("click", () => this.dialog.close());
    buttons.append(copy, close);
    this.dialog.append(heading, this.text, buttons);
    document.body.append(this.dialog);
  }

  show(note: string): void {
    this.text.value = note;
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
