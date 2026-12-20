// Retro of the R3 epic review: whatever writing step the backend stops after, a restart loses no
// draft, and the writer can save the document again (BR-55, BR-96, BR-97, BR-120).
import { assert, assertEquals } from "@std/assert";
import { FileDraftStore } from "../src/adapters/file-draft-store.ts";
import { revisionOf } from "../src/domain/document-service.ts";
import { DraftService } from "../src/domain/draft-service.ts";
import { stoppable, type StopState, untilStoppedOrDone } from "./crash-points.ts";
import { CHANGED, enc, GUIDE, read, type Setup, withSetup } from "./draft-fixture.ts";

const NEWER = "= Guide\n\nNewer text.\n";

/** A service whose working copy and record stop after `left` writing steps. */
function stopping(s: Setup, left: number): { service: DraftService; state: StopState } {
  const state: StopState = { left, done: 0, stopped: false };
  const store = stoppable(new FileDraftStore(s.recordPath), state);
  return { service: new DraftService(stoppable(s.wc, state), store), state };
}

/**
 * The property after a restart: the document is either the writer's saved draft, or clean at
 * `HEAD`; each text the writer saved is in the file or on the remote; a further save works.
 */
async function holds(s: Setup, texts: string[]) {
  const restarted = new DraftService(s.wc, new FileDraftStore(s.recordPath));
  const list = await restarted.list();
  assert(list.ok, JSON.stringify(list));
  const file = await read(s.f, "guide.adoc");
  const draft = list.drafts.find((d) => d.path === "guide.adoc");
  if (draft !== undefined) assertEquals(draft.state, "saved");
  else assertEquals(await s.wc.headState("guide.adoc"), "clean");
  const remote = s.f.git(s.f.remote, "show", "main:guide.adoc") + "\n";
  // The last text the writer saved and was told so survives somewhere.
  assert(texts.some((t) => t === file || t === remote), `lost: file ${file}, remote ${remote}`);
  const again = await restarted.save("guide.adoc", await revisionOf(enc(file)), file + "\nMore.\n");
  assert(again.ok, `locked out: ${JSON.stringify(again)}`);
}

/** Runs `flow` once without stopping to count its writing steps, then once per stopping point. */
async function everyStop(
  prepare: (s: Setup) => Promise<void>,
  flow: (service: DraftService, s: Setup) => Promise<unknown>,
  texts: string[],
) {
  let steps = 0;
  await withSetup(async (s) => {
    await prepare(s);
    const { service, state } = stopping(s, Infinity);
    await flow(service, s);
    steps = state.done;
  });
  assert(steps > 0);
  for (let k = 1; k <= steps; k++) {
    await withSetup(async (s) => {
      await prepare(s);
      const { service, state } = stopping(s, k);
      await untilStoppedOrDone(flow(service, s), state);
      await holds(s, texts);
    });
  }
}

Deno.test("BR-96: a save over a draft, stopped after any writing step, keeps a draft", () =>
  everyStop(
    async (s) => assert((await s.service.save("guide.adoc", s.base, CHANGED)).ok),
    async (service) => service.save("guide.adoc", await revisionOf(enc(CHANGED)), NEWER),
    [CHANGED, NEWER],
  ));

Deno.test("BR-97, BR-120: a publish stopped after any writing step locks nobody out", () =>
  everyStop(
    async (s) => assert((await s.service.save("guide.adoc", s.base, CHANGED)).ok),
    (service) => service.publish({ message: "W", paths: ["guide.adoc"] }),
    [CHANGED],
  ));

Deno.test("BR-55: a first save stopped after any writing step leaves the file clean or a draft", () =>
  everyStop(
    () => Promise.resolve(),
    async (service) => service.save("guide.adoc", await revisionOf(enc(GUIDE)), CHANGED),
    [GUIDE, CHANGED],
  ));
