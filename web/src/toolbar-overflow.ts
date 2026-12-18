/**
 * REQ-138: the toolbar stays one row. Groups that do not fit move into the More menu, last group
 * first (priority+). No DOM: editor-app.ts measures the widths and moves the groups.
 */

/**
 * How many groups, counted from the start, stay in the row. All of them if they fit without More;
 * otherwise the most that fit next to More.
 */
export function fittingGroups(
  widths: readonly number[],
  available: number,
  moreWidth: number,
  gap: number,
): number {
  const rowWidth = (count: number) =>
    widths.slice(0, count).reduce((sum, width) => sum + width, 0) + gap * Math.max(count - 1, 0);
  if (rowWidth(widths.length) <= available) return widths.length;
  let count = widths.length - 1;
  while (count > 0 && rowWidth(count) + gap + moreWidth > available) count--;
  return count;
}
