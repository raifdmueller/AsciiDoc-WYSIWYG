// Test helpers: plain text as runs (ADR-008).
import type { Run } from "../src/model/inline.ts";
import type { ViewBlock } from "../src/view-model.ts";

export const textRuns = (text: string): Run[] => text === "" ? [] : [{ text, marks: {} }];

export const textEdits = (entries: [number, string][]): Map<number, Run[]> =>
  new Map(entries.map(([id, text]) => [id, textRuns(text)]));

export const para = (id: number, text: string): ViewBlock => ({
  type: "paragraph",
  id,
  runs: textRuns(text),
});
