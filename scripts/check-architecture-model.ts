// Reads: src/docs/architecture/model/**, src/docs/architecture/generated/**
/**
 * ADR-001: fails when the committed C4-PlantUML files in `generated/` differ from what the
 * Bausteinsicht model exports, or when the model does not validate. Install the pinned build with
 * `deno task architecture:install` first.
 */

const ARCHITECTURE = new URL("../src/docs/architecture/", import.meta.url);
const MODEL = new URL("model/architecture.jsonc", ARCHITECTURE).pathname;
const GENERATED = new URL("generated/", ARCHITECTURE).pathname;

async function bausteinsicht(...args: string[]): Promise<string> {
  let output: Deno.CommandOutput;
  try {
    output = await new Deno.Command("bausteinsicht", { args, stdout: "piped", stderr: "piped" })
      .output();
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) {
      console.error("bausteinsicht is not installed: run `deno task architecture:install`.");
      Deno.exit(2);
    }
    throw e;
  }
  const text = new TextDecoder().decode(output.stdout) + new TextDecoder().decode(output.stderr);
  if (!output.success) {
    console.error(`bausteinsicht ${args[0]} failed:\n${text}`);
    Deno.exit(1);
  }
  return text;
}

/** The files of a folder by name, with their text. */
async function files(dir: string): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for await (const entry of Deno.readDir(dir)) {
    if (entry.isFile) found.set(entry.name, await Deno.readTextFile(`${dir}/${entry.name}`));
  }
  return found;
}

/** The names that are missing, extra or different between the export and the committed files. */
export function differences(exported: Map<string, string>, committed: Map<string, string>) {
  const names = [...new Set([...exported.keys(), ...committed.keys()])].sort();
  return names.flatMap((name) => {
    if (!committed.has(name)) return [`${name}: exported, but not committed`];
    if (!exported.has(name)) return [`${name}: committed, but the model no longer exports it`];
    return exported.get(name) === committed.get(name) ? [] : [`${name}: differs from the export`];
  });
}

if (import.meta.main) {
  await bausteinsicht("validate", "--model", MODEL);
  const out = await Deno.makeTempDir({ prefix: "bausteinsicht-" });
  try {
    await bausteinsicht("export-diagram", "--model", MODEL, "--output", out);
    await bausteinsicht("export-sequence", "--model", MODEL, "--output", out);
    const found = differences(await files(out), await files(GENERATED));
    if (found.length > 0) {
      console.error(
        "The committed diagrams do not match the model (chapter 5, 'Regenerate after changing the model'):\n" +
          found.map((d) => `  ${d}`).join("\n"),
      );
      Deno.exit(1);
    }
    console.log("The committed diagrams match the model.");
  } finally {
    await Deno.remove(out, { recursive: true });
  }
}
