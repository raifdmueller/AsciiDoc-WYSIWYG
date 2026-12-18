// Reads: graph:web/src/demo/main.ts, web/index.html, web/app.css, web/favicon.svg
/**
 * #56: builds the demo for GitHub Pages: the editor page with the in-browser sample project.
 * Paths are relative, so the demo works under any Pages path.
 * Usage: deno task build:demo [output directory]   (default: build/demo)
 */

const ROOT = new URL("../", import.meta.url);

const BANNER = `
    <div class="demo-banner" role="region" aria-label="Demo">
      <strong>Demo</strong>
      <span id="demo-note">Your changes stay in this browser tab and are stored nowhere else.</span>
      <a id="demo-tutorial" href="#doc=getting-started.adoc">Getting started</a>
      <button id="demo-colleague" type="button">Simulate a colleague</button>
      <button id="demo-source-button" type="button">Show the AsciiDoc file</button>
      <a id="demo-docs" href="docs/">How it is built</a>
    </div>`;

const SOURCE_DIALOG = `
    <dialog id="demo-source" class="demo-source" aria-labelledby="demo-source-title">
      <h2 id="demo-source-title">The AsciiDoc file as saved</h2>
      <pre id="demo-source-text"></pre>
      <div class="dialog-buttons">
        <button id="demo-source-close" type="button">Close</button>
      </div>
    </dialog>
  </body>`;

const DEMO_CSS = `.demo-banner {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 1rem;
  align-items: center;
  padding: 0.5rem 1rem;
  background: #fff4d6;
  border-bottom: 1px solid #e0c97a;
  font-size: 0.9rem;
}
.demo-source {
  width: min(90vw, 60rem);
}
.demo-source pre {
  max-height: 70vh;
  overflow: auto;
  padding: 0.75rem;
  background: #f6f6f6;
  white-space: pre-wrap;
}
`;

/** Writes index.html, app.js, app.css, favicon.svg, demo.css and .nojekyll into `out`. */
export async function buildDemo(out: string): Promise<void> {
  await Deno.mkdir(out, { recursive: true });
  const bundle = await new Deno.Command(Deno.execPath(), {
    args: [
      "bundle",
      "--platform",
      "browser",
      "--minify",
      "--output",
      `${out}/app.js`,
      new URL("web/src/demo/main.ts", ROOT).pathname,
    ],
    stdout: "inherit",
    stderr: "inherit",
  }).output();
  if (!bundle.success) throw new Error("deno bundle failed");
  await Deno.copyFile(new URL("web/app.css", ROOT), `${out}/app.css`);
  await Deno.copyFile(new URL("web/favicon.svg", ROOT), `${out}/favicon.svg`);
  await Deno.writeTextFile(`${out}/demo.css`, DEMO_CSS);
  await Deno.writeTextFile(`${out}/.nojekyll`, "");
  await Deno.writeTextFile(
    `${out}/index.html`,
    demoPage(await Deno.readTextFile(new URL("web/index.html", ROOT))),
  );
}

/** The editor page with relative asset paths, the demo banner and the source dialog. */
export function demoPage(page: string): string {
  const steps: [string, string][] = [
    [
      '<link rel="stylesheet" href="/app.css">',
      '<link rel="stylesheet" href="app.css">\n    <link rel="stylesheet" href="demo.css">',
    ],
    [
      '<link rel="icon" href="/favicon.svg" type="image/svg+xml">',
      '<link rel="icon" href="favicon.svg" type="image/svg+xml">',
    ],
    [
      '<script type="module" src="/app.js"></script>',
      '<script type="module" src="app.js"></script>',
    ],
    ["<title>AsciiDoc Editor</title>", "<title>AsciiDoc Editor (demo)</title>"],
    ['<body data-state="loading">', `<body data-state="loading">${BANNER}`],
    ["\n  </body>", SOURCE_DIALOG],
  ];
  let result = page;
  for (const [from, to] of steps) {
    if (result.split(from).length !== 2) throw new Error(`web/index.html: expected one ${from}`);
    result = result.replace(from, to);
  }
  return result;
}

if (import.meta.main) await buildDemo(Deno.args[0] ?? "build/demo");
