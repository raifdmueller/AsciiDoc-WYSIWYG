// #56: the in-browser DocumentStore of the demo behaves like the backend for the Session.
import { assertEquals } from "@std/assert";
import { DemoStore } from "../src/demo/demo-store.ts";
import { SAMPLE_PICTURES, SAMPLE_PROJECT } from "../src/demo/sample.ts";
import { classify } from "../src/model/classifier.ts";
import { sha256Revision } from "../src/model/merge.ts";
import { Session } from "../src/session.ts";
import { MemoryUnsavedChanges } from "./memory-unsaved-changes.ts";
import { textEdits } from "./runs.ts";
import { disagreements } from "./oracle.ts";
import Asciidoctor from "@asciidoctor/core";

const files = { "index.adoc": "= Demo\n\nFirst.\n\nLast.\n", "guides/tips.adoc": "Tips.\n" };

Deno.test("#56: the demo store lists, loads and saves its sample project", async () => {
  const store = new DemoStore(files);
  assertEquals(await store.connect(), { ok: true, projectName: "demo", mode: "wiki" });
  assertEquals(await store.list(), {
    ok: true,
    paths: ["guides/tips.adoc", "index.adoc"],
    truncated: false,
  });
  const loaded = await store.load("index.adoc");
  assertEquals(loaded.ok && loaded.document.revision, await sha256Revision(files["index.adoc"]));
  assertEquals((await store.load("missing.adoc")).ok, false);
  const base = loaded.ok ? loaded.document.revision : "";
  const saved = await store.save("index.adoc", base, "= Demo\n\nChanged.\n\nLast.\n");
  assertEquals(saved, {
    ok: true,
    revision: await sha256Revision("= Demo\n\nChanged.\n\nLast.\n"),
  });
  assertEquals(await store.save("missing.adoc", base, "x"), { ok: false, reason: "not-found" });
});

Deno.test("#56: a save against an older revision is a conflict that carries the latest version", async () => {
  const store = new DemoStore(files);
  const base = await sha256Revision(files["index.adoc"]);
  const latest = await store.changeAsColleague("index.adoc");
  assertEquals(latest, true);
  const loaded = await store.load("index.adoc");
  const content = loaded.ok ? loaded.document.content : "";
  assertEquals(content.startsWith(files["index.adoc"]), true);
  assertEquals(await store.save("index.adoc", base, "= Demo\n\nMine.\n\nLast.\n"), {
    ok: false,
    reason: "conflict",
    latest: { content, revision: await sha256Revision(content) },
  });
  assertEquals(await store.changeAsColleague("missing.adoc"), false);
});

Deno.test("#56, SUC-08: the Session merges a change of a colleague in the demo", async () => {
  const store = new DemoStore(files);
  const session = new Session(store, undefined, new MemoryUnsavedChanges(), () => {});
  await session.start("demo", "index.adoc");
  session.edit(textEdits([[1, "First, edited."]]));
  await store.changeAsColleague("index.adoc");
  const outcome = await session.save();
  assertEquals(outcome?.ok && outcome.notice?.message, "M-14");
  const merged = await store.load("index.adoc");
  // The merged text is shown; the writer saves it (OQ-R1-2).
  assertEquals(session.isDirty, true);
  assertEquals(merged.ok && merged.document.content.includes("First, edited."), false);
});

Deno.test("#56: in the sample project only the quote is read-only", () => {
  const kinds = (text: string) => classify(text).map((b) => b.kind);
  const index = kinds(SAMPLE_PROJECT["index.adoc"]);
  assertEquals(index.filter((k) => k === "unsupported").length, 1);
  assertEquals(index.filter((k) => k === "code").length, 1);
  assertEquals(index.filter((k) => k === "item").length, 4);
  assertEquals(kinds(SAMPLE_PROJECT["guides/writing-tips.adoc"]).includes("unsupported"), false);
  // #112: no paragraph of the start page is read-only because of a character it holds (VR-17).
  const unreadable = classify(SAMPLE_PROJECT["index.adoc"]).filter((b) =>
    "content" in b && b.content === null
  );
  assertEquals(unreadable, []);
});

Deno.test("demo: the feature tour shows every kind of block, and Asciidoctor agrees", () => {
  const tour = SAMPLE_PROJECT["features.adoc"];
  const kinds = new Set(classify(tour).map((b) => b.kind));
  for (
    const kind of ["header", "heading", "paragraph", "item", "admonition", "fence", "code", "table"]
  ) {
    assertEquals(kinds.has(kind as never), true, kind);
  }
  // A table with a locked cell (BR-35).
  const cells = classify(tour).flatMap((b) => b.kind === "table" ? b.rows.flat() : []);
  assertEquals(cells.some((c) => c.content === null), true);
  // What the editor cannot edit yet is shown read-only, and comments are hidden.
  assertEquals(kinds.has("unsupported"), true);
  assertEquals(kinds.has("hidden"), true);
  assertEquals(disagreements(tour), []);
  const asciidoctor = Asciidoctor();
  const logger = asciidoctor.MemoryLogger.create();
  asciidoctor.LoggerManager.setLogger(logger);
  asciidoctor.convert(tour, { safe: "safe" });
  assertEquals(logger.getMessages().map((m) => m.getText()), []);
});

Deno.test("SUC-11: the demo store refuses duplicate and non-image new files", async () => {
  const store = new DemoStore({ "a.adoc": "A.\n" });
  const base = await sha256Revision("A.\n");
  const png = new Uint8Array([1]);
  assertEquals(
    await store.save("a.adoc", base, "B.\n", [
      { path: "img/x.png", bytes: png },
      { path: "img/X.png", bytes: png },
    ]),
    { ok: false, reason: "invalid-file", file: "duplicate" },
  );
  assertEquals(await store.save("a.adoc", base, "B.\n", [{ path: "img/x.exe", bytes: png }]), {
    ok: false,
    reason: "invalid-file",
    path: "img/x.exe",
    file: "name",
  });
  assertEquals(await store.checkNewFile("img/x.exe"), "invalid");
  assertEquals((await store.load("a.adoc")).ok && (await store.listImages()), {
    ok: true,
    paths: [],
    truncated: false,
  });
});

Deno.test("#112: the tutorial has ten steps, all of it is editable, and its picture exists", () => {
  const tutorial = SAMPLE_PROJECT["getting-started.adoc"];
  const blocks = classify(tutorial);
  const steps = blocks.flatMap((b) =>
    b.kind === "heading" && b.level === 1 && /^Step \d+:/.test(b.text) ? [b.text] : []
  );
  assertEquals(steps.length, 10);
  steps.forEach((s, i) => assertEquals(s.startsWith(`Step ${i + 1}:`), true, s));
  assertEquals(blocks.filter((b) => b.kind === "unsupported" || b.kind === "hidden"), []);
  // Every paragraph, item and heading can be formatted, not only typed into (VR-14).
  assertEquals(blocks.filter((b) => "content" in b && b.content === null), []);
  assertEquals(disagreements(tutorial), []);
  const pictures = [...tutorial.matchAll(/^image::([^[]+)\[/gm)].map((m) => m[1]);
  assertEquals(pictures, ["images/flower.svg"]);
  assertEquals(pictures.every((p) => p in SAMPLE_PICTURES), true);
  const asciidoctor = Asciidoctor();
  const logger = asciidoctor.MemoryLogger.create();
  asciidoctor.LoggerManager.setLogger(logger);
  asciidoctor.convert(tutorial, { safe: "safe" });
  assertEquals(logger.getMessages().map((m) => m.getText()), []);
});

Deno.test("#112: the demo names the tutorial on its start page", () => {
  assertEquals(SAMPLE_PROJECT["index.adoc"].includes('"Getting started"'), true);
});
