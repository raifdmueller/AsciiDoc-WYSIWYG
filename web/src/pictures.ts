/**
 * Pictures in the Editor View (REQ-103, REQ-108, UC-09 1): node views for block images and for
 * inline image atoms. A picture loads when it comes into view, through the image request of the
 * DocumentStore (picture-loader.ts). Its `blob:` address goes only into an `img` element and is
 * revoked as soon as the picture is decoded; it never reaches a link, a frame, a window or the page
 * address. Targets and descriptions reach the page only as text and attributes (REQ-043).
 */
import type { Node as PMNode } from "prosemirror-model";
import type { NodeView, NodeViewConstructor } from "prosemirror-view";
import { ATOM_TOOLTIP } from "./editor-view.ts";
import { inlineImage } from "./model/image-macro.ts";
import type { PictureLoad } from "./picture-loader.ts";
import type { PictureTarget } from "../../shared/picture-location.ts";

/** Where a target lies and its bytes, for one opened document (DocumentPictures). */
export interface PictureSource {
  locate(target: string): Promise<PictureTarget>;
  load(path: string): Promise<PictureLoad>;
}

/** REQ-108: what a placeholder says. */
export const PICTURE_NOT_FOUND = "Picture not found";
export const PICTURE_FROM_THE_WEB = "Picture from the web";
export const PICTURE_CANNOT_BE_SHOWN = "Picture cannot be shown";

/** Asciidoctor's alt text without a description: the file name without extension, `-` `_` as spaces. */
export function defaultAlt(target: string): string {
  const name = target.slice(target.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return (dot > 0 ? name.slice(0, dot) : name).replace(/[-_]/g, " ");
}

/** REQ-103: draws pictures as they come into view. One per editor. */
class Lazy {
  private readonly starts = new Map<Element, () => void>();
  private readonly observer: IntersectionObserver | null;

  constructor() {
    this.observer = typeof IntersectionObserver === "function"
      ? new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const start = this.starts.get(entry.target);
          this.forget(entry.target);
          start?.();
        }
      }, { rootMargin: "200px" })
      : null;
  }

  when(element: Element, start: () => void): void {
    if (this.observer === null) return start();
    this.starts.set(element, start);
    this.observer.observe(element);
  }

  forget(element: Element): void {
    this.starts.delete(element);
    this.observer?.unobserve(element);
  }
}

/**
 * REQ-103, REQ-108: fills `place` with the picture of `target`, or with a placeholder that shows
 * the reason and the target as text. Stops if `alive` turns false (the node view was destroyed).
 */
async function draw(
  place: HTMLElement,
  source: PictureSource,
  target: string,
  alt: string,
  alive: () => boolean,
): Promise<void> {
  const located = await source.locate(target);
  if (!alive()) return;
  if (located.kind !== "file") {
    const reason = located.kind === "web" ? PICTURE_FROM_THE_WEB : PICTURE_NOT_FOUND;
    return placeholder(place, reason, target);
  }
  const loaded = await source.load(located.path);
  if (!alive()) return;
  if (!loaded.ok) {
    const reason = loaded.reason === "not-found" ? PICTURE_NOT_FOUND : PICTURE_CANNOT_BE_SHOWN;
    return placeholder(place, reason, target);
  }
  const img = document.createElement("img");
  img.alt = alt;
  img.draggable = false;
  if (!await showBlob(img, loaded.blob)) {
    if (alive()) placeholder(place, PICTURE_CANNOT_BE_SHOWN, target);
    return;
  }
  if (alive()) place.replaceChildren(img);
}

/**
 * REQ-103, REQ-127: shows `blob` in `img`; its blob: address lives only until the picture is
 * decoded and goes nowhere else. False if the picture cannot be decoded.
 */
export async function showBlob(img: HTMLImageElement, blob: Blob): Promise<boolean> {
  const url = URL.createObjectURL(blob);
  img.src = url;
  try {
    await img.decode();
    return true;
  } catch {
    return false;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function placeholder(place: HTMLElement, reason: string, target: string): void {
  const box = document.createElement("span");
  box.className = "picture-placeholder";
  const why = document.createElement("span");
  why.className = "picture-reason";
  why.textContent = reason;
  const name = document.createElement("span");
  name.className = "picture-target";
  name.textContent = target;
  box.append(why, " ", name);
  place.replaceChildren(box);
}

/** A picture node view: drawn once when in view, drawn anew for a new node. */
class PictureView implements NodeView {
  readonly dom: HTMLElement;
  private alive = true;

  constructor(
    private node: PMNode,
    private readonly lazy: Lazy,
    private readonly source: PictureSource,
    private readonly render: (node: PMNode) => { dom: HTMLElement; place: HTMLElement } | null,
    private readonly describe: (node: PMNode) => { target: string; alt: string } | null,
  ) {
    const rendered = render(node)!;
    this.dom = rendered.dom;
    const picture = describe(node);
    if (picture !== null) {
      this.lazy.when(this.dom, () => {
        void draw(rendered.place, source, picture.target, picture.alt, () => this.alive);
      });
    }
  }

  update(node: PMNode): boolean {
    // A changed description or title draws anew; the loader keeps the bytes (REQ-103).
    if (node.type !== this.node.type || !node.sameMarkup(this.node)) return false;
    this.node = node;
    return true;
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    this.alive = false;
    this.lazy.forget(this.dom);
  }
}

function blockPicture(node: PMNode) {
  const dom = document.createElement("figure");
  dom.className = "picture";
  dom.contentEditable = "false";
  dom.dataset.block = String(node.attrs.blockId);
  const place = document.createElement("div");
  place.className = "picture-frame";
  dom.append(place);
  placeholder(place, "", node.attrs.target);
  if (node.attrs.title !== null) {
    const caption = document.createElement("figcaption");
    caption.textContent = node.attrs.title;
    dom.append(caption);
  }
  return { dom, place };
}

function inlinePicture(node: PMNode) {
  const dom = document.createElement("span");
  dom.contentEditable = "false";
  dom.className = "atom";
  const image = inlineImage(node.attrs.source);
  if (image === null) {
    // REQ-061: any other atom shows its source.
    dom.title = ATOM_TOOLTIP;
    dom.textContent = node.attrs.source;
    return { dom, place: dom };
  }
  dom.classList.add("inline-picture");
  dom.title = image.attributes.description ?? defaultAlt(image.target);
  placeholder(dom, "", image.target);
  return { dom, place: dom };
}

/** The node views of an editor that shows pictures from `source`. */
export function pictureViews(source: PictureSource): Record<string, NodeViewConstructor> {
  const lazy = new Lazy();
  return {
    image: (node) =>
      new PictureView(node, lazy, source, blockPicture, (n) => ({
        target: n.attrs.target,
        alt: n.attrs.description ?? defaultAlt(n.attrs.target),
      })),
    atom: (node) =>
      new PictureView(node, lazy, source, inlinePicture, (n) => {
        const image = inlineImage(n.attrs.source);
        if (image === null) return null;
        return {
          target: image.target,
          alt: image.attributes.description ?? defaultAlt(image.target),
        };
      }),
  };
}
