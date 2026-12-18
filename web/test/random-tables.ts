// C-12 (#72): seeded random PSV tables with specifiers, escapes, comment and blank lines in every
// layout, the same on every machine.

/** A seeded pseudo-random generator, the same on every machine. */
export function random(seed: number): (n: number) => number {
  let s = seed;
  return (n) => Math.floor(((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648) * n);
}

const WORDS = [
  "x",
  "two words",
  "b",
  "a",
  "2+",
  "x \\| y",
  "ends in \\",
  "tab\there",
  "nbsp\u00a0end",
  "*bold*",
  "<1>",
  "c++",
  "",
  " padded ",
  "first\nsecond",
  "one\n\nnext paragraph",
  "e",
  "3*",
  "^",
];
const SPECS = ["", "", "", "", "2+", ".2+", "2*", "a", "l", "s", "^", ">.^", "3+^", "h", "m"];
const ATTRS = [
  "",
  "",
  "[%header]\n",
  "[%noheader]\n",
  '[options="header"]\n',
  '[cols="3"]\n',
  '[cols="1,2"]\n',
  '[cols="2*,a"]\n',
  '[cols="l,1"]\n',
  '[cols="1,1,1,1",options="header"]\n',
  "[cols=2]\n",
];

/** A random PSV table: specs, escapes, comment and blank lines, and every layout. */
export function randomTable(n: (k: number) => number): string {
  const lines: string[] = [];
  const rows = 1 + n(4);
  const width = 1 + n(4);
  for (let r = 0; r < rows; r++) {
    const cells = width + (n(6) === 0 ? n(3) - 1 : 0);
    const perLine = n(3);
    let line = "";
    for (let c = 0; c < cells; c++) {
      const cell = `${SPECS[n(SPECS.length)]}|${WORDS[n(WORDS.length)]}`;
      if (perLine === 0 || (perLine === 2 && n(2) === 0)) {
        if (line !== "") lines.push(line);
        line = cell;
      } else line += (line === "" || n(3) === 0 ? "" : " ") + cell;
    }
    lines.push(line);
    if (n(3) === 0) lines.push("");
    if (n(12) === 0) lines.push("// a comment");
  }
  return `${ATTRS[n(ATTRS.length)]}|===\n${lines.join("\n")}\n|===\n`;
}
