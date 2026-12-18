/**
 * Self-check (SUC-07, BR-19, REQ-075): the written source must read back exactly as the editor
 * shows the document: the same blocks in the same order, the same text and marks in every editable
 * paragraph, and every other block byte for byte. Emptied paragraphs are gone (BR-09, BR-18).
 */
import type {
  Block,
  FenceItem,
  ImageItem,
  ListKind,
  Reader,
  RegionItem,
  TableItem,
} from "./document.ts";
import { metadataLines } from "./headings.ts";
import { P } from "./patterns.ts";
import { type Inline, type Run, toUnits, unitKey } from "./inline.ts";
import type { Plan, SourceWriter } from "./serializer.ts";

/** The blocks of the written source if it reads back as shown; null if not. */
export function readBack(
  reader: Reader,
  base: string,
  blocks: readonly Block[],
  edits: ReadonlyMap<number, readonly Run[]>,
  written: string,
): Block[] | null {
  const expected: string[] = [];
  blocks.forEach((b, id) => {
    const runs = edits.get(id);
    if (b.kind === "paragraph" && b.content !== null) {
      const units = runs === undefined ? b.content.units.map((u) => u.runs) : toUnits(runs);
      if (runs === undefined || units.length > 0) {
        expected.push(`paragraph:${JSON.stringify(units.map(unitKey))}`);
      }
      return;
    }
    expected.push(blockShape(b, base));
  });
  const reread = reader.read(written);
  const actual = reread.map((b) => blockShape(b, written));
  const same = actual.length === expected.length && actual.every((a, i) => a === expected[i]);
  return same ? reread : null;
}

/**
 * SUC-07: the blocks to read so that blocks `from` to `to` see the context they have in the whole
 * document: one more block before them, and before that over hidden blocks, because a paragraph
 * after an empty description list term stays read-only across comments (C-08). A list item needs
 * the items before it in its list and the list's own context, because C-10 wants the first item at
 * level 1 and its marker on every level-1 item. Every start of a simple list is simple, so no block
 * needs the blocks after it; region-read_test.ts proves this on the corpus.
 */
export function contextBounds(
  blocks: readonly Block[],
  from: number,
  to: number,
): [number, number] {
  const item = (i: number) => blocks[i].kind === "item";
  const before = (i: number) => {
    let j = Math.max(0, i - 1);
    while (j > 0 && blocks[j].kind === "hidden") j--;
    return j;
  };
  let first = before(from);
  if (item(first)) {
    while (first > 0 && item(first - 1)) first--;
    first = before(first);
  }
  return [first, to];
}

/**
 * REQ-082: the regions of `next` that differ from `previous`. A region is known by its two anchors;
 * it is unchanged if it holds the same paragraphs and headings with the same runs. A new pair of
 * anchors counts as changed, and so does the region before a heading, item, admonition or fence
 * anchor that changed.
 */
export function changedRegions(previous: Plan, next: Plan): number[] {
  // Anchors rise, so the regions of both plans are ordered by their closing anchor: one pass finds
  // the region of `previous` between the same two anchors, without a map (REQ-082).
  const start = (p: Plan, k: number) => k === 0 ? -1 : p.anchors[k - 1];
  const end = (p: Plan, k: number) => k < p.anchors.length ? p.anchors[k] : Infinity;
  const changed: number[] = [];
  let i = 0;
  next.regions.forEach((items, k) => {
    const to = end(next, k);
    while (i < previous.regions.length && end(previous, i) < to) i++;
    const old = i < previous.regions.length && end(previous, i) === to &&
        start(previous, i) === start(next, k)
      ? previous.regions[i]
      : undefined;
    const same = old !== undefined && old.length === items.length &&
      old.every((o, j) =>
        sameItem(o, items[j]) &&
        ("fence" in o
          ? previous.delimiters.get(o) === next.delimiters.get(items[j] as FenceItem)
          : true)
      );
    const heading = k < next.anchors.length ? next.headings.get(next.anchors[k]) : undefined;
    const was = heading === undefined ? undefined : previous.headings.get(next.anchors[k]);
    const anchor = next.anchors[k];
    const headingChanged = heading !== undefined &&
      (was === undefined || was.runs !== heading.runs || was.level !== heading.level ||
        previous.keep.has(anchor) !== next.keep.has(anchor));
    const item = next.items.get(anchor);
    const before = previous.items.get(anchor);
    const itemChanged = item !== undefined &&
      (before === undefined || before.runs !== item.runs || before.level !== item.level ||
        before.list !== item.list || previous.markers.get(before) !== next.markers.get(item));
    const admonition = next.admonitions.get(anchor);
    const had = previous.admonitions.get(anchor);
    const admonitionChanged = admonition !== undefined &&
      (had === undefined || had.runs !== admonition.runs || had.label !== admonition.label);
    // BR-34: a fence of the base that changed its kind or its delimiter.
    const fence = next.fences.get(anchor);
    const kept = previous.fences.get(anchor);
    const fenceChanged = fence !== undefined &&
      (kept === undefined || kept.box !== fence.box || kept.label !== fence.label ||
        previous.delimiters.get(kept) !== next.delimiters.get(fence));
    // BR-40: a code block of the base with other text or another language.
    const code = next.codes.get(anchor);
    const wasCode = previous.codes.get(anchor);
    const codeChanged = code !== undefined &&
      (wasCode === undefined || wasCode.text !== code.text || wasCode.language !== code.language);
    // BR-39: an image of the base with another description or title.
    const image = next.images.get(anchor);
    const wasImage = previous.images.get(anchor);
    const imageChanged = image !== undefined &&
      (wasImage === undefined || !sameImage(wasImage, image));
    // BR-36: a table of the base with other cells.
    const table = next.tables.get(anchor);
    const tableChanged = table !== undefined && !sameTable(previous.tables.get(anchor), table);
    if (
      !same || headingChanged || itemChanged || admonitionChanged || fenceChanged || codeChanged ||
      tableChanged || imageChanged
    ) {
      changed.push(k);
    }
  });
  return changed;
}

/** The same rows and cells, each cell with the same runs object (the editor keeps them). */
function sameTable(a: TableItem | undefined, b: TableItem): boolean {
  return a !== undefined && a.rows.length === b.rows.length &&
    a.rows.every((r, i) => {
      const other = b.rows[i];
      return r.row === other.row && r.cells.length === other.cells.length &&
        r.cells.every((c, j) => c.col === other.cells[j].col && c.runs === other.cells[j].runs);
    });
}

/** The same block image: target, description and title. */
function sameImage(a: ImageItem, b: ImageItem): boolean {
  return a.image === b.image && a.target === b.target && a.description === b.description &&
    a.title === b.title;
}

function sameItem(a: RegionItem, b: RegionItem): boolean {
  if ("separator" in a) return "separator" in b;
  if ("image" in a || "image" in b) return "image" in a && "image" in b && sameImage(a, b);
  if ("table" in a || "table" in b) return "table" in a && "table" in b && sameTable(a, b);
  if ("code" in a || "code" in b) {
    return "code" in a && "code" in b && a.text === b.text && a.language === b.language;
  }
  if ("fence" in a || "fence" in b) {
    return "fence" in a && "fence" in b && a.side === b.side && a.box === b.box &&
      a.label === b.label;
  }
  if ("separator" in b || a.runs !== b.runs) return false;
  if ("paragraph" in a) return "paragraph" in b && a.paragraph === b.paragraph;
  if ("heading" in a) return "heading" in b && a.heading === b.heading && a.level === b.level;
  if ("admonition" in a) {
    return "admonition" in b && a.admonition === b.admonition && a.label === b.label;
  }
  return "item" in b && a.item === b.item && a.level === b.level && a.list === b.list;
}

/**
 * SUC-07 while editing (REQ-075, REQ-082): reads back each changed region (`changed`: region
 * indices of `plan`) with its two anchors, and on both sides over hidden anchors up to the next
 * shown one (see `windows`). The base window and the written window are read alike, so
 * only differences the edit causes count. If the base window does not read as the same blocks, the
 * window cannot be trusted and the whole document is read back.
 */
export function readsBackAround(
  reader: Reader,
  base: string,
  blocks: readonly Block[],
  writer: SourceWriter,
  plan: Plan,
  changed: Iterable<number>,
): boolean {
  const regions = [...changed].sort((a, b) => a - b);
  // REQ-132: whether a read-only item stays in its list depends on blocks before any window.
  if (regions.some((k) => movesListItem(blocks, base, plan, k))) {
    return readsBackWhole(reader, base, blocks, writer, plan);
  }
  for (const [first, last] of windows(blocks, plan, regions)) {
    const from = first === -1 ? 0 : blocks[plan.anchors[first]].range.startLine;
    const to = last === plan.anchors.length
      ? writer.lineCount - 1
      : blocks[plan.anchors[last]].range.endLine;
    const firstBlock = first === -1 ? 0 : plan.anchors[first];
    const lastBlock = last === plan.anchors.length ? blocks.length - 1 : plan.anchors[last];
    const before = writer.baseText(from, to);
    const after = writer.window(plan, first, last);
    if (after === null) return false;
    const context = reader.contextAt(base, blocks, firstBlock);
    const baseRead = reader.read(before, context);
    if (baseRead.length !== lastBlock - firstBlock + 1) {
      return readsBackWhole(reader, base, blocks, writer, plan);
    }
    const expected = expectedShapes(
      plan,
      first,
      last,
      (id) => blockShape(baseRead[id - firstBlock], before),
      writer,
    );
    const actual = reader.read(after, context).map((b) => blockShape(b, after));
    if (!same(actual, expected)) return false;
  }
  return true;
}

/** SUC-07 before a save: the whole written document reads back as the editor shows it. */
export function readsBackWhole(
  reader: Reader,
  base: string,
  blocks: readonly Block[],
  writer: SourceWriter,
  plan: Plan,
): boolean {
  const written = writer.writePlan(plan);
  if (written === null) return false;
  // REQ-132: a read-only item keeps its place in its list; a block between would start a new one.
  const continued = listContinuations(blocks, base);
  const expected = expectedShapes(
    plan,
    -1,
    plan.anchors.length,
    (id) => blockShape(blocks[id], base) + (continued.has(id) ? IN_LIST : ""),
    writer,
  );
  const reread = reader.read(written);
  const continues = listContinuations(reread, written);
  return same(
    reread.map((b, i) => blockShape(b, written) + (continues.has(i) ? IN_LIST : "")),
    expected,
  );
}

/**
 * REQ-132: whether region `k` gains or loses blocks right before a read-only list item (over hidden
 * anchors); typing in its blocks keeps their number and cannot move the item into another list.
 */
function movesListItem(blocks: readonly Block[], base: string, plan: Plan, k: number): boolean {
  const n = plan.anchors.length;
  const anchor = (j: number) => j < 0 ? -1 : j >= n ? blocks.length : plan.anchors[j];
  if (plan.regions[k].length === anchor(k) - anchor(k - 1) - 1) return false;
  let next = k;
  while (next < n && blocks[plan.anchors[next]].kind === "hidden") next++;
  if (next >= n) return false;
  const item = blocks[plan.anchors[next]];
  return item.kind === "unsupported" && isListItem(item, base);
}

/** REQ-132: the mark of a read-only item that continues the list before it. */
const IN_LIST = "\0in-list";

/** Whether a block is a list item: editable, or read-only with an item line first. */
function isListItem(b: Block, source: string): boolean {
  if (b.kind === "item") return true;
  if (b.kind !== "unsupported") return false;
  const start = source.slice(b.range.start, b.range.end).split("\n", 1)[0];
  return P.LIST.test(start);
}

/**
 * REQ-132: the read-only items that Asciidoctor reads as part of the list before them: the
 * blocks before them reach back to an item through blocks that touch the block before them, hidden
 * ones included; a blank line ends the list.
 */
function listContinuations(blocks: readonly Block[], source: string): Set<number> {
  const continued = new Set<number>();
  blocks.forEach((b, i) => {
    if (b.kind !== "unsupported" || !isListItem(b, source)) return;
    for (let j = i - 1; j >= 0; j--) {
      const before = blocks[j];
      if (isListItem(before, source)) {
        continued.add(i);
        return;
      }
      const attached = j > 0 && before.range.startLine === blocks[j - 1].range.endLine + 1;
      if (!attached) return;
    }
  });
  return continued;
}

/**
 * Anchors as `anchorShape` gives them, heading anchors as the editor shows them, and between them
 * each region's non-empty paragraphs and headings.
 */
function expectedShapes(
  plan: Plan,
  first: number,
  last: number,
  anchorShape: (id: number) => string,
  writer: SourceWriter,
): string[] {
  const expected: string[] = [];
  for (let k = first; k <= last; k++) {
    if (k > first) {
      for (const item of plan.regions[k]) {
        if ("separator" in item) {
          expected.push(SEPARATOR_SHAPE);
          continue;
        }
        if ("code" in item) {
          expected.push(`code:${writer.codeSource(null, item)}`);
          continue;
        }
        if ("table" in item) {
          expected.push(writtenTableShape(writer, null, item));
          continue;
        }
        if ("image" in item) {
          expected.push(`image:${writer.imageSource(null, item)}`);
          continue;
        }
        if ("fence" in item) {
          if (!plan.dropped.has(item)) {
            expected.push(`fence:${writer.fenceSource(null, item, plan.delimiters.get(item)!)}`);
          }
          continue;
        }
        const units = toUnits(item.runs).map(unitKey);
        if (units.length === 0) continue;
        expected.push(
          "heading" in item
            ? headingShape(item.level, [], units)
            : "item" in item
            ? itemShape(item.list, item.level, units)
            : "admonition" in item
            ? admonitionShape(item.label, units)
            : paragraphShape(units),
        );
      }
    }
    if (k < 0 || k >= plan.anchors.length || writer.isDropped(plan, plan.anchors[k])) continue;
    const id = plan.anchors[k];
    // BR-34: a fence as written, also after a kind change.
    const fence = plan.fences.get(id);
    if (fence !== undefined) {
      expected.push(`fence:${writer.fenceSource(id, fence, plan.delimiters.get(fence)!)}`);
      continue;
    }
    // BR-40: code as written.
    const code = plan.codes.get(id);
    if (code !== undefined) {
      expected.push(`code:${writer.codeSource(id, code)}`);
      continue;
    }
    // BR-39: an image as written.
    const image = plan.images.get(id);
    if (image !== undefined) {
      expected.push(`image:${writer.imageSource(id, image)}`);
      continue;
    }
    // BR-36: a table as written, with the cells the editor shows.
    const table = plan.tables.get(id);
    if (table !== undefined) {
      expected.push(writtenTableShape(writer, id, table));
      continue;
    }
    const heading = plan.headings.get(id);
    const item = plan.items.get(id);
    const admonition = plan.admonitions.get(id);
    expected.push(
      heading !== undefined
        ? headingShape(
          heading.level,
          writer.headingMetadata(id, heading.runs, plan.keep.has(id)),
          toUnits(heading.runs).map(unitKey),
        )
        : item !== undefined
        ? itemShape(item.list, item.level, toUnits(item.runs).map(unitKey))
        : admonition !== undefined
        ? admonitionShape(admonition.label, toUnits(admonition.runs).map(unitKey))
        : anchorShape(id),
    );
  }
  return expected;
}

const paragraphShape = (units: string[]) => `paragraph:${JSON.stringify(units)}`;

const unitKeys = (content: Inline) => content.units.map((u) => unitKey(u.runs));

/** BR-36: a table as written, with the cells the editor shows; `id` null for a new one. */
function writtenTableShape(writer: SourceWriter, id: number | null, table: TableItem): string {
  const cells = table.rows.map((r) =>
    r.cells.map((c) => c.runs === null ? null : toUnits(c.runs).map(unitKey))
  );
  return tableShape(writer.tableSource(id, table), writer.tableHeader(id), cells);
}

/**
 * C-12: a table as the writer sees it: its source, whether it has a header row, and per cell the
 * units of its text, or null for a locked cell, whose bytes the source holds.
 */
const tableShape = (source: string | null, header: boolean, cells: (string[] | null)[][]) =>
  `table:${header}:${JSON.stringify(cells)}:${source}`;

/** A list item as the writer sees it: list kind, level and units; the marker follows from them. */
const itemShape = (list: ListKind, level: number, units: string[]) =>
  `item:${list}:${level}:${JSON.stringify(units)}`;

/** C-15: an admonition paragraph as the writer sees it: label and units (BR-34). */
const admonitionShape = (label: string, units: string[]) =>
  `admonition:${label}:${JSON.stringify(units)}`;

/** BR-25: a separator line the editor added reads back as this hidden block. */
const SEPARATOR_SHAPE = "hidden://-";

/** A heading as the writer sees it: level, metadata lines and units (BR-18, BR-29). */
const headingShape = (level: number, metadata: readonly string[], units: string[]) =>
  `heading:${level}:${JSON.stringify(metadata)}:${JSON.stringify(units)}`;

function same(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/**
 * The anchor windows around the changed regions, merged where they overlap: region k lies between
 * anchors k - 1 and k. Anchor k - 1 is the region's context; the window starts before it over
 * hidden anchors, as `contextBounds` does for blocks. It ends after anchor k over hidden anchors at
 * the next shown one, because a change before a comment can change how the block after the comment
 * reads: a paragraph before `// note` and `= Title` turns the header into text.
 */
function windows(blocks: readonly Block[], plan: Plan, changed: number[]): [number, number][] {
  const out: [number, number][] = [];
  const n = plan.anchors.length;
  const hidden = (k: number) => blocks[plan.anchors[k]].kind === "hidden";
  // C-10: a list read from a nested item is not simple; the window starts at a level-1 item.
  const nested = (k: number) => (plan.items.get(plan.anchors[k])?.level ?? 1) > 1;
  for (const k of changed) {
    let [first, last] = [k - 1, k];
    // Each widening can reach anchors that need the other one again.
    for (;;) {
      while (first >= 0 && (hidden(first) || nested(first))) first--;
      // A change before hidden blocks can change how the next shown block reads (the header).
      while (last < n && hidden(last)) last++;
      const [wider, further] = wholeBoxes(blocks, plan, first, last);
      if (wider === first && further === last) break;
      [first, last] = [wider, further];
    }
    while (out.length > 0 && first <= out[out.length - 1][1]) {
      const prev = out.pop()!;
      first = Math.min(first, prev[0]);
      last = Math.max(last, prev[1]);
    }
    out.push([first, last]);
  }
  return out;
}

/**
 * C-11: the window from anchor `first` to anchor `last`, grown until it holds every box it touches
 * as a whole, in the base and as written: a box reads as a box only with both its fences.
 */
function wholeBoxes(
  blocks: readonly Block[],
  plan: Plan,
  first: number,
  last: number,
): [number, number] {
  const n = plan.anchors.length;
  const baseFences = () => {
    const from = first === -1 ? 0 : plan.anchors[first];
    const to = last === n ? blocks.length - 1 : plan.anchors[last];
    return blocks.slice(from, to + 1).flatMap((b) => b.kind === "fence" ? [b.side] : []);
  };
  while (
    (first > -1 || last < n) &&
    !(balanced(writtenFences(plan, first, last)) && balanced(baseFences()))
  ) {
    first = Math.max(first - 1, -1);
    last = Math.min(last + 1, n);
  }
  return [first, last];
}

/** The sides of the fences from anchor `first` to anchor `last`, in written order. */
function writtenFences(plan: Plan, first: number, last: number): ("open" | "close")[] {
  const sides: ("open" | "close")[] = [];
  for (let a = first; a <= last; a++) {
    if (a > first) {
      for (const item of plan.regions[a]) if ("fence" in item) sides.push(item.side);
    }
    const fence = a >= 0 && a < plan.anchors.length ? plan.fences.get(plan.anchors[a]) : undefined;
    if (fence !== undefined) sides.push(fence.side);
  }
  return sides;
}

/** Every fence has its partner: the opening ones before their closing ones. */
function balanced(sides: readonly ("open" | "close")[]): boolean {
  let depth = 0;
  for (const side of sides) {
    depth += side === "open" ? 1 : -1;
    if (depth < 0) return false;
  }
  return depth === 0;
}

/**
 * What the writer sees of a block: an editable paragraph's units; a one-line heading's level,
 * metadata and units; else kind and source bytes.
 */
export function blockShape(b: Block, source: string): string {
  if (b.kind === "table") {
    const cells = b.rows.map((r) => r.map((c) => c.content === null ? null : unitKeys(c.content)));
    return tableShape(source.slice(b.range.start, b.range.end), b.header, cells);
  }
  if (b.kind === "paragraph" && b.content !== null) {
    return paragraphShape(b.content.units.map((u) => unitKey(u.runs)));
  }
  if (b.kind === "heading" && b.atx && b.content !== null) {
    const units = b.content.units.map((u) => unitKey(u.runs));
    return headingShape(b.level, metadataLines(source, b), units);
  }
  if (b.kind === "item") {
    return itemShape(
      b.list,
      b.level,
      b.content.units.map((u) => unitKey(u.runs)),
    );
  }
  if (b.kind === "admonition") {
    return admonitionShape(b.label, b.content.units.map((u) => unitKey(u.runs)));
  }
  return shape(b, source);
}

/** A block that is not editable text: its kind and its source bytes. */
function shape(b: Block, source: string): string {
  const kind = b.kind === "paragraph" ? "readonly-paragraph" : b.kind;
  return `${kind}:${source.slice(b.range.start, b.range.end)}`;
}
