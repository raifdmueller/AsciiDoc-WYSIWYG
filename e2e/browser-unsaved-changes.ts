// BR-79, #83: what the browser keeps of unsaved changes, read and written in the page, as the editor
// keeps it: the IndexedDB database "asciidoc-wysiwyg-drafts" with the stores "texts" and "files".
import type { Page } from "playwright-core";

export interface StoredUnsavedChanges {
  baseRevision: string;
  content: string;
  baseText?: string;
  files?: { path: string; size: number }[];
}

/** The stored drafts by key `[project, path]` as JSON; none before the editor made its database. */
export async function storedUnsavedChanges(
  page: Page,
): Promise<Record<string, StoredUnsavedChanges>> {
  return await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("asciidoc-wysiwyg-drafts");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const drafts: Record<string, StoredUnsavedChanges> = {};
    if (db.objectStoreNames.contains("texts")) {
      await new Promise<void>((resolve) => {
        const req = db.transaction("texts").objectStore("texts").openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor === null) return resolve();
          drafts[String(cursor.key)] = cursor.value;
          cursor.continue();
        };
        req.onerror = () => resolve();
      });
    }
    db.close();
    return drafts;
  });
}

/**
 * What one stored draft must hold: text its content contains, a pattern its content matches, or a
 * check of the whole entry (for the base text, say).
 */
export type ExpectedDraft = string | RegExp | ((draft: StoredUnsavedChanges) => boolean);

/**
 * Waits until exactly `expected.length` drafts are stored and each expectation matches one of them
 * (REQ-021: within a second of the last change). Each draft is named by what it must hold, so a
 * test cannot go on after the first write of a series instead of the last (retro of #136).
 */
export async function waitForUnsavedChanges(
  page: Page,
  expected: readonly ExpectedDraft[],
  timeout = 1_000,
): Promise<StoredUnsavedChanges[]> {
  const end = Date.now() + timeout;
  for (;;) {
    const drafts = Object.values(await storedUnsavedChanges(page));
    if (matches(drafts, expected)) return drafts;
    if (Date.now() > end) throw new Error(`drafts not as expected: ${JSON.stringify(drafts)}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** True if there are as many drafts as expectations and each expectation takes another draft. */
export function matches(
  drafts: readonly StoredUnsavedChanges[],
  expected: readonly ExpectedDraft[],
): boolean {
  if (drafts.length !== expected.length) return false;
  const free = [...drafts];
  return expected.every((e) => {
    const i = free.findIndex((d) =>
      typeof e === "string" ? d.content.includes(e) : e instanceof RegExp ? e.test(d.content) : e(d)
    );
    return i >= 0 && free.splice(i, 1).length === 1;
  });
}

/** Stores a draft as an earlier visit left it; the editor reads it when the page loads again. */
export async function seedUnsavedChanges(
  page: Page,
  path: string,
  draft: StoredUnsavedChanges,
): Promise<void> {
  await page.evaluate(async ({ path, draft }) => {
    const project = document.getElementById("project")!.textContent;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("asciidoc-wysiwyg-drafts");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("texts", "readwrite");
      tx.objectStore("texts").put(draft, JSON.stringify([project, path]));
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  }, { path, draft });
}

/**
 * A browser that kept a draft the R0 to R2 way, in localStorage, and meets R3 the first time: the
 * database goes (the open editor lets it), the draft goes into localStorage. Reload next.
 */
export async function seedLegacyUnsavedChanges(
  page: Page,
  path: string,
  draft: StoredUnsavedChanges,
) {
  await page.evaluate(async ({ path, draft }) => {
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.deleteDatabase("asciidoc-wysiwyg-drafts");
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
    const project = document.getElementById("project")!.textContent;
    localStorage.setItem(
      `asciidoc-wysiwyg.draft.v1:${JSON.stringify([project, path])}`,
      JSON.stringify(draft),
    );
  }, { path, draft });
}

/** BR-128: from now on the browser refuses to store anything in IndexedDB, as when it is full. */
export async function refuseStoring(page: Page): Promise<void> {
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
  });
}
