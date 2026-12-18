// Reads: **
/**
 * #121: selects the tests a change can affect.
 *
 * A test's inputs are the local modules of its import graph plus what those modules declare they
 * read at run time, in one comment line: `// Reads: src/docs/**, .corpus/**`. A test runs when a
 * changed file is one of its inputs. Changes to the configuration, the lockfile, CI or this
 * script select everything.
 *
 * Usage: deno run --allow-read --allow-run scripts/affected-tests.ts [--base <ref>] [--kind unit|e2e]
 *        [--browser] [--run]
 *    or: ... scripts/affected-tests.ts --ci [<base>]
 * Prints the selected test files, one per line; the reasons go to stderr. With `--run` it runs
 * them with `deno task test:only` or `deno task test:e2e:only`. `--ci` prints the outputs of the
 * CI select job: unit, e2e and browser test files, and whether the product changed.
 */

/** A test file with the files it can see: its modules and the patterns they read. */
export interface TestInputs {
  path: string;
  modules: readonly string[];
  reads: readonly string[];
}

export type Selection =
  | { all: true; reason: string }
  | { all: false; selected: Map<string, string> };

/** Changes that can affect any test. */
export const SELECT_ALL: readonly string[] = [
  "deno.json",
  "deno.lock",
  ".github/**",
  "scripts/affected-tests.ts",
];

/** The tests whose inputs hold a changed file, each with the first file that selected it. */
export function selectTests(changed: readonly string[], tests: readonly TestInputs[]): Selection {
  for (const file of changed) {
    const pattern = SELECT_ALL.find((p) => matches(p, file));
    if (pattern !== undefined) return { all: true, reason: `${file} changed` };
  }
  const selected = new Map<string, string>();
  for (const test of tests) {
    const reason = reasonFor(test, changed);
    if (reason !== null) selected.set(test.path, reason);
  }
  return { all: false, selected };
}

function reasonFor(test: TestInputs, changed: readonly string[]): string | null {
  for (const file of changed) {
    if (test.modules.includes(file)) return `imports ${file}`;
    if (test.reads.some((p) => matches(p, file))) return `reads ${file}`;
  }
  return null;
}

/** Review A-17: a test file that drives a browser runs in Chromium, Firefox and WebKit. */
export function drivesBrowser(text: string): boolean {
  return /playwright|editor-page|BROWSER/.test(text);
}

/** Whether a change reaches the release binary: then CI builds it and runs the smoke tests. */
export function productChanged(changed: readonly string[], product: readonly string[]): boolean {
  return changed.some((f) => product.includes(f) || SELECT_ALL.some((p) => matches(p, f)));
}

/** `dir/**` matches below the folder, `*` within one path segment, anything else exactly. */
export function matches(pattern: string, path: string): boolean {
  const source = pattern.split("/").map((segment) =>
    segment === "**" ? ".*" : segment.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")
  ).join("/");
  return new RegExp(`^${source.replace("/.*", "(/.*)?")}$`).test(path);
}

/** The patterns of a module's `Reads:` line; [] for "nothing from the repository"; null if none. */
export function declaredReads(text: string): string[] | null {
  const line = text.match(/^\s*\/\/ Reads: (.*)$/m);
  if (!line) return null;
  if (/^nothing\b/.test(line[1])) return [];
  return line[1].split(",").map((p) => p.trim()).filter(Boolean);
}

/**
 * The read patterns with each `graph:<entry>` replaced by the local modules of that entry's import
 * graph: what a bundle or a started process is built from.
 */
export async function expandReads(
  patterns: readonly string[],
  graphOf: (entry: string) => Promise<readonly string[]>,
): Promise<string[]> {
  const reads: string[] = [];
  for (const p of patterns) {
    if (p.startsWith("graph:")) reads.push(...await graphOf(p.slice("graph:".length)));
    else reads.push(p);
  }
  return reads;
}

// ---- Shell: the repository, deno info and git. ----

const ROOT = new URL("../", import.meta.url);
const UNIT_DIRS = ["backend", "web", "shared"];

/** The test files of one kind, relative to the repository root, in name order. */
export async function testFiles(kind: "unit" | "e2e"): Promise<string[]> {
  const found: string[] = [];
  const walk = async (dir: string) => {
    for await (const entry of Deno.readDir(new URL(`${dir}/`, ROOT))) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory && entry.name !== "dist" && entry.name !== "node_modules") {
        await walk(path);
      } else if (entry.isFile && entry.name.endsWith("_test.ts")) found.push(path);
    }
  };
  for (const dir of kind === "unit" ? UNIT_DIRS : ["e2e"]) await walk(dir);
  return found.sort();
}

const graphs = new Map<string, Promise<string[]>>();

/** The local modules of a module's import graph, from `deno info --json`; asked once per module. */
function localGraph(entry: string): Promise<string[]> {
  let graph = graphs.get(entry);
  if (graph === undefined) {
    graph = new Deno.Command(Deno.execPath(), {
      args: ["info", "--json", entry],
      cwd: ROOT,
      stdout: "piped",
      stderr: "inherit",
    }).output().then((out) => {
      if (!out.success) throw new Error(`deno info failed for ${entry}`);
      const info = JSON.parse(new TextDecoder().decode(out.stdout)) as {
        modules: { specifier: string }[];
      };
      return info.modules.map((m) => m.specifier)
        .filter((s) => s.startsWith(ROOT.href))
        .map((s) => s.slice(ROOT.href.length));
    });
    graphs.set(entry, graph);
  }
  return graph;
}

/** A test file's local modules and what they declare they read. */
export async function inputsOf(path: string): Promise<TestInputs> {
  const modules = await localGraph(path);
  const patterns: string[] = [];
  for (const module of modules) {
    patterns.push(...declaredReads(await Deno.readTextFile(new URL(module, ROOT))) ?? []);
  }
  return { path, modules, reads: await expandReads(patterns, localGraph) };
}

/** Files changed since the merge base with `base`, plus uncommitted and untracked files. */
export async function changedFiles(base: string): Promise<string[]> {
  const git = async (...args: string[]) => {
    const out = await new Deno.Command("git", { args, cwd: ROOT, stdout: "piped" }).output();
    if (!out.success) throw new Error(`git ${args.join(" ")} failed`);
    return new TextDecoder().decode(out.stdout).split("\n").filter(Boolean);
  };
  return [
    ...new Set([
      ...await git("diff", "--name-only", `${base}...HEAD`),
      ...await git("diff", "--name-only", "HEAD"),
      ...await git("ls-files", "--others", "--exclude-standard"),
    ]),
  ].sort();
}

/** What the release binary is built from (`scripts/compile.ts`) and how CI checks it. */
const PRODUCT = [
  "graph:backend/main.ts",
  "graph:web/src/main.ts",
  "web/index.html",
  "web/app.css",
  "web/favicon.svg",
  "graph:scripts/compile.ts",
  "scripts/smoke.sh",
];

/** The selected files of one kind; every file of that kind when the selection is all. */
async function selectedFiles(
  kind: "unit" | "e2e",
  changed: readonly string[] | null,
): Promise<string[]> {
  const tests = await Promise.all((await testFiles(kind)).map(inputsOf));
  const selection = changed === null
    ? { all: true as const, reason: "no base to compare with" }
    : selectTests(changed, tests);
  if (selection.all) {
    console.error(`all ${kind} tests: ${selection.reason}`);
    return tests.map((t) => t.path);
  }
  for (const [path, reason] of selection.selected) console.error(`${path}: ${reason}`);
  console.error(`${selection.selected.size} of ${tests.length} ${kind} test files selected`);
  return [...selection.selected.keys()];
}

async function browserFiles(files: readonly string[]): Promise<string[]> {
  const result: string[] = [];
  for (const f of files) {
    if (drivesBrowser(await Deno.readTextFile(new URL(f, ROOT)))) result.push(f);
  }
  return result;
}

async function main(args: string[]): Promise<number> {
  const option = (name: string, fallback: string) => {
    const i = args.indexOf(name);
    return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
  };
  // CI: one line per output for $GITHUB_OUTPUT; without a base (push, manual run) everything.
  if (args.includes("--ci")) {
    const base = option("--ci", "");
    const changed = base === "" ? null : await changedFiles(base);
    const unit = await selectedFiles("unit", changed);
    const e2e = await selectedFiles("e2e", changed);
    const product = changed === null ||
      productChanged(changed, await expandReads(PRODUCT, localGraph));
    console.log(`unit=${unit.join(" ")}`);
    console.log(`e2e=${e2e.join(" ")}`);
    console.log(`browser=${(await browserFiles(e2e)).join(" ")}`);
    console.log(`product=${product}`);
    return 0;
  }
  const kind = option("--kind", "unit") === "e2e" ? "e2e" : "unit";
  let files = await selectedFiles(kind, await changedFiles(option("--base", "origin/main")));
  if (args.includes("--browser")) files = await browserFiles(files);
  if (!args.includes("--run")) {
    console.log(files.join("\n"));
    return 0;
  }
  if (files.length === 0) return 0;
  const task = kind === "unit" ? "test:only" : "test:e2e:only";
  const run = await new Deno.Command(Deno.execPath(), {
    args: ["task", task, ...files],
    cwd: ROOT,
    stdout: "inherit",
    stderr: "inherit",
  }).output();
  return run.code;
}

if (import.meta.main) Deno.exit(await main(Deno.args));
