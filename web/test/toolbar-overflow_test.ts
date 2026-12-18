// REQ-138: which toolbar groups stay in the row and which move into the More menu.
import { assertEquals } from "@std/assert";
import { fittingGroups } from "../src/toolbar-overflow.ts";

const GAP = 4;
const MORE = 30;

Deno.test("REQ-138: all groups stay in the row when they fit, without More", () => {
  // 100 + 4 + 100 + 4 + 100 = 308
  assertEquals(fittingGroups([100, 100, 100], 308, MORE, GAP), 3);
});

Deno.test("REQ-138: the groups that do not fit leave from the end, More takes their place", () => {
  // Two groups and More: 100 + 4 + 100 + 4 + 30 = 238.
  assertEquals(fittingGroups([100, 100, 100], 307, MORE, GAP), 2);
  assertEquals(fittingGroups([100, 100, 100], 238, MORE, GAP), 2);
  assertEquals(fittingGroups([100, 100, 100], 237, MORE, GAP), 1);
});

Deno.test("REQ-138: a group never stays in the row when it pushes More out", () => {
  // The first group fits alone (100) but not next to More (134).
  assertEquals(fittingGroups([100, 10], 105, MORE, GAP), 0);
});

Deno.test("REQ-138: a narrow group after a wide one does not jump the queue", () => {
  // Group 3 would fit next to group 1, but the order of the row stays.
  assertEquals(fittingGroups([100, 200, 10], 200, MORE, GAP), 1);
});

Deno.test("REQ-138: no groups, nothing to place", () => {
  assertEquals(fittingGroups([], 0, MORE, GAP), 0);
});
