// The pinned corpus (corpus/sources.json, fetched by `deno task corpus:fetch`) plus this repository's documentation.
// Reads: src/docs/**, .corpus/**, corpus/sources.json
const ROOT = new URL("../../", import.meta.url);

export interface CorpusFile {
  name: string;
  source: string;
}

/** Corpus roots that exist; `missing` names pinned sources that were not fetched. */
export async function corpusRoots(): Promise<{ roots: URL[]; missing: string[] }> {
  const pinned: { name: string }[] = JSON.parse(
    await Deno.readTextFile(new URL("corpus/sources.json", ROOT)),
  ).sources;
  const roots = [new URL("src/docs/", ROOT)];
  const missing: string[] = [];
  for (const { name } of pinned) {
    const dir = new URL(`.corpus/${name}/`, ROOT);
    if (await exists(dir)) roots.push(dir);
    else missing.push(name);
  }
  return { roots, missing };
}

export async function* corpusFiles(roots: URL[]): AsyncGenerator<CorpusFile> {
  for (const root of roots) {
    for await (const file of documents(root)) {
      yield {
        name: file.pathname.slice(ROOT.pathname.length),
        source: await Deno.readTextFile(file),
      };
    }
  }
}

async function* documents(dir: URL): AsyncGenerator<URL> {
  // Sorted: random simulations then make the same edits on every machine.
  const entries = await Array.fromAsync(Deno.readDir(dir));
  entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  for (const e of entries) {
    if (e.name === ".git") continue;
    const url = new URL(e.name + (e.isDirectory ? "/" : ""), dir);
    if (e.isDirectory) yield* documents(url);
    else if (/\.(adoc|asciidoc|asc)$/.test(e.name)) yield url;
  }
}

async function exists(url: URL): Promise<boolean> {
  try {
    await Deno.stat(url);
    return true;
  } catch {
    return false;
  }
}
