/**
 * Release build (ADR-005, arc42 chapter 7): one binary per platform with compiled permissions,
 * the editor bundle embedded, and SHA-256 checksums (T-014).
 * Usage: deno task compile [target ...]   (default: all six targets)
 */
import { VERSION } from "../backend/src/version.ts";

const TARGETS: Record<string, string> = {
  "x86_64-unknown-linux-gnu": "linux_amd64",
  "aarch64-unknown-linux-gnu": "linux_arm64",
  "x86_64-apple-darwin": "darwin_amd64",
  "aarch64-apple-darwin": "darwin_arm64",
  "x86_64-pc-windows-msvc": "windows_amd64",
  "aarch64-pc-windows-msvc": "windows_arm64",
};

const PERMISSIONS = [
  "--allow-net=127.0.0.1",
  "--allow-run=git",
  "--allow-read",
  "--allow-write",
  "--allow-env",
];

const ASSETS = ["web/index.html", "web/app.css", "web/favicon.svg", "web/dist/app.js"];

const requested = Deno.args.length > 0 ? Deno.args : Object.keys(TARGETS);
for (const t of requested) if (!(t in TARGETS)) fail(`unknown target ${t}`);

await run([
  "bundle",
  "--platform",
  "browser",
  "--minify",
  "--output",
  "web/dist/app.js",
  "web/src/main.ts",
]);
await Deno.mkdir("dist", { recursive: true });

const sums: string[] = [];
for (const target of requested) {
  const ext = target.includes("windows") ? ".exe" : "";
  const name = `asciidoc-wysiwyg_${VERSION}_${TARGETS[target]}${ext}`;
  await run([
    "compile",
    ...PERMISSIONS,
    ...ASSETS.flatMap((a) => ["--include", a]),
    "--target",
    target,
    "--output",
    `dist/${name}`,
    "backend/main.ts",
  ]);
  const digest = await crypto.subtle.digest("SHA-256", await Deno.readFile(`dist/${name}`));
  sums.push(`${toHex(digest)}  ${name}`);
}
await Deno.writeTextFile("dist/SHA256SUMS", sums.join("\n") + "\n");
console.log(sums.join("\n"));

async function run(args: string[]) {
  const { code } = await new Deno.Command(Deno.execPath(), {
    args,
    stdout: "inherit",
    stderr: "inherit",
  }).output();
  if (code !== 0) fail(`deno ${args[0]} failed`);
}

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function fail(message: string): never {
  console.error(message);
  Deno.exit(1);
}
