// SUC-13 `mergedWith`, UC-14 3b: a draft merged with the latest version counts as based on it.
import { assert, assertEquals } from "@std/assert";
import { revisionOf } from "../src/domain/document-service.ts";
import {
  CHANGED,
  developerPushes,
  enc,
  GUIDE,
  read,
  type Setup,
  withSetup,
} from "./draft-fixture.ts";

const COLLEAGUE = "= Guide\n\nOld text.\n\nBy a colleague.\n";
const MERGED = "= Guide\n\nNew text.\n\nBy a colleague.\n";

/** The writer's draft, a colleague's push and the publish that answers CHANGED_BY_OTHERS. */
async function changedByOthers(s: Setup): Promise<string> {
  assert((await s.service.save("guide.adoc", s.base, CHANGED)).ok);
  developerPushes(s.f, "guide.adoc", COLLEAGUE);
  const result = await s.service.publish({ message: "W", paths: ["guide.adoc"] });
  assert(!result.ok && result.error === "CHANGED_BY_OTHERS", JSON.stringify(result));
  return result.documents[0].latest!.commit;
}

const baseOf = async (s: Setup, path: string) =>
  (await s.record()).find((e) => e.path === path)?.baseCommit;

Deno.test("BR-113, UC-14 3b: a draft saved with mergedWith counts as based on the latest version", () =>
  withSetup(async (s) => {
    const tip = await changedByOthers(s);
    const saved = await s.service.save(
      "guide.adoc",
      await revisionOf(enc(CHANGED)),
      MERGED,
      [],
      tip,
    );
    assert(saved.ok, JSON.stringify(saved));
    assertEquals(await baseOf(s, "guide.adoc"), tip);
    const published = await s.service.publish({ message: "Both", paths: ["guide.adoc"] });
    assert(published.ok, JSON.stringify(published));
    assertEquals(s.f.git(s.f.remote, "show", "main:guide.adoc") + "\n", MERGED);
  }));

Deno.test("BR-113: keeping every own version still moves the base to the latest version", () =>
  withSetup(async (s) => {
    const tip = await changedByOthers(s);
    // The merged text equals the draft: nothing is written, but the base must move.
    const saved = await s.service.save(
      "guide.adoc",
      await revisionOf(enc(CHANGED)),
      CHANGED,
      [],
      tip,
    );
    assert(saved.ok && saved.unchanged, JSON.stringify(saved));
    assertEquals(await baseOf(s, "guide.adoc"), tip);
    const published = await s.service.publish({ message: "Mine", paths: ["guide.adoc"] });
    assert(published.ok, JSON.stringify(published));
  }));

Deno.test("SUC-13: mergedWith other than the upstream tip of the last fetch is refused", () =>
  withSetup(async (s) => {
    const tip = await changedByOthers(s);
    const head = s.f.git(s.f.clone, "rev-parse", "HEAD");
    const before = {
      record: JSON.stringify(await s.record()),
      file: await read(s.f, "guide.adoc"),
    };
    for (
      const mergedWith of [head, "0".repeat(40), tip.slice(0, 12), `${tip}\n`, tip.toUpperCase()]
    ) {
      assertEquals(
        await s.service.save("guide.adoc", await revisionOf(enc(CHANGED)), MERGED, [], mergedWith),
        { ok: false, error: "INVALID_REQUEST" },
        mergedWith,
      );
    }
    assertEquals(
      { record: JSON.stringify(await s.record()), file: await read(s.f, "guide.adoc") },
      before,
    );
  }));

Deno.test("SUC-13: without mergedWith a draft keeps the base it started from", () =>
  withSetup(async (s) => {
    await changedByOthers(s);
    const head = s.f.git(s.f.clone, "rev-parse", "HEAD");
    assert((await s.service.save("guide.adoc", await revisionOf(enc(CHANGED)), MERGED)).ok);
    assertEquals(await baseOf(s, "guide.adoc"), head);
    assertEquals(await read(s.f, "guide.adoc"), MERGED);
  }));

Deno.test("SUC-13: mergedWith for a document without a draft is refused", () =>
  withSetup(async (s) => {
    // The clone is behind: the file equals HEAD, but the colleague's change is only upstream.
    developerPushes(s.f, "guide.adoc", COLLEAGUE);
    s.f.git(s.f.clone, "fetch", "--quiet");
    const tip = s.f.git(s.f.clone, "rev-parse", "@{upstream}");
    assertEquals(
      await s.service.save("guide.adoc", s.base, CHANGED, [], tip),
      { ok: false, error: "INVALID_REQUEST" },
    );
    assertEquals(await s.record(), []);
    assertEquals(await read(s.f, "guide.adoc"), GUIDE);
  }));
