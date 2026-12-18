// QS-16, REQ-082: keystroke to updated display in a 1 MiB document, in a real browser. Median and
// 99th percentile go to the CI job summary, compared with the target of QS-16. The CI limits
// (D-R2-17) hold in Chromium and Firefox; WebKit on Linux is measured and reported only, and Safari
// is checked by hand with the test charter (decisions of the product owner, 2026-12-16 and -18).
import { assert } from "@std/assert";
import type { Page } from "playwright-core";
import { classify } from "../web/src/model/classifier.ts";
import { largeDocument } from "../web/test/large-document.ts";
import { BROWSER, e2eTest, openPage, withEditorPage } from "./editor-page.ts";

/** Browsers whose measurement must meet the CI limits. */
const ASSERTED = ["chromium", "firefox"];
/** QS-16 on a current desktop computer: reported, the goal of every change. */
const TARGET = { median: 50, p99: 200 };
/**
 * The limits CI asserts on shared GitHub runners (D-R2-17): one commit measured a 32.8 ms and a
 * 59.6 ms median on two runners, so the target alone fails without a change in the code. The
 * limits still catch a doubled cost per keystroke.
 */
const CI_LIMIT = { median: 80, p99: 250 };
const PLACES = 100;
const KEYS_PER_PLACE = 10;

/** Paragraphs of editable text. */
const PARAGRAPHS = ".ProseMirror p.editable";

/**
 * Puts the caret at a pseudo-random place in the text of a block that `blocks` selects, outside
 * inline atoms.
 */
function caretAtRandomPlace(page: Page, seed: number, blocks: string) {
  return page.evaluate(([seed, blocks]) => {
    const random = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const paragraphs = [...document.querySelectorAll(blocks)];
    for (;;) {
      const p = paragraphs[random(paragraphs.length)];
      const texts: Text[] = [];
      const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!n.parentElement!.closest("[contenteditable=false]")) texts.push(n as Text);
      }
      if (texts.length === 0) continue;
      const node = texts[random(texts.length)];
      const offset = random(node.length + 1);
      (document.querySelector(".ProseMirror") as HTMLElement).focus();
      const range = document.createRange();
      range.setStart(node, offset);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
      p.scrollIntoView({ block: "center" });
      return;
    }
  }, [seed, blocks] as const);
}

/** Milliseconds from the last keydown to the first moment after the next frame was drawn. */
const sinceKeydown = (page: Page) =>
  page.evaluate(() =>
    new Promise<number>((resolve) =>
      requestAnimationFrame(() =>
        setTimeout(() =>
          resolve(performance.now() - (globalThis as { keydownAt?: number }).keydownAt!)
        )
      )
    )
  );

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

e2eTest("round-trip-r1.feature: Keystrokes stay fast in a large document", async () => {
  await measureKeystrokes(await largeDocument(), PARAGRAPHS, "1 MiB");
});

e2eTest("REQ-125: Keystrokes stay fast in a code block of 1,000 lines", async () => {
  const lines = Array.from({ length: 1000 }, (_, i) => `step ${i}: echo "value ${i}"`);
  const content = `${await largeDocument()}\n\n[source,bash]\n----\n${lines.join("\n")}\n----\n`;
  await measureKeystrokes(content, ".ProseMirror .code", "code block of 1,000 lines in 1 MiB");
});

/** A simple table of `cols` columns and `rows` rows: a header row, then one line per row. */
function table(cols: number, rows: number, name: string): string {
  const row = (r: number) =>
    Array.from({ length: cols }, (_, c) => `|${name} row ${r} col ${c} text `).join("").trimEnd();
  const body = Array.from({ length: rows - 1 }, (_, r) => row(r + 1));
  return `.${name}\n[%header]\n|===\n${row(0)}\n\n${body.join("\n")}\n|===`;
}

/**
 * `content` with `parts` spread evenly, each after a top-level paragraph, so that no part lands in a
 * list or a block and each stays a block of its own.
 */
function spread(content: string, parts: string[]): string {
  const ends = classify(content).filter((b) => b.kind === "paragraph").map((b) => b.range.end);
  const step = Math.floor(ends.length / (parts.length + 1));
  let out = "";
  let from = 0;
  parts.forEach((part, i) => {
    const at = ends[(i + 1) * step];
    out += `${content.slice(from, at).trimEnd()}\n\n${part}\n\n`;
    from = at;
  });
  return out + content.slice(from).trimStart();
}

e2eTest("REQ-125: Keystrokes stay fast in a table of 200 cells", async () => {
  const content = spread(await largeDocument(), [table(10, 20, "Big table")]);
  await measureKeystrokes(
    content,
    ".ProseMirror td.cell:not(.locked)",
    "table of 200 cells in 1 MiB",
    200,
  );
});

e2eTest("REQ-125: Keystrokes stay fast in a document with 50 tables", async () => {
  const tables = Array.from({ length: 50 }, (_, i) => table(4, 6, `Table ${i}`));
  const content = spread(await largeDocument(), tables);
  await measureKeystrokes(
    content,
    ".ProseMirror td.cell:not(.locked), .ProseMirror p.editable",
    "1 MiB with 50 tables",
    50 * 24,
  );
});

e2eTest("REQ-125: Keystrokes stay fast in a box nested two levels deep", async () => {
  const paragraphs = Array.from(
    { length: 20 },
    (_, i) => `Paragraph ${i} in the inner box, with some words to type between.`,
  );
  const box = `.Outer\n====\nOuter text.\n\n.Inner\n****\n${paragraphs.join("\n\n")}\n****\n====`;
  await measureKeystrokes(
    spread(await largeDocument(), [box]),
    '.ProseMirror p.in-box[data-box-depth="2"]',
    "box nested two levels deep in 1 MiB",
  );
});

/**
 * QS-16: types at random places in the blocks that `blocks` selects in `content`, reports median
 * and 99th percentile as `title`, and asserts the limits where they hold.
 */
async function measureKeystrokes(content: string, blocks: string, title: string, cells = 0) {
  await withEditorPage(
    { "index.adoc": content },
    ["--doc", "index.adoc"],
    async ({ b, page, problems }) => {
      await openPage(page, b.url);
      await page.waitForSelector("body[data-state=document]", { timeout: 60_000 });
      await page.evaluate(() =>
        document.addEventListener("keydown", () => {
          (globalThis as { keydownAt?: number }).keydownAt = performance.now();
        }, true)
      );
      assert(await page.locator(blocks).count() > 0, `no ${blocks}`);
      // The tables are editable, so the measurement covers them (BR-35).
      assert(
        await page.locator(".ProseMirror .table-block .cell").count() >= cells,
        "tables not editable",
      );
      const times: number[] = [];
      for (let place = 0; place < PLACES; place++) {
        await caretAtRandomPlace(page, 7 + place * 7919, blocks);
        for (let k = 0; k < KEYS_PER_PLACE; k++) {
          await page.keyboard.press("abcdefghij"[k]);
          times.push(await sinceKeydown(page));
        }
      }
      times.sort((a, b) => a - b);
      const median = percentile(times, 0.5);
      const p99 = percentile(times, 0.99);
      const asserted = ASSERTED.includes(BROWSER);
      const target = median <= TARGET.median && p99 <= TARGET.p99 ? "met" : "missed";
      const line = `| ${BROWSER} | ${times.length} | ${median.toFixed(1)} ms | ${
        p99.toFixed(1)
      } ms | ${times[times.length - 1].toFixed(1)} ms | ${target} | ${
        asserted ? `limit ${CI_LIMIT.median}/${CI_LIMIT.p99} ms` : "reported only"
      } |`;
      console.log(`QS-16 keystroke latency (${title}): ${line}`);
      const summary = Deno.env.get("GITHUB_STEP_SUMMARY");
      if (summary) {
        const head =
          "| Browser | Keystrokes | Median | 99th percentile | Slowest | Target 50/200 ms | Check |\n|---|---|---|---|---|---|---|\n";
        await Deno.writeTextFile(
          summary,
          `\n### QS-16 keystroke latency (${title})\n\n${head}${line}\n`,
          {
            append: true,
          },
        );
      }
      assert(problems.length === 0, problems.join("\n"));
      if (!asserted) return;
      assert(median <= CI_LIMIT.median, `median ${median.toFixed(1)} ms > ${CI_LIMIT.median} ms`);
      assert(p99 <= CI_LIMIT.p99, `99th percentile ${p99.toFixed(1)} ms > ${CI_LIMIT.p99} ms`);
    },
    (f) => {
      f.git(f.clone, "add", "index.adoc");
      f.git(f.clone, "commit", "-q", "-m", "large");
      f.git(f.clone, "push", "-q");
      return Promise.resolve();
    },
  );
}
