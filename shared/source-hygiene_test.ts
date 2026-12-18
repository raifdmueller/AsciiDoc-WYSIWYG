// Reads: backend/**, web/src/**, web/test/**, shared/**, e2e/**, scripts/**
import { assertEquals } from "@std/assert";

/**
 * Trojan Source (CVE-2021-42574): bidi controls and invisible characters make code read
 * differently from how it runs. Source files must write them as `\u` escapes.
 */
const ROOT = new URL("../", import.meta.url);
const FOLDERS = ["backend", "web/src", "web/test", "shared", "e2e", "scripts"];
const SOURCE = /\.(ts|rb|sh)$/;
const HIDDEN =
  // deno-lint-ignore no-control-regex -- the scan looks for control characters on purpose
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/u;

async function* sources(folder: URL): AsyncGenerator<URL> {
  for await (const entry of Deno.readDir(folder)) {
    const url = new URL(entry.name + (entry.isDirectory ? "/" : ""), folder);
    if (entry.isDirectory) yield* sources(url);
    else if (SOURCE.test(entry.name)) yield url;
  }
}

export function hiddenCharacters(text: string): string[] {
  const found: string[] = [];
  text.split("\n").forEach((line, i) => {
    const m = HIDDEN.exec(line);
    if (m) {
      const code = m[0].codePointAt(0)!.toString(16).padStart(4, "0");
      found.push(`line ${i + 1}: U+${code}`);
    }
  });
  return found;
}

Deno.test("source hygiene: the scan finds a bidi control and a zero-width space", () => {
  assertEquals(hiddenCharacters("a\nconst x = 1; // \u202e"), ["line 2: U+202e"]);
  assertEquals(hiddenCharacters("a\u200bb"), ["line 1: U+200b"]);
  assertEquals(hiddenCharacters("tab\tand\r\nreturn are fine"), []);
});

Deno.test("source hygiene: source files hold no bidi controls or invisible characters", async () => {
  const problems: string[] = [];
  let scanned = 0;
  for (const folder of FOLDERS) {
    for await (const file of sources(new URL(folder + "/", ROOT))) {
      scanned++;
      for (const p of hiddenCharacters(await Deno.readTextFile(file))) {
        problems.push(`${file.pathname.slice(ROOT.pathname.length)} ${p}`);
      }
    }
  }
  assertEquals(problems, []);
  assertEquals(scanned > 50, true, `only ${scanned} files scanned`);
});
