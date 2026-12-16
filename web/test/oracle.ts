// Test oracle (ADR-002): Asciidoctor.js 3.0.4. Checks that every paragraph the classifier calls
// editable is a top-level Asciidoctor paragraph with identical lines that renders no markup.
import Asciidoctor from "@asciidoctor/core";
import { classify } from "../src/model/classifier.ts";

const asciidoctor = Asciidoctor();
// deno-lint-ignore no-explicit-any
const api = asciidoctor as any;
api.LoggerManager.setLogger(api.NullLogger.create());
const TOP_LEVEL = new Set(["document", "preamble", "section"]);

export interface Disagreement {
  line: number;
  text: string;
  why: string;
}

export function disagreements(source: string): Disagreement[] {
  const doc = asciidoctor.load(source, { safe: "safe", sourcemap: true });
  // deno-lint-ignore no-explicit-any
  const paragraphs = new Map<number, any>();
  // deno-lint-ignore no-explicit-any
  for (const p of doc.findBy({ context: "paragraph" }) as any[]) {
    paragraphs.set(p.getLineNumber(), p);
  }
  const rawLines = source.replace(/^﻿/, "").split("\n").map((l) => l.replace(/\s+$/, ""));
  const result: Disagreement[] = [];
  for (const b of classify(source)) {
    if (b.kind !== "paragraph" || !b.plain) continue;
    const line = b.range.startLine + 1;
    const lines = rawLines.slice(b.range.startLine, b.range.endLine + 1);
    const p = paragraphs.get(line);
    const fail = (why: string) => result.push({ line, text: b.text, why });
    if (!p) fail("no Asciidoctor paragraph on this line");
    else if (!TOP_LEVEL.has(p.getParent().getContext())) {
      fail(`inside ${p.getParent().getContext()}`);
    } else if (
      JSON.stringify(p.lines.map((l: string) => l.replace(/\s+$/, ""))) !== JSON.stringify(lines)
    ) {
      fail(`lines differ: ${JSON.stringify(p.lines)}`);
    } else if (/<[a-z]/i.test(p.getContent())) fail(`renders markup: ${p.getContent()}`);
  }
  return result;
}
