/**
 * REQ-138: the toolbar stays one row. The groups that do not fit move into the panel of the More
 * button. The real controls move, not copies, so their listeners, state and tooltips stay.
 */
import { fittingGroups } from "./toolbar-overflow.ts";

/**
 * Lays the toolbar out whenever it appears and whenever its width changes. Returns the function
 * that shows or hides the toolbar.
 */
export function mountToolbarMore(toolbar: HTMLElement): (visible: boolean) => void {
  const more = toolbar.querySelector<HTMLButtonElement>("#toolbar-more")!;
  const panel = toolbar.querySelector<HTMLElement>("#toolbar-more-panel")!;
  const groups = [...toolbar.querySelectorAll<HTMLElement>(":scope > .toolbar-group")];

  function setOpen(open: boolean) {
    panel.hidden = !open;
    more.setAttribute("aria-expanded", String(open));
  }

  /** Puts every group back into the row, measures, and moves what does not fit into the panel. */
  function layout() {
    if (toolbar.hidden || toolbar.clientWidth === 0) return;
    const focused = document.activeElement;
    for (const group of groups) toolbar.insertBefore(group, more);
    more.hidden = false;
    const style = getComputedStyle(toolbar);
    const available = toolbar.clientWidth - parseFloat(style.paddingLeft) -
      parseFloat(style.paddingRight);
    const gap = parseFloat(style.columnGap) || 0;
    const widths = groups.map((group) =>
      group.getBoundingClientRect().width + parseFloat(getComputedStyle(group).marginLeft)
    );
    const fit = fittingGroups(widths, available, more.getBoundingClientRect().width, gap);
    for (const group of groups.slice(fit)) panel.append(group);
    more.hidden = fit === groups.length;
    if (more.hidden) setOpen(false);
    // Moving an element takes its focus away.
    if (focused instanceof HTMLElement && document.activeElement !== focused) focused.focus();
  }

  // The editor keeps the focus and the selection when More is clicked.
  more.addEventListener("mousedown", (event) => event.preventDefault());
  more.addEventListener("click", () => setOpen(more.getAttribute("aria-expanded") !== "true"));
  // A used control closes the panel: a button when clicked, a menu when a choice is made.
  panel.addEventListener("click", (event) => {
    if ((event.target as Element).closest("button") !== null) setOpen(false);
  });
  panel.addEventListener("change", () => setOpen(false));
  // Escape closes the panel wherever the focus is; from inside the panel, it goes back to More.
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || panel.hidden) return;
    setOpen(false);
    if (!panel.contains(document.activeElement) && document.activeElement !== more) return;
    event.preventDefault();
    more.focus();
  });
  document.addEventListener("pointerdown", (event) => {
    const target = event.target as Node;
    if (!panel.hidden && !panel.contains(target) && !more.contains(target)) setOpen(false);
  });
  // Laying out inside the observer's callback can change the toolbar's size in the same frame;
  // WebKit then reports "ResizeObserver loop completed with undelivered notifications". So the
  // layout runs in the next frame, and only when the width changed.
  let width = -1;
  let pending = false;
  const observer = new ResizeObserver(() => {
    if (toolbar.clientWidth === width || pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      width = toolbar.clientWidth;
      layout();
    });
  });
  // #141: WebKit reports the same error now and then when it observes the toolbar while it is
  // hidden (display: none) and the toolbar then appears. So the observer watches the toolbar only
  // while it is shown; observing it again delivers its size, which lays it out.
  return (visible: boolean) => {
    if (toolbar.hidden !== visible) return;
    toolbar.hidden = !visible;
    if (visible) return observer.observe(toolbar);
    observer.unobserve(toolbar);
    // Showing it again lays it out again, even at the same width.
    width = -1;
  };
}
