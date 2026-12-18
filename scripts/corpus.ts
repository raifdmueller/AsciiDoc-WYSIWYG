// Reads: corpus/sources.json, .corpus/**
/**
 * Fetches the pinned corpus (corpus/sources.json) into .corpus/<name>: a sparse, blob-filtered
 * clone with only the listed paths at the pinned revision. Idempotent.
 * Usage: deno task corpus:fetch
 */
const ROOT = new URL("../", import.meta.url);
const sources: Source[] = JSON.parse(
  await Deno.readTextFile(new URL("corpus/sources.json", ROOT)),
).sources;

interface Source {
  name: string;
  repository: string;
  revision: string;
  paths: string[];
}

for (const source of sources) {
  const dir = new URL(`.corpus/${source.name}/`, ROOT).pathname;
  const marker = `${dir}.pinned-revision`;
  if (await readOr(marker) === source.revision) {
    console.log(`${source.name}: ${source.revision.slice(0, 8)} (cached)`);
    continue;
  }
  await Deno.remove(dir, { recursive: true }).catch(() => {});
  await Deno.mkdir(dir, { recursive: true });
  await git(dir, "init", "--quiet");
  await git(dir, "remote", "add", "origin", source.repository);
  await git(dir, "sparse-checkout", "set", "--no-cone", ...source.paths);
  await git(dir, "fetch", "--quiet", "--depth=1", "--filter=blob:none", "origin", source.revision);
  await git(dir, "-c", "advice.detachedHead=false", "checkout", "--quiet", "FETCH_HEAD");
  await Deno.writeTextFile(marker, source.revision);
  console.log(`${source.name}: ${source.revision.slice(0, 8)} fetched`);
}

async function git(cwd: string, ...args: string[]) {
  const { code, stderr } = await new Deno.Command("git", { args, cwd, stdout: "null" }).output();
  if (code !== 0) throw new Error(`git ${args.join(" ")}: ${new TextDecoder().decode(stderr)}`);
}

async function readOr(path: string): Promise<string | null> {
  try {
    return (await Deno.readTextFile(path)).trim();
  } catch {
    return null;
  }
}
