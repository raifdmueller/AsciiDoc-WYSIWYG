/**
 * Shortcut dialog (REQ-136): draws the shortcut list of shortcuts.ts, one table per group, with Cmd
 * instead of Ctrl on macOS. Only fixed texts of the editor reach the page, through the DOM API.
 */
import { GROUPS, keyLabel, SHORTCUTS } from "./shortcuts.ts";

export function drawShortcuts(place: HTMLElement, mac: boolean): void {
  place.replaceChildren(...GROUPS.flatMap((group) => {
    const heading = document.createElement("h3");
    heading.textContent = group;
    const table = document.createElement("table");
    table.setAttribute("aria-label", group);
    for (const s of SHORTCUTS.filter((s) => s.group === group)) {
      const row = table.insertRow();
      const keys = document.createElement("th");
      keys.scope = "row";
      s.keys.forEach((k, i) => {
        if (i > 0) keys.append(", ");
        const kbd = document.createElement("kbd");
        kbd.textContent = keyLabel(k, mac);
        keys.append(kbd);
      });
      const effect = row.insertCell();
      effect.textContent = s.where === undefined ? s.effect : `${s.effect} (${s.where})`;
      row.prepend(keys);
    }
    return [heading, table];
  }));
}
