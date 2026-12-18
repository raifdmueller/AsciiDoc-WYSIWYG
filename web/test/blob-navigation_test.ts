// REQ-127, T-020: a source check. No code of the editor page sends a `blob:` address anywhere but
// into an `img` element: no link, frame, object, embed, window, page address or form action. The
// one exception is the download link of REQ-018, a `text/plain` blob with a `download` attribute.
// Reads: web/src/**
import { assertEquals } from "@std/assert";

const ROOT = new URL("../../", import.meta.url);

/** Code that could navigate to an address or load it into a browsing context. */
const SINKS: [RegExp, string][] = [
  [/\bwindow\.open\s*\(|(?<![.\w])open\s*\(\s*url\b/, "opens a window"],
  [
    /\blocation\s*(?:\.href\s*)?=(?!=)|\blocation\.(?:assign|replace)\s*\(/,
    "sets the page address",
  ],
  [/createElement\(\s*["'](?:iframe|object|embed|frame|form)["']/, "creates a frame or form"],
  [/(?<!\.dataset)\.(?:action|formAction|data)\s*=(?!=)/, "sets a form action or object data"],
  [/\.setAttribute\(\s*["'](?:href|src|data|action|formaction)["']/, "sets an address attribute"],
];

/** Where a `blob:` address may be made, and the one statement it may go into. */
const BLOB_USES: Record<string, RegExp> = {
  "web/src/pictures.ts": /^\s*img\.src = url;$/,
  // REQ-018: the copy is text/plain and downloaded, never shown or run.
  "web/src/editor-app.ts": /^\s*link\.href = url;$/,
};

/** The places in `text` (a module at `path`) that break REQ-127. */
export function blobProblems(path: string, text: string): string[] {
  const problems: string[] = [];
  const lines = text.split("\n");
  for (const [i, line] of lines.entries()) {
    if (/^\s*(?:\/\/|\*|\/\*)/.test(line)) continue;
    for (const [pattern, what] of SINKS) {
      if (pattern.test(line)) problems.push(`${path}:${i + 1} ${what}`);
    }
    if (/(?<!location)\.href\s*=(?!=)/.test(line) && !BLOB_USES[path]?.test(line)) {
      problems.push(`${path}:${i + 1} sets a link address`);
    }
    if (line.includes("createObjectURL")) {
      const allowed = BLOB_USES[path];
      // The address is named `url` and, in the rest of its block, used only in the allowed
      // statement and to revoke it.
      const indent = line.search(/\S/);
      const block: string[] = [];
      for (const l of lines.slice(i + 1)) {
        if (l.trim() !== "" && l.search(/\S/) < indent) break;
        block.push(l);
      }
      const uses = block.filter((l) => /\burl\b/.test(l));
      const ok = allowed !== undefined && /const url = URL\.createObjectURL\(/.test(line) &&
        uses.some((l) => allowed.test(l)) &&
        uses.every((l) => allowed.test(l) || /revokeObjectURL\(url\)/.test(l));
      if (!ok) problems.push(`${path}:${i + 1} makes a blob: address that may go elsewhere`);
    }
  }
  return problems;
}

async function* modules(folder: string): AsyncGenerator<string> {
  for await (const entry of Deno.readDir(new URL(folder + "/", ROOT))) {
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory) yield* modules(path);
    else if (entry.name.endsWith(".ts")) yield path;
  }
}

Deno.test("REQ-127: the source check finds every way to a blob: navigation", () => {
  const bad = [
    'window.open(url, "_blank");',
    "open(url);",
    "location.href = url;",
    "location = url;",
    "location.assign(url);",
    'const f = document.createElement("iframe");',
    "embed.data = url;",
    "form.action = url;",
    'a.setAttribute("href", url);',
    "a.href = address;",
  ];
  for (const line of bad) assertEquals(blobProblems("web/src/x.ts", line).length, 1, line);
  const leaked = "const url = URL.createObjectURL(b);\nimg.src = url;\nframe.src = url;\n";
  assertEquals(blobProblems("web/src/pictures.ts", leaked).length, 1);
  const elsewhere = "const url = URL.createObjectURL(b);\nimg.src = url;\n";
  assertEquals(blobProblems("web/src/other.ts", elsewhere).length, 1);
  assertEquals(blobProblems("web/src/pictures.ts", elsewhere + "URL.revokeObjectURL(url);\n"), []);
  assertEquals(blobProblems("web/src/x.ts", "if (location.hash === x) return;"), []);
});

Deno.test("REQ-127: no code of the editor page sends a blob: address elsewhere", async () => {
  const problems: string[] = [];
  for await (const path of modules("web/src")) {
    problems.push(...blobProblems(path, await Deno.readTextFile(new URL(path, ROOT))));
  }
  assertEquals(problems, []);
});
