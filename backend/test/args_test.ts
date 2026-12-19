// SUC-01: options of `serve`.
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { parseServeArgs } from "../src/cli/args.ts";

Deno.test("SUC-01: defaults", () => {
  assertEquals(parseServeArgs(["serve"]), { ok: true, options: { mode: "wiki" } });
});

Deno.test("SUC-01: all options, separate and with =", () => {
  assertEquals(
    parseServeArgs([
      "serve",
      "--project",
      "/p",
      "--port=8080",
      "--doc",
      "a/b.adoc",
      "--mode",
      "wiki",
    ]),
    { ok: true, options: { project: "/p", port: 8080, doc: "a/b.adoc", mode: "wiki" } },
  );
  assertEquals(parseServeArgs(["serve", "--port", "0"]), {
    ok: true,
    options: { port: 0, mode: "wiki" },
  });
});

Deno.test("start-backend.feature: Invalid arguments", async (t) => {
  const bad: string[][] = [
    [],
    ["start"],
    ["serve", "--port", "abc"],
    ["serve", "--port", "65536"],
    ["serve", "--port", "-1"],
    ["serve", "--port", "1.5"],
    ["serve", "--port"],
    ["serve", "--mode", "review"],
    ["serve", "--unknown"],
    ["serve", "extra"],
    ["serve", "--project", "a", "--project", "b"],
    ["serve", "--doc", ""],
  ];
  for (const argv of bad) {
    await t.step(argv.join(" ") || "(none)", () => {
      assertEquals(parseServeArgs(argv).ok, false);
    });
  }
});

Deno.test("SUC-01: help and version", () => {
  assertEquals(parseServeArgs(["--help"]), { ok: true, help: true });
  assertEquals(parseServeArgs(["serve", "-h"]), { ok: true, help: true });
  assertEquals(parseServeArgs(["--version"]), { ok: true, version: true });
});

Deno.test("UC-12, BR-43: --mode git selects Git mode; without it the mode is wiki", () => {
  assertEquals(parseServeArgs(["serve", "--mode", "git"]), { ok: true, options: { mode: "git" } });
  assertEquals(parseServeArgs(["serve", "--mode=wiki"]), { ok: true, options: { mode: "wiki" } });
});

Deno.test("BR-57: an unknown mode exits with code 2 and names both modes", () => {
  for (const mode of ["review", "Git", "WIKI", " git"]) {
    const r = parseServeArgs(["serve", "--mode", mode]);
    assert(!r.ok, mode);
    assertEquals(r.exitCode, 2, mode);
    assertStringIncludes(r.message, "wiki");
    assertStringIncludes(r.message, "git");
  }
  // Other wrong arguments keep the exit code of R0.
  const other = parseServeArgs(["serve", "--port", "abc"]);
  assert(!other.ok);
  assertEquals(other.exitCode, 1);
});
