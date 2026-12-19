/**
 * BR-43, ADR-014: the mode a backend serves a project in, fixed at start. A domain value that the
 * browser and the backend both use; the DTO module `api.ts` refers to it.
 */
export const MODES = ["wiki", "git"] as const;

export type Mode = typeof MODES[number];

export function isMode(value: string): value is Mode {
  return (MODES as readonly string[]).includes(value);
}
