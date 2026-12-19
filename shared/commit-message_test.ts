// VR-25: the commit message of a publish, as editor and backend check it.
import { assertEquals } from "@std/assert";
import { commitMessage } from "./commit-message.ts";

Deno.test("VR-25: line ends, trailing spaces and trailing empty lines are normalised", () => {
  assertEquals(commitMessage("Explain the setup  \r\n\r\nWhy:\tit was unclear \r\n\n\n"), {
    ok: true,
    message: "Explain the setup\n\nWhy:\tit was unclear",
  });
  assertEquals(commitMessage("One\rTwo"), { ok: true, message: "One\nTwo" });
});

Deno.test("VR-25: the first line is not empty and has at most 100 characters", () => {
  assertEquals(commitMessage("   \n\nbody"), { ok: false, problem: "first-line-empty" });
  assertEquals(commitMessage(""), { ok: false, problem: "first-line-empty" });
  assertEquals(commitMessage("x".repeat(100)).ok, true);
  assertEquals(commitMessage("x".repeat(101)), { ok: false, problem: "first-line-too-long" });
  // Characters, not UTF-16 code units: 100 emoji fit.
  assertEquals(commitMessage("😀".repeat(100)).ok, true);
});

Deno.test("VR-25: the whole message has at most 10,000 characters", () => {
  assertEquals(commitMessage(`T\n\n${"x".repeat(9997)}`).ok, true);
  assertEquals(commitMessage(`T\n\n${"x".repeat(9998)}`), { ok: false, problem: "too-long" });
});

Deno.test("VR-25: no control character except LF and tab, no unpaired surrogate", () => {
  for (const c of ["\u0000", "\u001b", "\u007f", "\u0085", "\u0008"]) {
    assertEquals(commitMessage(`Title${c}`), { ok: false, problem: "control-character" }, c);
  }
  assertEquals(commitMessage("Title \ud800 x"), { ok: false, problem: "unpaired-surrogate" });
  assertEquals(commitMessage("Title\tok").ok, true);
});
