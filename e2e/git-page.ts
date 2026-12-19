// Steps of a writer in Git mode that several browser tests share (UC-13, UC-14).
import type { Page } from "playwright-core";
import { gitText } from "../web/src/git-messages.ts";

/** Types `text` at the end of the first paragraph. */
export async function typeAtEnd(page: Page, text: string) {
  await page.locator("p.editable").first().click();
  await page.keyboard.press("End");
  await page.keyboard.type(text);
}

/** Saves with the keyboard and waits for M-36 and "Draft saved" (BR-61). */
export async function saveDraft(page: Page) {
  await page.keyboard.press("ControlOrMeta+s");
  await page.waitForSelector("#message[data-message=M-36]");
  await page.waitForFunction(
    (text) => document.getElementById("status")!.textContent === text,
    gitText("draft-saved"),
  );
}
