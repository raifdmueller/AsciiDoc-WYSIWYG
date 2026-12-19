/**
 * VR-25: the commit message of a publish. The editor checks it to keep *Publish* disabled
 * (BR-67); the backend checks it again and passes the normalised text to Git.
 */
export type MessageProblem =
  | "first-line-empty"
  | "first-line-too-long"
  | "too-long"
  | "control-character"
  | "unpaired-surrogate";

export type CheckedMessage = { ok: true; message: string } | { ok: false; problem: MessageProblem };

export const MAX_FIRST_LINE = 100;
export const MAX_MESSAGE = 10_000;

/** White space, format characters and the blank letters that show as nothing (S-03). */
const INVISIBLE = /[\p{White_Space}\p{Cf}\u2800\u3164\u115f\u1160\uffa0]/gu;

/** Normalises line ends to LF, trims trailing spaces and empty lines, then checks VR-25. */
export function commitMessage(input: string): CheckedMessage {
  const message = input.replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/[ \t]+$/, ""))
    .join("\n").replace(/\n+$/, "");
  if (!message.isWellFormed()) return { ok: false, problem: "unpaired-surrogate" };
  // Cc except LF and tab.
  // deno-lint-ignore no-control-regex
  if (/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(message)) {
    return { ok: false, problem: "control-character" };
  }
  const first = message.split("\n")[0];
  if (first.replace(INVISIBLE, "") === "") return { ok: false, problem: "first-line-empty" };
  if ([...first].length > MAX_FIRST_LINE) return { ok: false, problem: "first-line-too-long" };
  if ([...message].length > MAX_MESSAGE) return { ok: false, problem: "too-long" };
  return { ok: true, message };
}
