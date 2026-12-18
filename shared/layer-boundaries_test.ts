// Reads: backend/src/**, web/src/**, shared/**
/**
 * #21, arc42 chapter 5: the dependency rules hold by test, not by discipline. Each rule names the
 * modules it covers and the imports they must not have. Test files are exempt; they wire layers.
 */
import { assertEquals } from "@std/assert";

const ROOT = new URL("../", import.meta.url);
const FOLDERS = ["backend/src", "web/src", "shared"];

interface Rule {
  why: string;
  covers: (module: string) => boolean;
  /** `target` is a path from the repository root, or a bare specifier such as `prosemirror-view`. */
  forbids: (target: string) => boolean;
}

const under = (prefix: string) => (path: string) => path.startsWith(prefix);

export const RULES: Rule[] = [
  {
    why: "the Document Service depends on no adapter, HTTP or CLI code (dependency inversion)",
    covers: under("backend/src/domain/"),
    forbids: (t) =>
      !under("backend/src/domain/")(t) && !t.startsWith("@std/") &&
      !(under("shared/")(t) && t !== "shared/api.ts"),
  },
  {
    why: "shared code is pure: it depends on nothing but shared code and the standard library",
    covers: under("shared/"),
    forbids: (t) => !under("shared/")(t) && !t.startsWith("@std/"),
  },
  {
    why: "browser and backend share code only through shared/",
    covers: under("backend/"),
    forbids: under("web/"),
  },
  {
    why: "browser and backend share code only through shared/",
    covers: under("web/"),
    forbids: under("backend/"),
  },
  {
    why: "only the HTTP API and the API Client see DTOs (ADR-006)",
    covers: (m) => m !== "backend/src/http/handler.ts" && m !== "web/src/api-client.ts",
    forbids: (t) => t === "shared/api.ts",
  },
  {
    why: "the Document Model is pure TypeScript: no editor engine, no page code (ADR-002, ADR-004)",
    covers: under("web/src/model/"),
    forbids: (t) => !under("web/src/model/")(t),
  },
  {
    why: "the Session depends on ports, not on the editor engine or the API Client",
    covers: (m) => m === "web/src/session.ts",
    forbids: (t) => t.startsWith("prosemirror-") || t === "web/src/api-client.ts",
  },
];

const IMPORT =
  /(?:^|\n)\s*(?:import|export)\b[^;]*?\bfrom\s*["']([^"']+)["']|(?:^|\n)\s*import\s*["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/g;

/** The imports of `text`, resolved from `module` to paths from the root, or kept as bare specifiers. */
export function importsOf(module: string, text: string): string[] {
  return [...text.matchAll(IMPORT)].map((m) => {
    const spec = m[1] ?? m[2] ?? m[3];
    if (!spec.startsWith(".")) return spec;
    return new URL(spec, new URL(module, "file:///repo/")).pathname.slice("/repo/".length);
  });
}

export function violations(module: string, text: string): string[] {
  return RULES.filter((r) => r.covers(module)).flatMap((r) =>
    importsOf(module, text).filter(r.forbids).map((t) => `${module} imports ${t}: ${r.why}`)
  );
}

async function* modules(folder: string): AsyncGenerator<string> {
  for await (const entry of Deno.readDir(new URL(folder + "/", ROOT))) {
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory) yield* modules(path);
    else if (entry.name.endsWith(".ts") && !entry.name.endsWith("_test.ts")) yield path;
  }
}

Deno.test("#21: the import rules catch a forbidden import", () => {
  assertEquals(
    violations("backend/src/domain/x.ts", 'import { f } from "../adapters/git.ts";').length,
    1,
  );
  assertEquals(
    violations("web/src/model/x.ts", 'import { EditorView } from "prosemirror-view";')
      .length,
    1,
  );
  assertEquals(violations("web/src/session.ts", 'export * from "../../shared/api.ts";').length, 1);
  assertEquals(
    violations("web/src/x.ts", 'const m = await import("../../backend/src/a.ts");')
      .length,
    1,
  );
  assertEquals(violations("web/src/model/x.ts", 'import { P } from "./patterns.ts";'), []);
  assertEquals(
    violations("backend/src/domain/x.ts", 'import { t } from "../../../shared/image-type.ts";'),
    [],
  );
  assertEquals(
    violations("backend/src/domain/x.ts", 'import { D } from "../../../shared/api.ts";').length,
    2,
  );
  assertEquals(
    violations("shared/x.ts", 'import { f } from "../backend/src/domain/a.ts";').length,
    1,
  );
  // String literals in declarations are no imports.
  assertEquals(violations("web/src/model/x.ts", 'export type K = "header" | "item";'), []);
  assertEquals(
    violations("web/src/model/x.ts", 'import {\n  a,\n  b,\n} from "prosemirror-model";').length,
    1,
  );
});

Deno.test("#21, arc42 chapter 5: every module keeps the dependency rules", async () => {
  const found: string[] = [];
  let count = 0;
  for (const folder of FOLDERS) {
    for await (const module of modules(folder)) {
      count++;
      found.push(...violations(module, await Deno.readTextFile(new URL(module, ROOT))));
    }
  }
  assertEquals(found, []);
  assertEquals(count >= 40, true, `only ${count} modules found`);
});
