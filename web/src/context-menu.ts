/**
 * REQ-139: the context menu of the block at the cursor, opened with the right mouse button,
 * Shift+F10 or the ContextMenu key. blockMenu decides what it offers; the page runs the items.
 */
import { NodeSelection, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { blockMenu } from "./block-menu.ts";
import { isPicture } from "./editor-nodes.ts";

export interface ContextMenuHost {
  /** The editor, or null while no document is open. */
  view(): EditorView | null;
  /** While the document is read-only, the browser keeps its own menu. */
  readOnly(): boolean;
  /** Runs the item `id` of blockMenu; the editor gets the focus back. */
  run(id: string): void;
}

export function mountContextMenu(menu: HTMLElement, editorEl: HTMLElement, host: ContextMenuHost) {
  /** When the keyboard opened the menu: the browser may still send its contextmenu event. */
  let openedByKey = -Infinity;
  const items = () => [...menu.querySelectorAll<HTMLButtonElement>("button")];

  function close(focusEditor: boolean) {
    if (menu.hidden) return;
    menu.hidden = true;
    if (focusEditor) host.view()?.focus();
  }

  /** Draws the menu for the cursor at (x, y); false if the cursor has none. */
  function open(view: EditorView, x: number, y: number): boolean {
    const sections = blockMenu(view.state);
    if (sections.length === 0) return false;
    menu.replaceChildren();
    // Each block's section is a named group under a heading: a style and a box kind can share a
    // name, such as Tip.
    for (const section of sections) {
      const group = document.createElement("div");
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", section.name);
      const heading = document.createElement("div");
      heading.className = "context-menu-heading";
      heading.setAttribute("aria-hidden", "true");
      heading.textContent = section.name;
      group.append(heading);
      for (const entry of section.items) {
        const item = document.createElement("button");
        item.type = "button";
        item.dataset.action = entry.id;
        item.textContent = entry.label;
        item.setAttribute("role", entry.checked === null ? "menuitem" : "menuitemradio");
        if (entry.checked !== null) item.setAttribute("aria-checked", String(entry.checked));
        group.append(item);
      }
      menu.append(group);
    }
    menu.setAttribute("aria-label", sections[0].name);
    menu.hidden = false;
    // Inside the window, also near its right and bottom edges.
    const { width, height } = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(0, Math.min(x, innerWidth - width))}px`;
    menu.style.top = `${Math.max(0, Math.min(y, innerHeight - height))}px`;
    items()[0].focus();
    return true;
  }

  // The editor keeps the selection when an item is pressed.
  menu.addEventListener("mousedown", (event) => event.preventDefault());
  menu.addEventListener("click", (event) => {
    const item = (event.target as Element).closest<HTMLButtonElement>("button");
    if (item === null) return;
    close(false);
    host.run(item.dataset.action!);
  });
  menu.addEventListener("keydown", (event) => {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const to = event.key === "ArrowDown"
      ? (at + 1) % all.length
      : event.key === "ArrowUp"
      ? (at - 1 + all.length) % all.length
      : event.key === "Home"
      ? 0
      : event.key === "End"
      ? all.length - 1
      : null;
    if (to !== null) {
      event.preventDefault();
      all[to].focus();
    } else if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      close(true);
    }
  });

  editorEl.addEventListener("contextmenu", (event) => {
    if (performance.now() - openedByKey < 1000) return event.preventDefault();
    close(false);
    const view = host.view();
    if (view === null || host.readOnly()) return;
    const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
    if (at === null) return;
    const { doc } = view.state;
    const node = at.inside >= 0 ? doc.nodeAt(at.inside) : null;
    if (isPicture(node)) {
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(doc, at.inside)));
    } else {
      // The place clicked gets the cursor, unless it is part of the selection already.
      const { from, to } = view.state.selection;
      if (at.pos < from || at.pos > to) {
        view.dispatch(view.state.tr.setSelection(TextSelection.near(doc.resolve(at.pos))));
      }
    }
    // A read-only block is selected whole and has no menu: the browser keeps its own.
    if (open(view, event.clientX, event.clientY)) event.preventDefault();
  });
  editorEl.addEventListener("keydown", (event) => {
    if (!(event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey))) return;
    const view = host.view();
    if (view === null || host.readOnly()) return;
    const place = view.coordsAtPos(view.state.selection.from);
    if (!open(view, place.left, place.bottom)) return;
    event.preventDefault();
    openedByKey = performance.now();
  });
  document.addEventListener("mousedown", (event) => {
    if (!menu.contains(event.target as Node)) close(false);
  });
}
