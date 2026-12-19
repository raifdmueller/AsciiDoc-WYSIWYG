/**
 * #111, #145: publishes the docToolchain v4 microsite. The site keeps the folders of src/docs, and
 * the sources link to each other by their paths in the repository, so that they read on GitHub
 * too. Each link to a built document goes to its page at the same place; a link to another file of
 * the repository goes to that file on GitHub. A link that leads nowhere fails the publication.
 *
 * Usage: deno run --allow-read --allow-write scripts/publish-docs.ts <site folder> <out folder>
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

/** The document of src/docs a page of the site is built from, or null for a page of the theme. */
export function sourceOf(page: string, exists: (repoPath: string) => boolean): string | null {
  if (!page.endsWith(".html")) return null;
  const stem = `${SOURCES}/${page.slice(0, -".html".length)}`;
  for (const ext of [".adoc", ".md"]) {
    if (exists(stem + ext)) return stem + ext;
  }
  return null;
}

/**
 * Rewrites the `href`s of one page. `page` is its path in the site, which is the path of its
 * document below src/docs; links in the sources are relative to it. `built` says whether a path
 * of the site exists, `exists` whether a path of the repository does.
 */
export function rewriteLinks(
  html: string,
  page: string,
  built: (sitePath: string) => boolean,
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
    const target = join(dirname(page), path);
    const document = /\.(adoc|md)$/.exec(path);
    if (document !== null) {
      const html = path.slice(0, -document[0].length) + ".html";
      if (built(join(dirname(page), html))) return `href="${html}${fragment}"`;
    } else if (built(target)) {
      return whole;
    }
    const repoPath = join(SOURCES, target);
    if (exists(repoPath)) return `href="${blob}/${repoPath}${fragment}"`;
    missing.push(href);
    return whole;
  });
  return { html: out, missing };
}

/** Every file below `folder`, relative to it. */
async function filesOf(folder: string, prefix = ""): Promise<string[]> {
  const files: string[] = [];
  for await (const entry of Deno.readDir(`${folder}/${prefix}`)) {
    const path = prefix + entry.name;
    if (entry.isDirectory) files.push(...await filesOf(folder, `${path}/`));
    else files.push(path);
  }
  return files;
}

/** Copies the site to `out` with the links of its pages rewritten; fails on a link to nothing. */
export async function publishDocs(siteFolder: string, out: string): Promise<void> {
  const exists = (p: string) => {
    try {
      Deno.statSync(p);
      return true;
    } catch {
      return false;
    }
  };
  await copyFolder(siteFolder, out);
  const files = await filesOf(out);
  const site = new Set(files);
  const problems: string[] = [];
  for (const page of files.filter((f) => sourceOf(f, exists) !== null)) {
    const r = rewriteLinks(
      await Deno.readTextFile(`${out}/${page}`),
      page,
      (p) => site.has(p),
      exists,
      BLOB,
    );
    problems.push(...r.missing.map((m) => `${page}: ${m}`));
    await Deno.writeTextFile(`${out}/${page}`, r.html);
  }
  if (problems.length > 0) {
    throw new Error(`links that lead nowhere:\n${problems.join("\n")}`);
  }
}

if (import.meta.main) {
  const [siteFolder, out] = Deno.args;
  if (siteFolder === undefined || out === undefined) {
    console.error("usage: publish-docs.ts <site folder> <out folder>");
    Deno.exit(2);
  }
  await publishDocs(siteFolder, out);
}
