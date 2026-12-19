/**
 * UC-06 steps 3-4, REQ-068, REQ-087: draws the folder tree of `doc-tree.ts` in the Open dialog and
 * turns clicks and keys into its moves. Names reach the page only as text (`textContent`).
 */
import { DocTree, foldersTo, type TreeKey, type TreeRow } from "./doc-tree.ts";
import { type MessageId, MESSAGES } from "./messages.ts";
import { gitText } from "./git-messages.ts";

export interface TreeElements {
  dialog: HTMLDialogElement;
  filter: HTMLInputElement;
  message: HTMLElement;
  tree: HTMLElement;
  close: HTMLButtonElement;
}

export class TreeDialog {
  private model = DocTree.from([]);
  private expanded = new Set<string>();
  private drafts: ReadonlySet<string> = new Set();
  /** BR-98: documents with a Git-mode draft; empty in Wiki mode. */
  private gitDrafts: ReadonlySet<string> = new Set();
  private current: string | null = null;
  private rows: TreeRow[] = [];
  private focus: TreeKey | null = null;

  constructor(
    private readonly el: TreeElements,
    /** The writer chose a document (UC-06 step 5). */
    private readonly onChoose: (path: string) => void,
  ) {
    el.filter.addEventListener("input", () => {
      this.focus = null;
      this.draw();
    });
    el.filter.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowDown" || this.rows.length === 0) return;
      event.preventDefault();
      this.moveFocus(this.rows[0].key);
    });
    el.tree.addEventListener("keydown", (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const move = this.model.key(this.rows, this.focus, event.key);
      if (move === null) return;
      event.preventDefault();
      this.apply(move);
    });
    el.tree.addEventListener("click", (event) => {
      const item = (event.target as Element).closest<HTMLElement>("[role=treeitem]");
      const row = this.rows.find((r) => r.key === item?.dataset.key);
      if (row === undefined) return;
      this.focus = row.key;
      if (row.kind === "document") this.onChoose(row.path);
      else this.apply(row.open ? { collapse: row.path } : { expand: row.path });
    });
    el.close.addEventListener("click", () => el.dialog.close());
  }

  /** UC-06 step 3: the documents, or only a message (M-17, M-01, M-03); M-18 above the tree. */
  show(
    list: { paths: string[]; drafts: ReadonlySet<string>; gitDrafts?: ReadonlySet<string> } | null,
    message: MessageId | undefined,
    current: string | null,
  ) {
    this.model = DocTree.from(list?.paths ?? []);
    this.drafts = list?.drafts ?? new Set();
    this.gitDrafts = list?.gitDrafts ?? new Set();
    this.current = current;
    this.expanded = current === null ? new Set() : foldersTo(current);
    this.focus = null;
    this.el.filter.value = "";
    this.el.filter.disabled = list === null;
    this.el.message.hidden = message === undefined;
    this.el.message.textContent = message === undefined ? "" : MESSAGES[message];
    if (message !== undefined) this.el.message.dataset.message = message;
    else delete this.el.message.dataset.message;
    this.draw();
    if (!this.el.dialog.open) this.el.dialog.showModal();
    (list === null ? this.el.close : this.el.filter).focus();
  }

  close() {
    if (this.el.dialog.open) this.el.dialog.close();
  }

  private apply(move: NonNullable<ReturnType<DocTree["key"]>>) {
    if ("choose" in move) return this.onChoose(move.choose);
    if ("expand" in move) this.expanded.add(move.expand);
    if ("collapse" in move) this.expanded.delete(move.collapse);
    if ("focus" in move) return this.moveFocus(move.focus);
    this.draw();
    this.focusRow();
  }

  private moveFocus(key: TreeKey) {
    this.focus = key;
    this.draw();
    this.focusRow();
  }

  private focusRow() {
    this.el.tree.querySelector<HTMLElement>("[tabindex='0']")?.focus();
  }

  /** Redraws the rows; the focused row, else the first, is the one Tab reaches (roving tabindex). */
  private draw() {
    this.rows = this.model.rows({
      expanded: this.expanded,
      filter: this.el.filter.value,
      drafts: this.drafts,
    });
    const focus = this.rows.some((r) => r.key === this.focus) ? this.focus : this.rows[0]?.key;
    this.el.tree.replaceChildren(...this.rows.map((row) => {
      const item = document.createElement("li");
      item.setAttribute("role", "treeitem");
      item.dataset.key = row.key;
      item.dataset.kind = row.kind;
      item.setAttribute("aria-level", String(row.depth + 1));
      item.tabIndex = row.key === focus ? 0 : -1;
      item.style.paddingLeft = `${0.5 + row.depth * 1.25}rem`;
      const twisty = document.createElement("span");
      twisty.className = "twisty";
      twisty.setAttribute("aria-hidden", "true");
      if (row.kind === "folder") {
        item.setAttribute("aria-expanded", String(row.open));
        twisty.textContent = row.open ? "▾" : "▸";
      }
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = row.name;
      item.append(twisty, name);
      if (row.path === this.current && row.kind === "document") {
        item.setAttribute("aria-current", "page");
      }
      // BR-98: a dot for a Git-mode draft; its name for screen readers and as a tooltip.
      if (row.kind === "document" && this.gitDrafts.has(row.path)) {
        const dot = document.createElement("span");
        dot.className = "git-draft-mark";
        dot.textContent = "●";
        dot.title = gitText("draft-label");
        dot.setAttribute("role", "img");
        dot.setAttribute("aria-label", gitText("draft-label"));
        item.append(dot);
      }
      if (row.draft) {
        const mark = document.createElement("span");
        mark.className = "draft-mark";
        mark.textContent = "Unsaved changes";
        item.append(mark);
      }
      return item;
    }));
  }
}
