// BR-139, BR-49, UC-14 3d (#182, Fagan F-04 of the R3 epic review): a draft that starts from a
// commit the remote does not hold is not "changed by others".
import { assert, assertEquals } from "@std/assert";
import { revisionOf } from "../src/domain/document-service.ts";
import { CHANGED, enc, read, type Setup, withSetup } from "./draft-fixture.ts";

const LOCAL = "= Guide\n\nLocal unpushed change.\n";

/** The developer commits `path` with `text` and does not push. */
async function localCommit(s: Setup, path: string, text: string) {
  await Deno.writeTextFile(`${s.f.clone}/${path}`, text);
  s.f.git(s.f.clone, "commit", "--quiet", "-am", "local");
}

Deno.test("publish.feature: Unpushed local commits on a drafted document stop the publish", () =>
  withSetup(async (s) => {
    await localCommit(s, "guide.adoc", LOCAL);
    const writers = `${LOCAL}\nThe writer's paragraph.\n`;
    assert((await s.service.save("guide.adoc", await revisionOf(enc(LOCAL)), writers)).ok);
    const remote = s.f.git(s.f.remote, "rev-parse", "main");
    const record = JSON.stringify(await s.record());
    const result = await s.service.publish({ message: "W", paths: ["guide.adoc"] });
    assertEquals(result, { ok: false, error: "LOCAL_COMMITS", paths: ["guide.adoc"] });
    assertEquals(s.f.git(s.f.remote, "rev-parse", "main"), remote);
    assertEquals(JSON.stringify(await s.record()), record);
    assertEquals(await read(s.f, "guide.adoc"), writers);
  }));

Deno.test("publish.feature: A local commit on another file needs no merge", () =>
  withSetup(async (s) => {
    await localCommit(s, "intro.adoc", "= Intro\n\nLocal.\n");
    const base = await revisionOf(enc(await read(s.f, "guide.adoc")));
    assert((await s.service.save("guide.adoc", base, CHANGED)).ok);
    const result = await s.service.publish({ message: "W", paths: ["guide.adoc"] });
    assert(result.ok, JSON.stringify(result));
    assertEquals(s.f.git(s.f.remote, "show", "main:guide.adoc") + "\n", CHANGED);
    // The developer's unpushed commit stays local.
    assertEquals(s.f.git(s.f.remote, "show", "main:intro.adoc") + "\n", "= Intro\n");
  }));
