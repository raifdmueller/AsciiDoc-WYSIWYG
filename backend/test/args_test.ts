// SUC-01: options of `serve`.
import { assertEquals } from "@std/assert";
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
    ["serve", "--mode", "git"],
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
