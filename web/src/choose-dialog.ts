/**
 * Choose dialog (UC-11, REQ-117, M-24): shows each conflict's two versions side by side, as the
 * editor shows them, and lets the writer keep mine or take theirs per conflict or for all. *Use
 * these versions* is enabled only when every conflict has a choice (BR-41). Escape cancels, as
 * *Cancel* does (REQ-119). Content reaches the page only through the editor view (REQ-087).
 */
import type { EditorView } from "prosemirror-view";
import type { Choice } from "./model/merge.ts";
import type { ConflictView } from "./session.ts";
import type { ViewBlock } from "./view-model.ts";

export interface ChooseElements {
  dialog: HTMLDialogElement;
  list: HTMLElement;
  allMine: HTMLButtonElement;
  allTheirs: HTMLButtonElement;
  copy: HTMLButtonElement;
  use: HTMLButtonElement;
  cancel: HTMLButtonElement;
  /** UC-15, BR-76: *Hand over to a developer*, shown only where M-24 offers it. */
  handOver: HTMLButtonElement;
}

export interface ChooseHandlers {
  /** Renders blocks read-only into `place`, with element ids that start with `idPrefix`. */
  show(place: HTMLElement, blocks: ViewBlock[], idPrefix: string): EditorView;
  onCopy(): void;
  onChoose(choices: Choice[]): void;
  onCancel(): void;
  /** UC-15: the writer hands the version over instead of choosing. */
  onHandOver(): void;
}

const SIDES: { side: Choice; title: string; label: string }[] = [
  { side: "ours", title: "My version", label: "Keep mine" },
  { side: "theirs", title: "Their version", label: "Take theirs" },
];

export class ChooseDialog {
  private views: EditorView[] = [];
  private choices: (Choice | null)[] = [];
  private handlers: ChooseHandlers | null = null;

  constructor(private readonly el: ChooseElements) {
    el.allMine.addEventListener("click", () => this.chooseAll("ours"));
    el.allTheirs.addEventListener("click", () => this.chooseAll("theirs"));
    el.copy.addEventListener("click", () => this.handlers?.onCopy());
    el.use.addEventListener("click", () => {
      const choices = this.choices;
      if (choices.some((c) => c === null)) return;
      const handlers = this.close();
      handlers?.onChoose(choices as Choice[]);
    });
    el.cancel.addEventListener("click", () => this.close()?.onCancel());
    el.handOver.addEventListener("click", () => this.close()?.onHandOver());
    // Escape: the browser would close the dialog; it cancels the choice instead.
    el.dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      this.close()?.onCancel();
    });
  }

  get isOpen(): boolean {
    return this.handlers !== null;
  }

  /** UC-11 step 1: one entry per conflict, mine on the left, theirs on the right. */
  open(conflicts: readonly ConflictView[], handlers: ChooseHandlers, handOver = false): void {
    this.clear();
    this.el.handOver.hidden = !handOver;
    this.handlers = handlers;
    this.choices = conflicts.map(() => null);
    this.el.list.replaceChildren(...conflicts.map((c, i) => this.entry(c, i, conflicts.length)));
    this.refresh();
    this.el.dialog.showModal();
  }

  private entry(conflict: ConflictView, index: number, count: number): HTMLElement {
    const item = document.createElement("li");
    item.className = "choose-conflict";
    const group = document.createElement("fieldset");
    const legend = document.createElement("legend");
    legend.textContent = `Part ${index + 1} of ${count}`;
    group.append(legend);
    for (const { side, title, label } of SIDES) {
      const column = document.createElement("div");
      column.className = `choose-side choose-${side}`;
      const heading = document.createElement("h3");
      heading.textContent = title;
      const place = document.createElement("div");
      place.className = "choose-text";
      const blocks = conflict[side];
      if (blocks.length === 0) {
        place.textContent = "Nothing: this version removed the part.";
      } else {
        this.views.push(this.handlers!.show(place, blocks, `choose-${index}-${side}`));
      }
      const choice = document.createElement("label");
      choice.className = "choose-choice";
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = `choose-${index}`;
      radio.value = side;
      radio.addEventListener("change", () => {
        this.choices[index] = side;
        this.refresh();
      });
      choice.append(radio, " " + label);
      column.append(heading, place, choice);
      group.append(column);
    }
    item.append(group);
    return item;
  }

  /** UC-11 2a: the same choice for every conflict. */
  private chooseAll(side: Choice) {
    this.choices = this.choices.map(() => side);
    for (const radio of this.el.list.querySelectorAll<HTMLInputElement>("input[type=radio]")) {
      radio.checked = radio.value === side;
    }
    this.refresh();
  }

  private refresh() {
    this.el.use.disabled = this.choices.some((c) => c === null);
  }

  private clear() {
    for (const view of this.views) view.destroy();
    this.views = [];
    this.el.list.replaceChildren();
  }

  /** Closes the dialog; returns the handlers of the choice that was open, if any. */
  private close(): ChooseHandlers | null {
    const handlers = this.handlers;
    this.handlers = null;
    this.clear();
    if (this.el.dialog.open) this.el.dialog.close();
    return handlers;
  }
}
