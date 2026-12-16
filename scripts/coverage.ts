/**
 * Editable coverage per corpus (ARCH-07, risk R-11): how much of a document set the editor can edit.
 * Usage: deno task coverage <dir> [<dir> ...]
 */
import { classify } from "../web/src/model/classifier.ts";

if (Deno.args.length === 0) {
  console.error("usage: deno task coverage <dir> [<dir> ...]");
  Deno.exit(1);
}

console.log(
  "| Corpus | Files | Visible blocks | Paragraphs | Editable | of paragraphs | of blocks |",
);
console.log("|---|--:|--:|--:|--:|--:|--:|");
for (const dir of Deno.args) {
  let files = 0, blocks = 0, paragraphs = 0, editable = 0;
  for await (const path of adocFiles(dir)) {
    files++;
    for (const b of classify(await Deno.readTextFile(path))) {
      if (b.kind === "hidden") continue;
      blocks++;
      if (b.kind === "paragraph") {
        paragraphs++;
        if (b.content !== null) editable++;
      }
    }
  }
  const pct = (a: number, b: number) => (b === 0 ? "–" : `${Math.round((100 * a) / b)} %`);
  console.log(
    `| ${dir} | ${files} | ${blocks} | ${paragraphs} | ${editable} | ${
      pct(editable, paragraphs)
    } | ${pct(editable, blocks)} |`,
  );
}

async function* adocFiles(dir: string): AsyncGenerator<string> {
  for await (const e of Deno.readDir(dir)) {
    const path = `${dir}/${e.name}`;
    if (e.isDirectory) yield* adocFiles(path);
    else if (e.name.endsWith(".adoc")) yield path;
  }
}
