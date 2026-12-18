/** A line of written source with its own line end (BR-13), and conversions to and from text. */
export interface Line {
  text: string;
  eol: string;
}

export function join(lines: readonly Line[]): string {
  return lines.map((l) => l.text + l.eol).join("");
}

export function toLines(body: string): Line[] {
  const parts = body.split("\n");
  const lines = parts.map((part, i) => {
    if (i === parts.length - 1) return { text: part, eol: "" };
    return part.endsWith("\r")
      ? { text: part.slice(0, -1), eol: "\r\n" }
      : { text: part, eol: "\n" };
  });
  if (lines.length > 0 && lines[lines.length - 1].text === "") lines.pop();
  return lines;
}
