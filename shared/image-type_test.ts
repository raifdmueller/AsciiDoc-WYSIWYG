// VR-19, D-R2-2: the type of an image file comes from its first bytes; the extension must match.
import { assertEquals } from "@std/assert";
import { imageType, sniffImageType } from "./image-type.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0]);
const WEBP = enc("RIFF\0\0\0\0WEBPVP8 ");

Deno.test("VR-19: the first bytes decide the type", () => {
  assertEquals(sniffImageType(PNG), "image/png");
  assertEquals(sniffImageType(JPEG), "image/jpeg");
  assertEquals(sniffImageType(enc("GIF87a..")), "image/gif");
  assertEquals(sniffImageType(enc("GIF89a..")), "image/gif");
  assertEquals(sniffImageType(WEBP), "image/webp");
  assertEquals(sniffImageType(enc("RIFF\0\0\0\0WAVEfmt ")), null);
  assertEquals(sniffImageType(new Uint8Array()), null);
  assertEquals(sniffImageType(PNG.slice(0, 7)), null);
});

Deno.test("VR-19: an SVG is UTF-8 whose first element is svg", () => {
  for (
    const svg of [
      '<svg xmlns="http://www.w3.org/2000/svg"/>',
      '\ufeff<?xml version="1.0"?>\n<!-- c --><svg>',
      '<?xml version="1.0"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x.dtd"><svg\n>',
      "<!DOCTYPE svg [<!ENTITY a 'b'>]>\n  <svg width='1'>",
    ]
  ) {
    assertEquals(sniffImageType(enc(svg)), "image/svg+xml", svg);
  }
  for (
    const other of [
      "<html><svg></svg></html>",
      "<svgx>",
      "<!-- unclosed <svg>",
      "plain text",
      "<?xml version='1.0'?><svg",
    ]
  ) {
    assertEquals(sniffImageType(enc(other)), null, other);
  }
  assertEquals(sniffImageType(new Uint8Array([0x3c, 0x73, 0x76, 0x67, 0x3e, 0xff])), null);
});

Deno.test("VR-19: the extension must match the content", () => {
  assertEquals(imageType("a/logo.png", PNG), "image/png");
  assertEquals(imageType("a/logo.PNG", PNG), "image/png");
  assertEquals(imageType("photo.jpg", JPEG), "image/jpeg");
  assertEquals(imageType("photo.jpeg", JPEG), "image/jpeg");
  assertEquals(imageType("photo.jpg", PNG), null);
  assertEquals(imageType("trick.png", enc("<html>")), null);
  assertEquals(imageType("logo.svg", PNG), null);
  assertEquals(imageType("logo.bmp", PNG), null);
  assertEquals(imageType("logo", PNG), null);
});
