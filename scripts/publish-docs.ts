/**
 * #111: publishes the docToolchain v4 output. v4 writes every page into one folder, while the
 * sources link to each other by their paths in the repository, so that they read on GitHub too.
 * Each link to a built document goes to its page; a link to another file of the repository goes
 * to that file on GitHub. A link that leads nowhere fails the publication.
 *
 * Usage: deno run --allow-read --allow-write scripts/publish-docs.ts <html5 folder> <out folder>
 */

/** The last segment of a path, without `ext`. */
function basename(path: string, ext = ""): string {
  const last = path.slice(path.lastIndexOf("/") + 1);
  return ext !== "" && last.endsWith(ext) ? last.slice(0, -ext.length) : last;
}

function dirname(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "." : path.slice(0, i);
}

/**
 * Joins with `/` and resolves `.` and `..`. A relative path above the start keeps its leading `..`;
 * an absolute path keeps its leading `/` and stops at the root.
 */
export function join(...parts: string[]): string {
  const path = parts.join("/");
  const absolute = path.startsWith("/");
  const out: string[] = [];
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === ".." && out.length > 0 && out[out.length - 1] !== "..") out.pop();
    else if (segment === ".." && absolute) continue;
    else out.push(segment);
  }
  return (absolute ? "/" : "") + out.join("/");
}

async function copyFolder(from: string, to: string): Promise<void> {
  await Deno.mkdir(to, { recursive: true });
  for await (const entry of Deno.readDir(from)) {
    const source = `${from}/${entry.name}`;
    if (entry.isDirectory) await copyFolder(source, `${to}/${entry.name}`);
    else await Deno.copyFile(source, `${to}/${entry.name}`);
  }
}

const BLOB = "https://github.com/raifdmueller/AsciiDoc-WYSIWYG/blob/main";
const SOURCES = "src/docs";

/** The entry files of `docToolchainConfig.groovy`, by the name of the page each becomes. */
export function entryFiles(config: string): Map<string, string> {
  const entries = new Map<string, string>();
  for (const [, file] of config.matchAll(/\[file:\s*'([^']+\.adoc)'/g)) {
    entries.set(basename(file, ".adoc"), file);
  }
  return entries;
}

/**
 * Rewrites the `href`s of one page. `entry` is the page's entry file below `src/docs`; links in
 * the sources are relative to it. `built` holds the names of the built pages; `exists` says
 * whether a path of the repository exists.
 */
export function rewriteLinks(
  html: string,
  entry: string,
  built: ReadonlySet<string>,
  exists: (repoPath: string) => boolean,
  blob: string,
): { html: string; missing: string[] } {
  const missing: string[] = [];
  const out = html.replace(/href="([^"]*)"/g, (whole, href: string) => {
    // Web addresses, mail and anchors stay.
    if (/^[a-z][a-z0-9+.-]*:|^\/\/|^#|^$/i.test(href)) return whole;
    const hash = href.indexOf("#");
    const path = hash < 0 ? href : href.slice(0, hash);
    const fragment = hash < 0 ? "" : href.slice(hash);
    // Folders stay too: the demo, also with the document it opens (#112).
    if (path.endsWith("/")) return whole;
    const name = basename(path, ".adoc");
    if (path.endsWith(".adoc") && built.has(name)) return `href="${name}.html${fragment}"`;
    const repoPath = join(SOURCES, dirname(entry), path);
    if (exists(repoPath)) return `href="${blob}/${repoPath}${fragment}"`;
    missing.push(href);
    return whole;
  });
  return { html: out, missing };
}

/** Copies the built pages to `out` with their links rewritten; fails on a link to nothing. */
export async function publishDocs(html5: string, out: string): Promise<void> {
  const entries = entryFiles(await Deno.readTextFile("docToolchainConfig.groovy"));
  const built = new Set(entries.keys());
  const exists = (p: string) => {
    try {
      Deno.statSync(p);
      return true;
    } catch {
      return false;
    }
  };
  await copyFolder(html5, out);
  const problems: string[] = [];
  for (const [name, entry] of entries) {
    const page = `${out}/${name}.html`;
    const r = rewriteLinks(await Deno.readTextFile(page), entry, built, exists, BLOB);
    // Pictures and other files of the output are checked where they are.
    const outside = r.missing.filter((m) => !exists(join(out, m.split("#")[0])));
    problems.push(...outside.map((m) => `${name}.html: ${m}`));
    await Deno.writeTextFile(page, r.html);
  }
  if (problems.length > 0) {
    throw new Error(`links that lead nowhere:\n${problems.join("\n")}`);
  }
}

if (import.meta.main) {
  const [html5, out] = Deno.args;
  if (html5 === undefined || out === undefined) {
    console.error("usage: publish-docs.ts <html5 folder> <out folder>");
    Deno.exit(2);
  }
  await publishDocs(html5, out);
}
