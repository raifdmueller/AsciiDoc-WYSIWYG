// #121: run only the tests a change can affect.
// Reads: backend/**, web/**, shared/**, e2e/**, scripts/**
import { assertEquals } from "@std/assert";
import {
  declaredReads,
  drivesBrowser,
  expandReads,
  matches,
  productChanged,
  selectTests,
  type TestInputs,
} from "../scripts/affected-tests.ts";

const tests: TestInputs[] = [
  { path: "web/test/a_test.ts", modules: ["web/test/a_test.ts", "web/src/a.ts"], reads: [] },
  {
    path: "web/test/corpus_test.ts",
    modules: ["web/test/corpus_test.ts", "web/test/corpus.ts", "web/src/model/classifier.ts"],
    reads: ["src/docs/**", ".corpus/**"],
  },
  {
    path: "e2e/save_test.ts",
    modules: ["e2e/save_test.ts", "e2e/editor-page.ts"],
    reads: ["web/src/**", "backend/**", "web/index.html"],
  },
];

const selected = (changed: string[]) => {
  const s = selectTests(changed, tests);
  return s.all ? "all" : [...s.selected.keys()];
};

Deno.test("#121: a changed module selects the tests that import it", () => {
  assertEquals(selected(["web/src/a.ts"]), ["web/test/a_test.ts", "e2e/save_test.ts"]);
  assertEquals(selected(["web/src/model/classifier.ts"]), [
    "web/test/corpus_test.ts",
    "e2e/save_test.ts",
  ]);
});

Deno.test("#121: a changed file a test reads at run time selects it", () => {
  assertEquals(selected(["src/docs/arc42/architecture.adoc"]), ["web/test/corpus_test.ts"]);
  assertEquals(selected(["web/index.html"]), ["e2e/save_test.ts"]);
});

Deno.test("#121: a changed test selects itself; a file nothing reads selects nothing", () => {
  assertEquals(selected(["web/test/a_test.ts"]), ["web/test/a_test.ts"]);
  assertEquals(selected(["README.adoc"]), []);
});

Deno.test("#121: configuration, the lockfile, CI and the selection itself select everything", () => {
  for (
    const f of [
      "deno.json",
      "deno.lock",
      ".github/workflows/ci.yml",
      ".github/actions/docs/action.yml",
      "scripts/affected-tests.ts",
    ]
  ) {
    assertEquals(selected([f]), "all", f);
  }
});

Deno.test("#121: each selected test names the changed file that selected it", () => {
  const s = selectTests(["src/docs/prd.adoc", "web/src/a.ts"], tests);
  if (s.all) throw new Error("selected all");
  assertEquals(s.selected.get("web/test/corpus_test.ts"), "reads src/docs/prd.adoc");
  assertEquals(s.selected.get("web/test/a_test.ts"), "imports web/src/a.ts");
});

Deno.test("#121: patterns match folders, single segments and exact paths", () => {
  assertEquals(matches("src/docs/**", "src/docs/a/b.adoc"), true);
  assertEquals(matches("src/docs/**", "src/docsx/a.adoc"), false);
  assertEquals(matches("web/*.html", "web/index.html"), true);
  assertEquals(matches("web/*.html", "web/x/index.html"), false);
  assertEquals(matches("web/index.html", "web/index.html"), true);
});

Deno.test("#121: a module declares what it reads in one comment line", () => {
  const text =
    "// Corpus helper.\n// Reads: src/docs/**, .corpus/**, corpus/sources.json\nconst x = 1;\n";
  assertEquals(declaredReads(text), ["src/docs/**", ".corpus/**", "corpus/sources.json"]);
  assertEquals(declaredReads("// Reads: nothing from the repository\n"), []);
  assertEquals(declaredReads("const a = 1;\n"), null);
});

/** A module reads repository files when it builds paths from its own place and opens them. */
const FROM_REPOSITORY = /import\.meta\.url/;
const OPENS = /Deno\.(readTextFile|readFile|readDir|open|copyFile|Command)(Sync)?\b|serveDir\(/;

Deno.test("#121: every module that reads repository files says what it reads", async () => {
  const undeclared: string[] = [];
  const walk = async (dir: string) => {
    for await (const entry of Deno.readDir(new URL(`../${dir}/`, import.meta.url))) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory && entry.name !== "dist") await walk(path);
      if (!entry.isFile || !entry.name.endsWith(".ts")) continue;
      const text = await Deno.readTextFile(new URL(`../${path}`, import.meta.url));
      if (FROM_REPOSITORY.test(text) && OPENS.test(text) && declaredReads(text) === null) {
        undeclared.push(path);
      }
    }
  };
  for (const dir of ["backend", "web", "shared", "e2e", "scripts"]) await walk(dir);
  assertEquals(undeclared.sort(), []);
});

Deno.test("#121: graph: names an entry module whose whole import graph is read", async () => {
  const graphs: Record<string, string[]> = {
    "web/src/main.ts": ["web/src/main.ts", "web/src/editor-app.ts"],
  };
  const reads = await expandReads(
    ["graph:web/src/main.ts", "web/index.html"],
    (entry) => Promise.resolve(graphs[entry]),
  );
  assertEquals(reads, ["web/src/main.ts", "web/src/editor-app.ts", "web/index.html"]);
});

Deno.test("#121, Review A-17: a test file that drives a browser runs in every browser", () => {
  assertEquals(drivesBrowser('import { chromium } from "playwright-core";'), true);
  assertEquals(drivesBrowser('import { withEditorPage } from "./editor-page.ts";'), true);
  assertEquals(drivesBrowser('import { startBackend } from "./backend-process.ts";'), false);
});

Deno.test("#121: the binary is built and smoke-tested when the product changed", () => {
  const product = ["backend/main.ts", "web/src/main.ts", "web/index.html", "scripts/smoke.sh"];
  assertEquals(productChanged(["web/index.html"], product), true);
  assertEquals(productChanged(["src/docs/prd.adoc", "web/test/a_test.ts"], product), false);
  assertEquals(productChanged(["deno.lock"], product), true);
});
