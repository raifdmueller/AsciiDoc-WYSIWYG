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

Deno.test("SUC-13, BR-134: mergedWith without a draft is refused when the text did not start from it", () =>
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

const TYPED = "= Guide\n\nNew text. Typed during the publish.\n";

/**
 * The writer's draft, published while a developer's uncommitted change keeps the clone from
 * taking the commit over (D-R3-11): the file is back at HEAD, the entry is gone (BR-81, BR-120).
 */
async function notAdopted(s: Setup): Promise<string> {
  assert((await s.service.save("guide.adoc", s.base, CHANGED)).ok);
  developerPushes(s.f, "intro.adoc", "= Intro\n\nBy a colleague.\n");
  await Deno.writeTextFile(`${s.f.clone}/intro.adoc`, "= Intro\n\nUncommitted.\n");
  const result = await s.service.publish({ message: "W", paths: ["guide.adoc"] });
  assert(result.ok && !result.adopted, JSON.stringify(result));
  assertEquals(await read(s.f, "guide.adoc"), GUIDE);
  assertEquals(await s.record(), []);
  return result.commit;
}

Deno.test("BR-134, UC-14 5b: typing during a publish the clone did not take over keeps the published change", () =>
  withSetup(async (s) => {
    const published = await notAdopted(s);
    const saved = await s.service.save(
      "guide.adoc",
      await revisionOf(enc(CHANGED)),
      TYPED,
      [],
      published,
    );
    assert(saved.ok && !saved.unchanged && saved.draft === "saved", JSON.stringify(saved));
    assertEquals(await read(s.f, "guide.adoc"), TYPED);
    assertEquals(await baseOf(s, "guide.adoc"), published);
    // The next publish sends only the typing, on top of the published commit.
    const again = await s.service.publish({ message: "Typed", paths: ["guide.adoc"] });
    assert(again.ok, JSON.stringify(again));
    assertEquals(s.f.git(s.f.remote, "rev-parse", `${again.commit}~1`), published);
    assertEquals(s.f.git(s.f.remote, "show", "main:guide.adoc") + "\n", TYPED);
  }));

Deno.test("BR-134: the published commit still counts once others pushed on top of it", () =>
  withSetup(async (s) => {
    const published = await notAdopted(s);
    developerPushes(s.f, "intro.adoc", "= Intro\n\nLater.\n");
    s.f.git(s.f.clone, "fetch", "--quiet");
    const saved = await s.service.save(
      "guide.adoc",
      await revisionOf(enc(CHANGED)),
      TYPED,
      [],
      published,
    );
    assert(saved.ok, JSON.stringify(saved));
    assertEquals(await baseOf(s, "guide.adoc"), published);
  }));

Deno.test("BR-134, SUC-13: mergedWith without a draft is refused unless the upstream holds it", () =>
  withSetup(async (s) => {
    const published = await notAdopted(s);
    // A commit with the published text that the upstream does not hold.
    const local = s.f.git(s.f.clone, "commit-tree", `${published}^{tree}`, "-m", "local");
    const changed = await revisionOf(enc(CHANGED));
    for (
      const mergedWith of [
        local,
        "0".repeat(40),
        published.slice(0, 12),
        published.toUpperCase(),
        `${published}\n`,
        "--all",
        "@{upstream}",
      ]
    ) {
      assertEquals(
        await s.service.save("guide.adoc", changed, TYPED, [], mergedWith),
        { ok: false, error: "INVALID_REQUEST" },
        mergedWith,
      );
    }
    // The text must start from the document as the commit has it.
    assertEquals(
      await s.service.save("guide.adoc", s.base, TYPED, [], published),
      { ok: false, error: "INVALID_REQUEST" },
    );
    assertEquals(await s.record(), []);
    assertEquals(await read(s.f, "guide.adoc"), GUIDE);
  }));

Deno.test("BR-134, BR-54: mergedWith never starts a draft from a file that differs from HEAD", () =>
  withSetup(async (s) => {
    const published = await notAdopted(s);
    await Deno.writeTextFile(`${s.f.clone}/guide.adoc`, "= Guide\n\nBy the developer.\n");
    assertEquals(
      await s.service.save("guide.adoc", await revisionOf(enc(CHANGED)), TYPED, [], published),
      { ok: false, error: "DOCUMENT_NOT_CLEAN" },
    );
    assertEquals(await read(s.f, "guide.adoc"), "= Guide\n\nBy the developer.\n");
    assertEquals(await s.record(), []);
  }));

Deno.test("BR-113: a draft is merged with the upstream tip only, not with an older commit of the same text", () =>
  withSetup(async (s) => {
    assert((await s.service.save("guide.adoc", s.base, CHANGED)).ok);
    developerPushes(s.f, "guide.adoc", CHANGED);
    developerPushes(s.f, "guide.adoc", COLLEAGUE);
    s.f.git(s.f.clone, "fetch", "--quiet");
    const older = s.f.git(s.f.clone, "rev-parse", "@{upstream}~1");
    assertEquals(
      await s.service.save("guide.adoc", await revisionOf(enc(CHANGED)), MERGED, [], older),
      { ok: false, error: "INVALID_REQUEST" },
    );
    assertEquals(await read(s.f, "guide.adoc"), CHANGED);
  }));
