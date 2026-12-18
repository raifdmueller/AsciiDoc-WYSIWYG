/**
 * BR-39, REQ-104: the lines of a block image. A kept image keeps its bytes; a changed description
 * rewrites only its value in the attribute list (VR-21), a changed title only its title line. A
 * new title line goes directly above the macro, below ID and role lines; an emptied title removes
 * its line. A new image is `image::target[description]`.
 */
import type { Block, ImageItem } from "./document.ts";
import { descriptionProblem, parseImageAttributes, withDescription } from "./image-macro.ts";
import { plainText } from "./inline.ts";
import { P } from "./patterns.ts";
import type { Line } from "./written-lines.ts";

type ImageBlock = Extract<Block, { kind: "image" }>;

/**
 * M-33: whether `title` cannot be a block title: it must read back as the same plain text, start
 * with no space and no dot, and hold no line break.
 */
export function titleProblem(title: string): boolean {
  return title !== title.trim() || title.startsWith(".") || /[\r\n]/.test(title) ||
    plainText(title) !== title;
}

/** A title of an item: an empty one is none. */
function titleOf(item: ImageItem): string | null {
  return item.title === null || item.title === "" ? null : item.title;
}

/**
 * BR-39: the lines of an image of the base (`lines`: its source lines, from its first metadata
 * line to its macro) as `item`; null if the target changed or a value cannot be written (M-33).
 */
export function keptImageLines(
  b: ImageBlock,
  lines: readonly Line[],
  item: ImageItem,
): Line[] | null {
  if (item.target !== b.target) return null;
  const out = [...lines];
  const macro = b.macroLine - b.range.startLine;
  if (item.description !== b.attributes.description) {
    const description = item.description ?? "";
    if (descriptionProblem(description, false)) return null;
    const text = out[macro].text;
    const open = "image::".length + b.target.length;
    const close = text.lastIndexOf("]");
    out[macro] = {
      text: text.slice(0, open + 1) + withDescription(b.attributes, description) +
        text.slice(close),
      eol: out[macro].eol,
    };
  }
  const title = titleOf(item);
  if (title !== b.title) {
    if (title !== null && titleProblem(title)) return null;
    if (b.titleLine === null) {
      out.splice(macro, 0, { text: `.${title}`, eol: out[macro].eol });
    } else {
      const at = b.titleLine - b.range.startLine;
      if (title === null) out.splice(at, 1);
      else out[at] = { text: `.${title}`, eol: out[at].eol };
    }
  }
  return out;
}

/** BR-39: the lines of a new image; null if its target or a value cannot be written (M-33). */
export function newImageLines(item: ImageItem, eol: string): Line[] | null {
  const description = item.description ?? "";
  const title = titleOf(item);
  if (descriptionProblem(description, false)) return null;
  if (title !== null && titleProblem(title)) return null;
  const macro = `image::${item.target}[${
    withDescription(parseImageAttributes("", false)!, description)
  }]`;
  if (P.IMAGE.exec(macro)?.[1] !== item.target) return null;
  return [...(title === null ? [] : [{ text: `.${title}`, eol }]), { text: macro, eol }];
}
