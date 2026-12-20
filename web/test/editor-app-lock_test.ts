// #172: the editor page leaves read-only to the Session's lock. No `refreshEditable()` sits between
// starting a request and awaiting it, where its order decided whether the text was locked (#135).
// Reads: web/src/editor-app.ts
import { assert, assertEquals } from "@std/assert";

const PAGE = await Deno.readTextFile(new URL("../src/editor-app.ts", import.meta.url));
const LOCKING = ["save", "switchTo", "handOver", "mergeForPublish", "chooseVersions"];

Deno.test("#172: the page hears the lock instead of refreshing read-only by hand", () => {
  assert(PAGE.includes("session.onLockChange = () => refreshEditable();"));
  const started = new RegExp(
    String.raw`=\s*session\.(${LOCKING.join("|")})\([^;]*\);([\s\S]*?)\bawait\b`,
    "g",
  );
  const byHand = [...PAGE.matchAll(started)]
    .filter((m) => m[2].includes("refreshEditable"))
    .map((m) => m[1]);
  assertEquals(byHand, []);
});
