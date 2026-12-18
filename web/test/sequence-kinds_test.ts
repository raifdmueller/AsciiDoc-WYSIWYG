// #49, ADR-010, QS-14: the block-kind registry of the final sequence. Every kind says which field
// holds its key and what it becomes when keys turn into block ids; the Session names no kind.
// Reads: web/src/**
import { assertEquals } from "@std/assert";
import type { FinalSequence } from "../src/model/document.ts";
import {
  inBlockIds,
  keyOf,
  SEQUENCE_KINDS,
  withParagraphRuns,
} from "../src/model/sequence-kinds.ts";
import { textRuns } from "./runs.ts";

const runs = textRuns("Text.");
const SHOWN: FinalSequence = [
  { fixed: 10 },
  { paragraph: 11, runs },
  { heading: 12, level: 1, runs },
  { item: 13, list: "bulleted", level: 1, runs },
  { separator: 14 },
  { paragraph: null, runs },
];

Deno.test("#49: the key of every sequence kind", () => {
  assertEquals(SHOWN.map(keyOf), [10, 11, 12, 13, 14, null]);
});

Deno.test("#49, ADR-007: editor keys become block ids, kind by kind", () => {
  const origins = new Map([[10, 0], [11, 1], [12, 2], [13, 3]]);
  assertEquals(inBlockIds(SHOWN, origins), [
    { fixed: 0 },
    { paragraph: 1, runs },
    { heading: 2, level: 1, runs },
    { item: 3, list: "bulleted", level: 1, runs },
    { separator: null },
    { paragraph: null, runs },
  ]);
});

Deno.test("#49, BR-25: a saved separator is a hidden block of the base", () => {
  assertEquals(inBlockIds([{ separator: 14 }], new Map([[14, 4]])), [{ fixed: 4 }]);
});

Deno.test("#49, BR-17: a fixed block without a block id breaks the sequence", () => {
  assertEquals(inBlockIds([{ fixed: 10 }], new Map()), [{ fixed: -1 }]);
});

Deno.test("#49: paragraph edits replace the runs of the first paragraph of their key", () => {
  const other = textRuns("Other.");
  const sequence: FinalSequence = [{ paragraph: 1, runs }, { paragraph: 1, runs }, {
    heading: 2,
    level: 1,
    runs,
  }];
  assertEquals(withParagraphRuns(sequence, new Map([[1, other], [2, other]])), [
    { paragraph: 1, runs: other },
    { paragraph: 1, runs },
    { heading: 2, level: 1, runs },
  ]);
});

Deno.test("#49, QS-14: the Session names no sequence kind", async () => {
  const session = await Deno.readTextFile(new URL("../src/session.ts", import.meta.url));
  const named = SEQUENCE_KINDS.filter((kind) =>
    new RegExp(`["']${kind}["']\\s+in\\b|[{,]\\s*${kind}\\s*:`).test(session)
  );
  assertEquals(named, []);
});

Deno.test("ADR-011: only the table module imports prosemirror-tables", async () => {
  const importers: string[] = [];
  const walk = async (dir: URL, prefix: string) => {
    for await (const entry of Deno.readDir(dir)) {
      if (entry.isDirectory) await walk(new URL(`${entry.name}/`, dir), `${prefix}${entry.name}/`);
      if (!entry.isFile || !entry.name.endsWith(".ts")) continue;
      const text = await Deno.readTextFile(new URL(entry.name, dir));
      if (/from\s+["']prosemirror-tables["']/.test(text)) importers.push(prefix + entry.name);
    }
  };
  await walk(new URL("../src/", import.meta.url), "");
  assertEquals(importers, ["tables.ts"]);
});
