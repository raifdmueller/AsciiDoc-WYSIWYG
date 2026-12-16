/**
 * ARCH-13, VR-14: compares the runs Ruby Asciidoctor renders (scripts/ruby-oracle.rb) with the runs
 * the inline reader found (scripts/ruby-oracle.ts). Exits 1 on any disagreement.
 */
import { htmlRuns, type OracleRun } from "../web/test/html-runs.ts";

interface Result {
  where: string;
  why: string | null;
  html: string | null;
  expected: OracleRun[];
}

const { version, results } = JSON.parse(await new Response(Deno.stdin.readable).text()) as {
  version: string;
  results: Result[];
};
const failures: string[] = [];
for (const r of results) {
  if (r.why !== null) {
    failures.push(`${r.where} ${r.why}`);
    continue;
  }
  const theirs = htmlRuns(r.html!);
  if (theirs === null) failures.push(`${r.where} renders other markup: ${r.html}`);
  else if (JSON.stringify(theirs) !== JSON.stringify(r.expected)) {
    failures.push(`${r.where} runs differ: Asciidoctor ${JSON.stringify(theirs)}`);
  }
}
console.log(
  `Asciidoctor ${version} (Ruby): ${results.length} editable paragraphs, ${failures.length} disagreements`,
);
if (failures.length > 0) {
  console.log(failures.join("\n"));
  Deno.exit(1);
}
