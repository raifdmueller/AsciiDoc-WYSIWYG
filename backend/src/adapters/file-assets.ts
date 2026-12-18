// Reads: web/index.html, web/app.css, web/favicon.svg, web/dist/app.js
/** Editor page files. `deno compile --include` embeds them; `deno run` reads them from the source tree. */
import type { Asset, AssetSource } from "../http/handler.ts";

const FILES: Record<string, { url: URL; contentType: string }> = {
  "index.html": {
    url: new URL("../../../web/index.html", import.meta.url),
    contentType: "text/html; charset=utf-8",
  },
  "app.css": {
    url: new URL("../../../web/app.css", import.meta.url),
    contentType: "text/css; charset=utf-8",
  },
  "favicon.svg": {
    url: new URL("../../../web/favicon.svg", import.meta.url),
    contentType: "image/svg+xml",
  },
  "app.js": {
    url: new URL("../../../web/dist/app.js", import.meta.url),
    contentType: "text/javascript; charset=utf-8",
  },
};

export class FileAssets implements AssetSource {
  async get(name: string): Promise<Asset | null> {
    const file = Object.hasOwn(FILES, name) ? FILES[name] : null;
    if (file === null) return null;
    try {
      return { body: await Deno.readFile(file.url), contentType: file.contentType };
    } catch {
      return null;
    }
  }
}
