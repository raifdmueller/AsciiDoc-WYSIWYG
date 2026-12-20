// Reads: src/docs/**
/**
 * Docs-as-Code: runs the pinned asciidoc-linter over every AsciiDoc file in `src/docs` and fails on
 * any finding. It catches what Asciidoctor renders without a warning, such as an inline image macro
 * inside backticks, which becomes a broken picture (doc-tools-findings.md, re-test 2026-12-20).
 * Needs `uv`, as dacli does.
 */

/** docToolchain/asciidoc-linter after the fixes of its issues #79 to #82. */
export const LINTER_COMMIT = "c15b4f54874f1211cbca2c249106116df25f24a4";

const DOCS = new URL("../src/docs/", import.meta.url).pathname;

/** Every `.adoc` file below `dir`, relative to the repository root, sorted. */
async function adocFiles(dir: string, prefix: string): Promise<string[]> {
  const found: string[] = [];
  for await (const entry of Deno.readDir(dir)) {
    const path = `${prefix}${entry.name}`;
    if (entry.isDirectory) found.push(...await adocFiles(`${dir}${entry.name}/`, `${path}/`));
    else if (entry.isFile && entry.name.endsWith(".adoc")) found.push(path);
  }
  return found.sort();
}

if (import.meta.main) {
  const files = await adocFiles(DOCS, "src/docs/");
  const args = [
    "--from",
    `git+https://github.com/docToolchain/asciidoc-linter@${LINTER_COMMIT}`,
    "asciidoc-linter",
    "--format",
    "plain",
    ...files,
  ];
  let status: Deno.CommandStatus;
  try {
    status = await new Deno.Command("uvx", { args, stdout: "inherit", stderr: "inherit" }).spawn()
      .status;
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) {
      console.error("uvx is not installed: install uv (https://docs.astral.sh/uv/).");
      Deno.exit(2);
    }
    throw e;
  }
  console.log(`asciidoc-linter checked ${files.length} files.`);
  Deno.exit(status.code);
}
