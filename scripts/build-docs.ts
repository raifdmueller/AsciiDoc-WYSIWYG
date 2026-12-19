/**
 * Builds src/docs as a microsite with docToolchain v4 (`./dtcw4 local generateSite`, #145) and fails on every warning
 * or error that Asciidoctor writes to the build log. docToolchain finishes successfully even when
 * a table drops cells or an include is missing; the page then shows the mistake to every reader.
 *
 * Usage: deno run --allow-run=./dtcw4 scripts/build-docs.ts
 */

/** The lines in which Asciidoctor (through AsciidoctorJ's Java logging) reports a problem. */
export function asciidoctorProblems(log: string): string[] {
  return log.split(/\r?\n/).filter((line) => /^(WARNING|SEVERE): /.test(line));
}

if (import.meta.main) {
  const run = await new Deno.Command("./dtcw4", {
    args: ["local", "generateSite"],
    stdout: "piped",
    stderr: "piped",
  }).output();
  const decoder = new TextDecoder();
  const log = decoder.decode(run.stdout) + decoder.decode(run.stderr);
  console.log(log);
  if (!run.success) Deno.exit(run.code || 1);
  const problems = asciidoctorProblems(log);
  if (problems.length > 0) {
    console.error(`Asciidoctor reported ${problems.length} problem(s):\n${problems.join("\n")}`);
    Deno.exit(1);
  }
}
