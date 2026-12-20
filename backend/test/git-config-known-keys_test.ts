// Retro of the R3 epic review (OWASP S-02): the allow-list passed whole sections, and a hook key in
// one of them ran a program. Every key this Git documents that VR-28 allows must be in a reviewed
// list, so a key a newer Git adds is looked at before it passes.
// Reads: backend/test/fixtures/git-config-reviewed.txt
import { assert, assertEquals } from "@std/assert";
import { allowedLocalSetting } from "../src/adapters/git-config-allow-list.ts";

const REVIEWED = new URL("./fixtures/git-config-reviewed.txt", import.meta.url);

/** A documented key as a concrete one: `<name>` and `*` stand for any subsection or variable. */
const concrete = (key: string) => key.replace(/<[^>]*>/g, "x").replace(/\*/g, "x").toLowerCase();

async function documentedKeys(): Promise<string[]> {
  const out = await new Deno.Command("git", { args: ["help", "--config"] }).output();
  assert(out.success, "git help --config failed");
  return new TextDecoder().decode(out.stdout).split("\n")
    .filter((k) => /^[A-Za-z][\w-]*\./.test(k))
    .map((k) => k.toLowerCase());
}

async function reviewed(): Promise<Set<string>> {
  const text = await Deno.readTextFile(REVIEWED);
  return new Set(text.split("\n").filter((l) => l !== "" && !l.startsWith("#")));
}

Deno.test("VR-28: every documented key the allow-list lets through has been reviewed", async () => {
  const keys = await documentedKeys();
  assert(keys.length > 500, `only ${keys.length} keys documented`);
  const list = await reviewed();
  const known = (k: string) => list.has(k) || list.has(`${k.slice(0, k.indexOf("."))}.*`);
  const unreviewed = keys.filter((k) => allowedLocalSetting(concrete(k)) && !known(k));
  assertEquals(unreviewed, []);
});

Deno.test("VR-28: every reviewed key is still allowed", async () => {
  const refused = [...await reviewed()].filter((k) => !allowedLocalSetting(concrete(k)));
  assertEquals(refused, []);
});
