/**
 * UC-14 5a: the writer confirms or changes the name of the new branch (BR-116, VR-26). The editor
 * creates it only in Git mode (BR-44). Names reach the page only as text (BR-85).
 */
import { gitText } from "./git-messages.ts";
import { branchProblem } from "./publish.ts";

export class BranchDialog {
  private readonly dialog = document.createElement("dialog");
  private readonly taken = document.createElement("p");
  private readonly name = document.createElement("input");
  private readonly problem = document.createElement("p");
  private readonly ok = document.createElement("button");
  private confirmed: ((name: string | null) => void) | null = null;

  constructor() {
    this.dialog.id = "branch-dialog";
    this.dialog.className = "publish-dialog";
    this.dialog.setAttribute("aria-labelledby", "branch-heading");
    const heading = document.createElement("h2");
    heading.id = "branch-heading";
    heading.textContent = gitText("new-branch");
    this.taken.id = "branch-taken";
    this.taken.className = "message";
    this.taken.setAttribute("role", "alert");
    this.taken.hidden = true;
    const label = document.createElement("label");
    label.htmlFor = "branch-name";
    label.textContent = gitText("branch-name");
    this.name.id = "branch-name";
    this.name.type = "text";
    this.name.spellcheck = false;
    this.name.autocomplete = "off";
    this.name.setAttribute("aria-describedby", "branch-problem");
    this.name.addEventListener("input", () => this.check());
    this.name.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        this.confirm();
      }
    });
    this.problem.id = "branch-problem";
    this.problem.className = "hint";
    this.problem.setAttribute("aria-live", "polite");
    const buttons = document.createElement("div");
    buttons.className = "dialog-buttons";
    this.ok.id = "branch-ok";
    this.ok.type = "button";
    this.ok.textContent = gitText("publish-label");
    this.ok.setAttribute("aria-describedby", "branch-problem");
    this.ok.addEventListener("click", () => this.confirm());
    const cancel = document.createElement("button");
    cancel.id = "branch-cancel";
    cancel.type = "button";
    cancel.textContent = gitText("cancel");
    cancel.addEventListener("click", () => this.dialog.close());
    buttons.append(this.ok, cancel);
    this.dialog.append(heading, this.taken, label, this.name, this.problem, buttons);
    this.dialog.addEventListener("close", () => {
      const done = this.confirmed;
      this.confirmed = null;
      done?.(this.dialog.returnValue === "ok" ? this.name.value : null);
    });
    document.body.append(this.dialog);
  }

  /**
   * Shows the proposed name, editable; after `BRANCH_TAKEN` it says which name was taken. Resolves
   * with the confirmed name, or null if the writer cancelled.
   */
  ask(proposed: string, taken?: string): Promise<string | null> {
    this.name.value = proposed;
    this.taken.hidden = taken === undefined;
    this.taken.textContent = taken === undefined ? "" : gitText("branch-taken", { branch: taken });
    this.check();
    this.dialog.returnValue = "";
    return new Promise((resolve) => {
      this.confirmed = resolve;
      this.dialog.showModal();
      this.name.focus();
    });
  }

  /** VR-26: *Publish* stays disabled while the name fails, and the dialog says which rule. */
  private check() {
    const problem = branchProblem(this.name.value);
    this.ok.disabled = problem !== null;
    this.problem.textContent = problem === null ? "" : gitText(problem);
    if (problem === null) delete this.problem.dataset.problem;
    else this.problem.dataset.problem = problem;
  }

  private confirm() {
    if (this.ok.disabled) return;
    this.dialog.close("ok");
  }
}
