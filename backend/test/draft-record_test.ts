// VR-27, BR-45, BR-55, SUC-13: the draft record is parsed, written and reconciled without I/O.
import { assertEquals } from "@std/assert";
import {
  type DraftEntry,
  foundLine,
  isBranchName,
  MAX_RECORD_ENTRIES,
  parseRecord,
  reconcile,
  stateOf,
  writeRecord,
} from "../src/domain/draft-record.ts";

const SHA = "a".repeat(64);
const COMMIT = "c".repeat(40);
const TIME = "2026-12-19T10:00:00.000Z";

const doc = (path: string, extra: Partial<DraftEntry> = {}): DraftEntry => ({
  kind: "document",
  path,
  sha256: SHA,
  branch: "main",
  time: TIME,
  pending: false,
  baseCommit: COMMIT,
  upstream: "origin/main",
  ...extra,
} as DraftEntry);

const picture = (path: string): DraftEntry => ({
  kind: "picture",
  path,
  sha256: SHA,
  branch: "main",
  time: TIME,
  pending: false,
});

const PREVIOUS = {
  sha256: "f".repeat(64),
  branch: "old",
  upstream: "origin/old",
  baseCommit: "b".repeat(40),
  time: "2026-12-18T10:00:00.000Z",
};

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

Deno.test("VR-27: a written record reads back to the same entries", () => {
  const entries = [
    doc("guide.adoc"),
    doc("docs/intro.adoc", { branch: null, upstream: null, pending: true }),
    doc("docs/next.adoc", { pending: true, previous: PREVIOUS }),
    picture("images/new.png"),
  ];
  assertEquals(parseRecord(writeRecord(entries)), { entries, problems: [] });
});

Deno.test("VR-27: a record that fails as a whole counts as no drafts", () => {
  const cases: [string, Uint8Array][] = [
    ["not JSON", new TextEncoder().encode("{")],
    ["no version", bytes({ entries: [] })],
    ["version 1", bytes({ version: 1, entries: [] })],
    ["entries not a list", bytes({ version: 2, entries: {} })],
    ["too many entries", bytes({ version: 2, entries: Array(MAX_RECORD_ENTRIES + 1).fill(0) })],
    ["larger than 1 MiB", new Uint8Array(1024 * 1024 + 1)],
    ["invalid UTF-8", new Uint8Array([0xff, 0xfe])],
  ];
  for (const [name, input] of cases) {
    const parsed = parseRecord(input);
    assertEquals(parsed.entries, [], name);
    assertEquals(parsed.problems.length, 1, name);
  }
});

Deno.test("VR-27: an entry that fails is ignored and named; the others stay", () => {
  const good = doc("guide.adoc");
  const bad: [string, unknown][] = [
    ["kind", { ...good, kind: "folder" }],
    ["path escapes", { ...good, path: "../outside.adoc" }],
    ["path into .git", { ...good, path: ".git/config.adoc" }],
    ["picture path", { ...picture("images/a.png"), path: "images/a.adoc" }],
    ["sha256 upper case", { ...good, sha256: "A".repeat(64) }],
    ["sha256 short", { ...good, sha256: "a".repeat(63) }],
    ["branch option", { ...good, branch: "-f" }],
    ["branch dots", { ...good, branch: "a..b" }],
    ["upstream without remote", { ...good, upstream: "main" }],
    ["baseCommit short", { ...good, baseCommit: "c".repeat(39) }],
    ["time", { ...good, time: "yesterday" }],
    ["pending", { ...good, pending: "no" }],
    ["previous on a confirmed entry", { ...good, previous: PREVIOUS }],
    ["previous sha256", { ...good, pending: true, previous: { ...PREVIOUS, sha256: "x" } }],
    ["previous baseCommit", { ...good, pending: true, previous: { ...PREVIOUS, baseCommit: "" } }],
    ["previous branch", { ...good, pending: true, previous: { ...PREVIOUS, branch: "-f" } }],
    ["previous upstream", { ...good, pending: true, previous: { ...PREVIOUS, upstream: "x" } }],
    ["previous time", { ...good, pending: true, previous: { ...PREVIOUS, time: "now" } }],
    ["previous not an object", { ...good, pending: true, previous: [] }],
    ["array", []],
    ["null", null],
  ];
  for (const [name, entry] of bad) {
    const parsed = parseRecord(bytes({ version: 2, entries: [entry, good] }));
    assertEquals(parsed.entries, [good], name);
    assertEquals(parsed.problems.length, 1, name);
  }
});

Deno.test("VR-27: two entries for one path by the comparison key keep only the first", () => {
  const first = doc("Guide.adoc");
  const parsed = parseRecord(bytes({ version: 2, entries: [first, doc("guide.adoc")] }));
  assertEquals(parsed.entries, [first]);
  assertEquals(parsed.problems, ["path recorded twice: guide.adoc"]);
});

Deno.test("VR-27: parsing never throws and never returns an invalid entry, whatever the bytes", () => {
  const good = writeRecord([doc("guide.adoc"), picture("images/a.png")]);
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  for (let run = 0; run < 2000; run++) {
    const mutated = good.slice();
    for (let i = 0; i < 1 + run % 8; i++) {
      mutated[Math.floor(random() * mutated.length)] = Math.floor(random() * 256);
    }
    const parsed = parseRecord(mutated);
    // What survives must read back unchanged: only valid entries pass.
    assertEquals(parseRecord(writeRecord(parsed.entries)).entries, parsed.entries);
  }
});

Deno.test("VR-27: branch names follow git check-ref-format --branch", () => {
  for (const ok of ["main", "feature/x", "asciidoc-editor/2026-12-19-guide", "v1.2"]) {
    assertEquals(isBranchName(ok), true, ok);
  }
  for (
    const bad of ["", "-x", "a b", "a..b", "a@{1}", "/a", "a/", "a.", ".a", "a/.b", "a.lock", "a~1"]
  ) {
    assertEquals(isBranchName(bad), false, bad);
  }
});

Deno.test("BR-55: a pending entry is confirmed when its file has its bytes, dropped otherwise", () => {
  const confirmed = doc("a.adoc", { pending: true });
  const lost = doc("b.adoc", { pending: true });
  const gone = picture("images/c.png");
  const kept = doc("d.adoc", { sha256: "d".repeat(64) });
  const hashes: Record<string, string | null> = {
    "a.adoc": SHA,
    "b.adoc": "b".repeat(64),
    "images/c.png": null,
    "d.adoc": "e".repeat(64),
  };
  const result = reconcile([confirmed, lost, { ...gone, pending: true }, kept], (p) => hashes[p]);
  assertEquals(result, { entries: [{ ...confirmed, pending: false }, kept], changed: true });
  assertEquals(reconcile([kept], (p) => hashes[p]), { entries: [kept], changed: false });
});

Deno.test("BR-96: a pending entry whose file lacks its bytes puts back the entry it replaced", () => {
  const replacing = doc("a.adoc", { pending: true, previous: PREVIOUS });
  const back = doc("a.adoc", { ...PREVIOUS });
  // Whatever the file holds, unless it has the new bytes: the earlier draft, other bytes, no file.
  for (const hash of [PREVIOUS.sha256, "e".repeat(64), null]) {
    assertEquals(reconcile([replacing], () => hash), { entries: [back], changed: true }, `${hash}`);
  }
  const done = reconcile([replacing], () => SHA).entries;
  assertEquals(done, [doc("a.adoc")]);
  assertEquals("previous" in done[0], false);
});

Deno.test("BR-45: a file is the editor's draft only while its bytes match the entry", () => {
  const entry = doc("guide.adoc");
  assertEquals(stateOf(entry, SHA), "saved");
  assertEquals(stateOf(entry, "f".repeat(64)), "changed-outside");
  assertEquals(stateOf(entry, null), "missing");
});

Deno.test("D-R3-12, SUC-01-R3: the start line counts the entries and names at most 10 paths", () => {
  assertEquals(foundLine("linked"), "draft record: is a link; not read");
  assertEquals(foundLine({ entries: [], problems: [] }), "Found 0 draft entries");
  assertEquals(
    foundLine({ entries: [doc("guide.adoc")], problems: [] }),
    "Found 1 draft entry: guide.adoc",
  );
  for (const n of [2, 10, 11, 25]) {
    const entries = Array.from(
      { length: n },
      (_, i) => i === 1 ? picture(`p${i}.png`) : doc(`d${i}.adoc`),
    );
    const line = foundLine({ entries, problems: [] });
    const named = line.split(": ")[1].replace(/ and \d+ more$/, "").split(", ");
    assertEquals(line.startsWith(`Found ${n} draft entries: `), true, line);
    assertEquals(named.length, Math.min(n, 10));
    assertEquals(line.endsWith(` and ${n - 10} more`), n > 10, line);
  }
});
